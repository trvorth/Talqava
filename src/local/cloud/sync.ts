// Sync: every device keeps its own copy and works offline; changes travel as encrypted entries.
//
// A change to a record (an agent, a page, a task, a memory entry) is applied here at once and put in an outbox with a
// hybrid logical clock time. push() encrypts the outbox with the scope's newest key and sends it; the backend gives
// each entry the organization's next sequence number. pull() fetches everything after the last number this device
// has, decrypts it and merges it in:
//
// - Fields merge one by one, and the later clock wins, so two people changing different fields both keep theirs.
// - For text fields (a page's body), when two people changed the same field without seeing each other's change, the
//   later one wins and the other is kept as a conflict, which the app offers as a suggestion: nothing is lost.
// - A delete is a tombstone, kept for 30 days so devices that were away still learn of it.
import type { CloudBackend, Entry } from "./backend.ts";
import { b64, decrypt, encrypt, newSecretKey, unb64 } from "./crypto.ts";
import type { KeyRing } from "./keys.ts";
import { newestVersion } from "./keys.ts";

export interface SyncRecord {
  kind: string;
  id: string;
  scope: string;
  fields: Record<string, unknown>;
  /** The clock of the change that set each field. */
  clocks: Record<string, string>;
  /**
   * Fields this device changed that no other device's change has replaced yet: the sequence number our change got,
   * or -1 while it has not come back from the backend.
   */
  mine?: Record<string, number>;
  /** The clock of the delete, when deleted. */
  deleted?: string;
}
export interface Conflict {
  kind: string;
  id: string;
  field: string;
  /** The value that lost, kept so the person can bring it back. */
  value: unknown;
  by: string;
  clock: string;
}
interface Pending {
  scope: string;
  kind: string;
  id: string;
  clock: string;
  fields: Record<string, unknown>;
  /** The last sequence number this device had pulled when the change was made. */
  seen: number;
  deleted?: boolean;
}
export interface SyncState {
  cursor: number;
  clock: string;
  outbox: Pending[];
  records: Record<string, SyncRecord>;
  conflicts: Conflict[];
}
export interface StateStore {
  load(): SyncState | null;
  save(state: SyncState): void;
}
export const memoryStore = (): StateStore => {
  let kept: SyncState | null = null;
  return { load: () => (kept ? structuredClone(kept) : null), save: (s) => (kept = structuredClone(s)) };
};

// ---------- hybrid logical clock ----------
/** "<ms, 13 digits>-<counter, 4 digits>-<device>": sorts as text, never goes backwards, unique per device. */
export function tick(last: string, device: string, now: number): string {
  const [lastMs, lastCount] = last ? [Number(last.slice(0, 13)), Number(last.slice(14, 18))] : [0, 0];
  const ms = Math.max(now, lastMs);
  const count = ms === lastMs ? lastCount + 1 : 0;
  return `${String(ms).padStart(13, "0")}-${String(count).padStart(4, "0")}-${device}`;
}
const clockMs = (clock: string) => Number(clock.slice(0, 13));
const newer = (a: string, b: string | undefined) => !b || a > b;
const keyOf = (kind: string, id: string) => `${kind}/${id}`;
const ringOf = (scope: string) => (scope === "org" ? "org" : scope);
const aadOf = (e: Pick<Entry, "org" | "scope" | "kind" | "id" | "clock" | "author" | "device" | "deleted">) => `talqava-entry-v1|${e.org}|${e.scope}|${e.kind}|${e.id}|${e.clock}|${e.author}|${e.device}|${e.deleted ? 1 : 0}`;

export const TOMBSTONE_DAYS = 30;
const PULL_PAGE = 500;
/** The backend takes at most this many entries at a time, all or nothing. */
const PUSH_BATCH = 50;

export interface SyncOptions<S> {
  backend: CloudBackend<S>;
  session: S;
  org: string;
  userId: string;
  device: string;
  /** The keys this device holds for the organization (see keys.ts). */
  ring: () => KeyRing;
  store: StateStore;
  /** Fields that hold text people write, by kind: their concurrent edits are kept as conflicts. */
  textFields?: Record<string, string[]>;
  now?: () => number;
}

export class SyncEngine<S> {
  private state: SyncState;
  private listeners = new Set<(changed: SyncRecord[]) => void>();
  private running: Promise<void> | null = null;
  private o: SyncOptions<S>;
  constructor(options: SyncOptions<S>) {
    this.o = options;
    const o = options;
    this.state = o.store.load() ?? { cursor: 0, clock: "", outbox: [], records: {}, conflicts: [] };
  }
  private now = () => (this.o.now ?? Date.now)();
  private save = () => this.o.store.save(this.state);
  private isText = (kind: string, field: string) => this.o.textFields?.[kind]?.includes(field) ?? false;

  get(kind: string, id: string): Record<string, unknown> | undefined {
    const r = this.state.records[keyOf(kind, id)];
    return r && !this.isDeleted(r) ? { ...r.fields } : undefined;
  }
  /** Whether this device has ever known the record, deleted since or not: only then does its absence mean a delete. */
  everHad(kind: string, id: string): boolean {
    return Boolean(this.state.records[keyOf(kind, id)]);
  }
  list(kind: string): { id: string; fields: Record<string, unknown> }[] {
    return Object.values(this.state.records)
      .filter((r) => r.kind === kind && !this.isDeleted(r))
      .map((r) => ({ id: r.id, fields: { ...r.fields } }));
  }
  /** The last sequence number pulled: 0 on a computer that has never synced this organization. */
  get cursor() {
    return this.state.cursor;
  }
  get pending() {
    return this.state.outbox.length;
  }
  get conflicts(): Conflict[] {
    return [...this.state.conflicts];
  }
  /** Drops a conflict once the person kept or dismissed it. */
  settle(conflict: Conflict) {
    this.state.conflicts = this.state.conflicts.filter((c) => !(c.kind === conflict.kind && c.id === conflict.id && c.field === conflict.field && c.clock === conflict.clock));
    this.save();
  }
  onChange(listener: (changed: SyncRecord[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private isDeleted(r: SyncRecord) {
    if (!r.deleted) return false;
    return Object.values(r.clocks).every((c) => c < r.deleted!);
  }
  private nextClock() {
    this.state.clock = tick(this.state.clock, this.o.device, this.now());
    return this.state.clock;
  }

  /** Changes some fields of a record on this device, and queues the change. */
  change(kind: string, id: string, patch: Record<string, unknown>, scope = "org") {
    const clock = this.nextClock();
    const k = keyOf(kind, id);
    const r = this.state.records[k] ?? { kind, id, scope, fields: {}, clocks: {} };
    r.mine ??= {};
    for (const [field, value] of Object.entries(patch)) {
      r.fields[field] = value;
      r.clocks[field] = clock;
      r.mine[field] = -1;
    }
    this.state.records[k] = r;
    this.state.outbox.push({ scope: r.scope, kind, id, clock, fields: patch, seen: this.state.cursor });
    this.save();
  }
  remove(kind: string, id: string) {
    const r = this.state.records[keyOf(kind, id)];
    if (!r) return;
    const clock = this.nextClock();
    r.deleted = clock;
    this.state.outbox.push({ scope: r.scope, kind, id, clock, fields: {}, seen: this.state.cursor, deleted: true });
    this.save();
  }

  /** Sends the outbox, encrypted with the newest key of each scope, in batches the backend stores all or nothing. */
  async push(): Promise<number> {
    let sent = 0;
    while (this.state.outbox.length) sent += await this.pushBatch();
    return sent;
  }
  private async pushBatch(): Promise<number> {
    const ring = this.o.ring();
    const sending = this.state.outbox.slice(0, PUSH_BATCH);
    const entries: Entry[] = sending.map((p) => {
      const name = ringOf(p.scope);
      const version = newestVersion(ring, name);
      const key = ring.get(name)?.get(version);
      if (!key) throw new Error(`This device has no key for ${name === "org" ? "the organization" : "that area"} yet.`);
      const head = { org: this.o.org, scope: p.scope, kind: p.kind, id: p.id, clock: p.clock, author: this.o.userId, device: this.o.device, deleted: p.deleted };
      return { ...head, ring: name, version, body: b64(encrypt(key, Buffer.from(JSON.stringify({ fields: p.fields, seen: p.seen })), aadOf(head))), ...(p.deleted ? { deleted: true } : {}) };
    });
    const { seq } = await this.o.backend.push(this.o.session, this.o.org, entries);
    sending.forEach((p, i) => {
      const r = this.state.records[keyOf(p.kind, p.id)];
      for (const field of Object.keys(p.fields)) if (r?.mine?.[field] === -1 && r.clocks[field] === p.clock && seq[i] !== undefined) r.mine[field] = seq[i];
    });
    this.state.outbox = this.state.outbox.slice(sending.length);
    this.save();
    return sending.length;
  }

  /** Fetches and merges everything after the last entry this device has. */
  async pull(): Promise<SyncRecord[]> {
    const ring = this.o.ring();
    const changed = new Map<string, SyncRecord>();
    for (;;) {
      const page = await this.o.backend.pull(this.o.session, this.o.org, this.state.cursor, PULL_PAGE);
      for (const e of page) {
        const r = this.apply(e, ring);
        if (r) changed.set(keyOf(r.kind, r.id), r);
        this.state.cursor = Math.max(this.state.cursor, e.seq ?? 0);
      }
      if (page.length < PULL_PAGE) break;
    }
    this.save();
    const out = [...changed.values()];
    if (out.length) for (const l of this.listeners) l(out);
    return out;
  }

  /** Push, then pull. Calls overlapping in time share one run. */
  sync(): Promise<void> {
    this.running ??= (async () => {
      try {
        await this.push();
        await this.pull();
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  /** Syncs whenever the backend says something changed. Returns a function that stops listening. */
  listen(): () => void {
    return this.o.backend.onChange(this.o.session, this.o.org, () => void this.sync().catch(() => undefined));
  }

  private apply(e: Entry, ring: KeyRing): SyncRecord | null {
    const key = ring.get(e.ring)?.get(e.version);
    if (!key) return null; // a restricted area this person is not in, or a key not yet granted: skipped
    const { fields, seen } = JSON.parse(decrypt(key, unb64(e.body), aadOf(e)).toString()) as { fields: Record<string, unknown>; seen: number };
    const k = keyOf(e.kind, e.id);
    const r = this.state.records[k] ?? { kind: e.kind, id: e.id, scope: e.scope, fields: {}, clocks: {} };
    if (e.device === this.o.device) {
      // Our own change, back from the backend: it was applied when it was made. Note the number it was given.
      for (const field of Object.keys(fields)) if (r.mine?.[field] === -1 && r.clocks[field] === e.clock) r.mine[field] = e.seq ?? 0;
      return null;
    }
    this.state.clock = e.clock > this.state.clock ? tick(e.clock, this.o.device, this.now()) : this.state.clock;
    if (e.deleted) {
      if (newer(e.clock, r.deleted)) r.deleted = e.clock;
    }
    for (const [field, value] of Object.entries(fields)) {
      // Two changes are concurrent when the other device had not seen ours when it made its own.
      const ours = r.mine?.[field];
      const concurrent = ours !== undefined && (ours === -1 || seen < ours) && JSON.stringify(r.fields[field]) !== JSON.stringify(value);
      if (newer(e.clock, r.clocks[field])) {
        if (concurrent && this.isText(e.kind, field)) this.state.conflicts.push({ kind: e.kind, id: e.id, field, value: r.fields[field], by: this.o.userId, clock: r.clocks[field] });
        r.fields[field] = value;
        r.clocks[field] = e.clock;
        if (r.mine) delete r.mine[field];
      } else if (concurrent && this.isText(e.kind, field)) {
        this.state.conflicts.push({ kind: e.kind, id: e.id, field, value, by: e.author, clock: e.clock });
      }
    }
    this.state.records[k] = r;
    return r;
  }

  /** Forgets deletes older than 30 days. */
  purgeTombstones(days = TOMBSTONE_DAYS) {
    const before = this.now() - days * 86_400_000;
    for (const [k, r] of Object.entries(this.state.records)) if (r.deleted && this.isDeleted(r) && clockMs(r.deleted) < before) delete this.state.records[k];
    this.save();
  }

  /** Encrypts a file with a key of its own and uploads it. Keep the returned key inside a record. */
  async putFile(bytes: Uint8Array): Promise<{ file: string; key: string }> {
    const key = newSecretKey();
    const file = await this.o.backend.putFile(this.o.session, this.o.org, encrypt(key, bytes, `talqava-file-v1|${this.o.org}`));
    return { file, key: b64(key) };
  }
  async getFile(ref: { file: string; key: string }): Promise<Buffer> {
    return decrypt(unb64(ref.key), await this.o.backend.getFile(this.o.session, this.o.org, ref.file), `talqava-file-v1|${this.o.org}`);
  }

  /** Whether this device runs the organization's routines now: it holds the lease, or takes it once it lapses. */
  async runsRoutines(seconds = 300): Promise<boolean> {
    const lease = await this.o.backend.holdLease(this.o.session, this.o.org, this.o.device, seconds);
    return lease.holder === this.o.device;
  }
}

/** A store that keeps sync state in a JSON file, written the same safe way as the rest of the app's data. */
export function fileStore(file: string, io: { read: <T>(file: string, fallback: T) => T; write: (file: string, value: unknown) => void }): StateStore {
  return { load: () => io.read<SyncState | null>(file, null), save: (s) => io.write(file, s) };
}
