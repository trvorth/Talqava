// The library folder of a shared organization, kept in step between computers.
//
// Each document goes up encrypted with a key of its own (sync.ts putFile); its record holds its place in the folder,
// a fingerprint of its contents and that key, all encrypted like any other record. The record's id is a keyed hash
// of its place, so the backend never sees a file name, and two computers adding the same file agree on one record.
//
// Nothing is lost when two people change the same document before either has synced: the copy from this computer
// is kept beside it as "name (copy from this computer).ext". A document someone else removes is moved into the
// hidden ".Removed" folder inside the library, not deleted, unless it was changed here since.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cleanRel } from "../library.ts";
import type { KeyRing } from "./keys.ts";
import type { SyncEngine } from "./sync.ts";

/** The biggest document that is shared. Bigger ones stay on the computer they are on. */
export const MAX_SHARED_FILE = 25_000_000;
export const REMOVED_FOLDER = ".Removed";

/** What this computer last had in step for each document: so a change here can be told from a change elsewhere. */
export type KnownFiles = Record<string, { hash: string; size: number; modified: number }>;

export interface FileRound {
  sent: number;
  received: number;
  removed: number;
  /** Documents too big to share, by their place in the library. */
  tooBig: string[];
  /** Documents kept as a copy because they were changed here and elsewhere at once. */
  copies: string[];
  problems: { file: string; problem: string }[];
}

const sha1 = (bytes: Uint8Array) => crypto.createHash("sha1").update(bytes).digest("hex");

/** The record id for a place in the library: a hash keyed by the organization's first key, the same everywhere. */
export function fileIdOf(ring: KeyRing, rel: string): string {
  const versions = ring.get("org");
  if (!versions?.size) throw new Error("This device has no key for the organization yet.");
  const key = versions.get(Math.min(...versions.keys()))!;
  return crypto.createHmac("sha256", key).update(`talqava-file-id-v1|${rel}`).digest("hex").slice(0, 32);
}

function walk(root: string): { rel: string; full: string; size: number; modified: number }[] {
  const out: { rel: string; full: string; size: number; modified: number }[] = [];
  const visit = (folder: string, depth: number) => {
    if (depth > 6 || out.length > 5000) return;
    let names: fs.Dirent[] = [];
    try {
      names = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const n of names) {
      if (n.name.startsWith(".") || n.name.startsWith("~$") || (depth === 0 && n.name === "READ ME.txt")) continue;
      const full = path.join(folder, n.name);
      if (n.isDirectory()) visit(full, depth + 1);
      else if (n.isFile()) {
        const stat = fs.statSync(full);
        out.push({ rel: path.relative(root, full).split(path.sep).join("/"), full, size: stat.size, modified: Math.round(stat.mtimeMs) });
      }
    }
  };
  visit(root, 0);
  return out;
}

/** The full path of a place in the library, refused if it would fall outside it. */
function inside(root: string, rel: string): string {
  const full = path.resolve(root, ...cleanRel(rel).split("/"));
  if (!full.startsWith(path.resolve(root) + path.sep)) throw new Error("That is not in the library.");
  return full;
}

const copyName = (rel: string) => {
  const ext = path.posix.extname(rel);
  return `${rel.slice(0, rel.length - ext.length)} (copy from this computer)${ext}`;
};

/**
 * Sends what changed in the library folder here since the last round: new and changed documents, and removals of
 * documents that had not changed elsewhere. Run it after pulling, so it sees what others have sent.
 */
export async function sendFiles(engine: SyncEngine<unknown>, ring: KeyRing, root: string, known: KnownFiles, round: FileRound) {
  const shared = new Map(engine.list("file").map((r) => [String(r.fields.path), r]));
  const here = walk(root);
  const present = new Set(here.map((f) => f.rel));
  for (const f of here) {
    const was = known[f.rel];
    // An unchanged size and date is an unchanged document: one look, no reading.
    if (was && was.size === f.size && was.modified === f.modified) continue;
    let clean = "";
    try {
      clean = cleanRel(f.rel);
    } catch {
      // a name the library refuses: left as it is
    }
    if (clean !== f.rel) {
      round.problems.push({ file: f.rel, problem: "Its name has characters other computers cannot use. Rename it to share it." });
      continue;
    }
    if (f.size > MAX_SHARED_FILE) {
      round.tooBig.push(f.rel);
      continue;
    }
    const bytes = fs.readFileSync(f.full);
    const hash = sha1(bytes);
    const remote = shared.get(f.rel);
    if (remote?.fields.hash === hash || was?.hash === hash) {
      known[f.rel] = { hash, size: f.size, modified: f.modified };
      continue;
    }
    let rel = f.rel;
    // Changed here, and changed (or added) elsewhere since this computer last had it: keep both.
    if (remote && remote.fields.hash !== was?.hash) {
      rel = copyName(f.rel);
      const to = inside(root, rel);
      fs.renameSync(f.full, to);
      const stat = fs.statSync(to);
      f.modified = Math.round(stat.mtimeMs);
      round.copies.push(rel);
    }
    const ref = await engine.putFile(bytes);
    engine.change("file", fileIdOf(ring, rel), { path: rel, hash, size: f.size, ref });
    known[rel] = { hash, size: f.size, modified: f.modified };
    round.sent++;
  }
  for (const rel of Object.keys(known)) {
    if (present.has(rel)) continue;
    const remote = shared.get(rel);
    if (remote && remote.fields.hash === known[rel].hash) {
      engine.remove("file", fileIdOf(ring, rel));
      round.removed++;
    }
    // Removed here but changed elsewhere: it comes back on the way in, with the other person's changes.
    if (!remote || remote.fields.hash === known[rel].hash) delete known[rel];
  }
}

/** Writes what others sent into the library folder. Run it after the last pull of the round. */
export async function receiveFiles(engine: SyncEngine<unknown>, root: string, known: KnownFiles, round: FileRound) {
  const shared = engine.list("file");
  const places = new Set<string>();
  for (const r of shared) {
    let full: string;
    let rel: string;
    try {
      rel = cleanRel(r.fields.path);
      full = inside(root, rel);
    } catch (err) {
      round.problems.push({ file: String(r.fields.path), problem: (err as Error).message });
      continue;
    }
    places.add(rel);
    const hash = String(r.fields.hash);
    const stat = fs.statSync(full, { throwIfNoEntry: false });
    if (stat && known[rel]?.hash === hash && known[rel].size === stat.size && known[rel].modified === Math.round(stat.mtimeMs)) continue;
    if (stat) {
      const now = sha1(fs.readFileSync(full));
      if (now === hash) {
        known[rel] = { hash, size: stat.size, modified: Math.round(stat.mtimeMs) };
        continue;
      }
      // Changed here since the last round and not sent yet (too big, or changed this very moment): leave it.
      if (known[rel] && now !== known[rel].hash) continue;
    }
    try {
      const bytes = await engine.getFile(r.fields.ref as { file: string; key: string });
      if (sha1(bytes) !== hash) throw new Error("It did not arrive whole. It will be fetched again next time.");
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, bytes);
      const after = fs.statSync(full);
      known[rel] = { hash, size: after.size, modified: Math.round(after.mtimeMs) };
      round.received++;
    } catch (err) {
      round.problems.push({ file: rel, problem: (err as Error).message });
    }
  }
  // Removed elsewhere: moved aside here, unless it changed here since.
  for (const rel of Object.keys(known)) {
    if (places.has(rel)) continue;
    const full = inside(root, rel);
    const stat = fs.statSync(full, { throwIfNoEntry: false });
    if (stat && sha1(fs.readFileSync(full)) === known[rel].hash) {
      const to = path.join(root, REMOVED_FOLDER, ...rel.split("/"));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(full, to);
      round.removed++;
    }
    delete known[rel];
  }
}

export const emptyRound = (): FileRound => ({ sent: 0, received: 0, removed: 0, tooBig: [], copies: [], problems: [] });
