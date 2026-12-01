// Linking the app's own organizations (orgs.ts) to shared organizations in the cloud.
//
// The app keeps working from its local files, exactly as before. A linked organization also has a sync engine: the
// org chart (settings, positions, groups) is turned into records, changes go out encrypted, and changes from other
// people's devices are written back into the local files. The person's keys live in this computer's keychain (the
// macOS Keychain on a Mac; a private file elsewhere), never in the settings and never on the backend unlocked.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setting } from "../../core/index.ts";
import { DATA, readJson, writeJson } from "../store.ts";
import { orgs } from "../orgs.ts";
import type { Org } from "../orgs.ts";
import { loadCrew } from "../crew.ts";
import type { CloudBackend, CloudRole } from "./backend.ts";
import { ROLE_RULES } from "./backend.ts";
import type { Identity } from "./crypto.ts";
import { lockIdentity, newIdentity, unlockIdentity, verificationCode } from "./crypto.ts";
import type { KeyRing, Me } from "./keys.ts";
import { admitWaiting, createOrganization, handOver, loadRing, recoverWithCode, removeMember, renewRecoveryKit, setRecovery } from "./keys.ts";
import { SyncEngine, fileStore } from "./sync.ts";
import { AGENT_TEXT, applyAgents, pushAgents } from "./agents.ts";
import { emptyRound, receiveFiles, sendFiles } from "./library-sync.ts";
import type { FileRound, KnownFiles } from "./library-sync.ts";
import { libraryFolder, syncLibrary } from "../library.ts";
import { DATABASE_TEXT, receiveDatabase, sendDatabase } from "./database-sync.ts";
import type { SeenRows } from "./database-sync.ts";

// ---------- where the keys are kept on this computer ----------
export interface KeyStore {
  get(name: string): string | null;
  set(name: string, value: string): void;
  remove(name: string): void;
}
const SERVICE = "Talqava";
/** The macOS Keychain, through Apple's own `security` tool. */
export const macKeychain: KeyStore = {
  get(name) {
    try {
      return execFileSync("/usr/bin/security", ["find-generic-password", "-s", SERVICE, "-a", name, "-w"], { timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] }).toString().trim() || null;
    } catch {
      return null;
    }
  },
  set(name, value) {
    execFileSync("/usr/bin/security", ["add-generic-password", "-U", "-s", SERVICE, "-a", name, "-w", value], { timeout: 10_000, stdio: "ignore" });
  },
  remove(name) {
    try {
      execFileSync("/usr/bin/security", ["delete-generic-password", "-s", SERVICE, "-a", name], { timeout: 10_000, stdio: "ignore" });
    } catch {
      // already gone
    }
  },
};
/** A file only this user can read, for computers without a keychain the app can reach (and for tests). */
export function fileKeyStore(dir: string): KeyStore {
  const file = path.join(dir, "keys.json");
  const all = () => readJson<Record<string, string>>(file, {});
  return {
    get: (name) => all()[name] ?? null,
    set(name, value) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeJson(file, { ...all(), [name]: value });
    },
    remove(name) {
      const rest = all();
      delete rest[name];
      writeJson(file, rest);
    },
  };
}

// ---------- the connection to the backend, given by whoever signed in ----------
export interface CloudContext<S> {
  backend: CloudBackend<S>;
  /** The signed-in session and its user id, or null when signed out. */
  signedIn: () => { session: S; userId: string } | null;
  keys: KeyStore;
  /** This computer's name in the devices list. */
  device: string;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let context: CloudContext<any> | null = null;
/**
 * Shared organizations stay switched off until the Team plans open: the whole feature, Settings included, is hidden
 * unless TALQAVA_TEAMS=on. Switching it on is one line here, or one setting on the computer.
 */
export const teamsSwitchedOn = () => setting("TEAMS") === "on";

export function useCloud<S>(c: CloudContext<S> | null) {
  context = c && teamsSwitchedOn() ? c : null;
  engines.clear();
}
const dir = () => path.join(DATA, "cloud");
const linksFile = () => path.join(dir(), "links.json");

function need<S>(): CloudContext<S> & { session: S; userId: string } {
  if (!context) throw new Error("Shared organizations are not available in this copy of Talqava.");
  const who = context.signedIn();
  if (!who) throw new Error("Sign in to your Talqava account first, in Settings.");
  return { ...(context as CloudContext<S>), ...who };
}
const identityKey = (userId: string) => `identity:${userId}`;
function identityOf(userId: string): Identity | null {
  const raw = context?.keys.get(identityKey(userId));
  return raw ? (JSON.parse(raw) as Identity) : null;
}
function meNow<S>(): Me<S> {
  const c = need<S>();
  const identity = identityOf(c.userId);
  if (!identity) throw new Error("Set up or unlock your Talqava keys first, in Settings.");
  return { backend: c.backend, session: c.session, userId: c.userId, identity };
}

/** Whether this person has keys on the backend, and whether this computer holds them unlocked. */
export async function keyStatus(): Promise<{ onAccount: boolean; onThisComputer: boolean; code: string | null }> {
  const c = need();
  const locked = await c.backend.getIdentity(c.session);
  const here = identityOf(c.userId);
  return { onAccount: Boolean(locked), onThisComputer: Boolean(here && locked && here.signPub === locked.pub.signPub), code: here ? verificationCode(here) : null };
}

/** First time: makes this person's keys, stores them locked with their passphrase, and keeps them on this computer. */
export async function setUpKeys(passphrase: string): Promise<{ code: string }> {
  const c = need();
  if (await c.backend.getIdentity(c.session)) throw new Error("Your Talqava keys are already set up. Unlock them with your passphrase instead.");
  const identity = newIdentity();
  await c.backend.publishIdentity(c.session, lockIdentity(identity, passphrase));
  c.keys.set(identityKey(c.userId), JSON.stringify(identity));
  return { code: verificationCode(identity) };
}
/** On another computer: unlocks the keys kept on the account with the passphrase. */
export async function unlockKeys(passphrase: string): Promise<{ code: string }> {
  const c = need();
  const locked = await c.backend.getIdentity(c.session);
  if (!locked) throw new Error("Your Talqava keys are not set up yet.");
  const identity = unlockIdentity(locked, passphrase);
  c.keys.set(identityKey(c.userId), JSON.stringify(identity));
  return { code: verificationCode(identity) };
}
/**
 * Forgot the passphrase: new keys. Shared organizations let the person in again once an administrator's Talqava is
 * open; anything only they could open is lost.
 */
export async function resetKeys(passphrase: string): Promise<{ code: string }> {
  const c = need();
  const identity = newIdentity();
  await c.backend.publishIdentity(c.session, lockIdentity(identity, passphrase));
  c.keys.set(identityKey(c.userId), JSON.stringify(identity));
  return { code: verificationCode(identity) };
}

// ---------- which local organization is which cloud one ----------
interface Link {
  cloud: string;
  linkedAt: string;
}
const links = () => readJson<Record<string, Link>>(linksFile(), {});
const saveLinks = (all: Record<string, Link>) => {
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  writeJson(linksFile(), all);
};
export const linkOf = (localOrg: string): Link | null => links()[localOrg] ?? null;

const engines = new Map<string, { engine: SyncEngine<unknown>; holder: { ring: KeyRing } }>();
function engineFor(localOrg: string, me: Me<unknown>, ring: KeyRing): SyncEngine<unknown> {
  const link = linkOf(localOrg);
  if (!link) throw new Error("This organization is not shared.");
  const kept = engines.get(localOrg);
  if (kept) {
    kept.holder.ring = ring;
    return kept.engine;
  }
  const holder = { ring };
  const engine = new SyncEngine({
    backend: me.backend,
    session: me.session,
    org: link.cloud,
    userId: me.userId,
    device: context!.device,
    ring: () => holder.ring,
    store: fileStore(path.join(dir(), `sync-${link.cloud}.json`), { read: readJson, write: (f, v) => writeJson(f, v) }),
    textFields: { org: ["mission", "philosophy"], position: ["responsibilities"], agent: AGENT_TEXT, ...DATABASE_TEXT },
  });
  engines.set(localOrg, { engine, holder });
  return engine;
}

// ---------- the org chart as records ----------
const SETTINGS = ["name", "mission", "structure", "philosophy", "assign", "industry", "approvalLimit"] as const;
export function chartRecords(org: Org): { kind: string; id: string; fields: Record<string, unknown> }[] {
  const out: { kind: string; id: string; fields: Record<string, unknown> }[] = [];
  const settings: Record<string, unknown> = {};
  for (const k of SETTINGS) settings[k] = org[k] ?? null;
  out.push({ kind: "org", id: "settings", fields: settings });
  for (const m of org.members) out.push({ kind: "position", id: m.bot, fields: { title: m.title, department: m.department, manager: m.manager, also: m.also ?? null, responsibilities: m.responsibilities ?? null } });
  for (const g of org.groups ?? []) out.push({ kind: "group", id: g.id, fields: { name: g.name, lead: g.lead, leadChosen: g.leadChosen ?? false, goal: g.goal ?? null, budget: g.budget ?? null, model: g.model ?? null } });
  return out;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Queues whatever in the local chart differs from what the engine last knew. */
export function pushChart(engine: SyncEngine<unknown>, org: Org): number {
  let changes = 0;
  const wanted = chartRecords(org);
  for (const r of wanted) {
    const known = engine.get(r.kind, r.id) ?? {};
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r.fields)) if (!same(known[k], v)) patch[k] = v;
    if (Object.keys(patch).length) {
      engine.change(r.kind, r.id, patch);
      changes++;
    }
  }
  // A position for an agent this computer does not have was never written here, so its absence is not a delete.
  const agents = new Set(loadCrew().bots.map((b) => b.id));
  for (const kind of ["position", "group"]) {
    const here = new Set(wanted.filter((r) => r.kind === kind).map((r) => r.id));
    for (const r of engine.list(kind)) if (!here.has(r.id) && (kind !== "position" || agents.has(r.id))) {
      engine.remove(kind, r.id);
      changes++;
    }
  }
  return changes;
}

/** Writes the shared chart into the local organization. Positions for agents this computer lacks wait. */
export function applyChart(engine: SyncEngine<unknown>, localOrg: string): { missingAgents: string[] } {
  const settings = engine.get("org", "settings");
  if (settings) orgs.update(localOrg, Object.fromEntries(SETTINGS.filter((k) => k in settings).map((k) => [k, settings[k]])));
  const known = new Set(loadCrew().bots.map((b) => b.id));
  const positions = engine.list("position");
  const missingAgents = positions.filter((p) => !known.has(p.id)).map((p) => p.id);
  const kept = new Set(positions.filter((p) => known.has(p.id)).map((p) => p.id));
  const members = positions
    .filter((p) => kept.has(p.id))
    .map((p) => ({ bot: p.id, ...p.fields, manager: kept.has(String(p.fields.manager ?? "")) ? p.fields.manager : null, also: kept.has(String(p.fields.also ?? "")) ? p.fields.also : null }));
  const groups = engine.list("group").map((g) => ({ id: g.id, ...g.fields }));
  orgs.replaceChart(localOrg, { members, groups });
  return { missingAgents };
}

// ---------- sharing and syncing ----------
/**
 * Shares a local organization: makes the cloud organization and its keys, links them, and sends the chart. Returns
 * the owner's recovery code, which is shown once to be printed.
 */
export async function shareOrganization(localOrg: string, opts: { recovery?: boolean } = {}): Promise<{ cloud: string; recoveryCode: string }> {
  if (linkOf(localOrg)) throw new Error("This organization is already shared.");
  const me = meNow();
  const local = orgs.list().orgs.find((o) => o.id === localOrg);
  if (!local) throw new Error("There is no such organization.");
  const made = await createOrganization(me, local.name, opts);
  saveLinks({ ...links(), [localOrg]: { cloud: made.org.id, linkedAt: new Date().toISOString() } });
  const engine = engineFor(localOrg, me, made.ring);
  pushChart(engine, local);
  pushAgents(engine, local.members.map((m) => m.bot));
  sendDatabase(engine, localOrg, {});
  await engine.sync();
  return { cloud: made.org.id, recoveryCode: made.recoveryCode };
}

/**
 * Joins a cloud organization this person belongs to: makes a local organization for it and links them. Its data
 * arrives once an administrator has let this person in.
 */
export async function joinOrganization(cloud: string): Promise<{ localOrg: string; waiting: boolean }> {
  const me = meNow();
  const info = await me.backend.getOrganization(me.session, cloud);
  const existing = Object.entries(links()).find(([, l]) => l.cloud === cloud);
  const localOrg = existing?.[0] ?? orgs.create(info.name).id;
  if (!existing) saveLinks({ ...links(), [localOrg]: { cloud, linkedAt: new Date().toISOString() } });
  const result = await syncOrganization(localOrg);
  return { localOrg, waiting: result.waiting };
}

/**
 * One round for a linked organization: send local chart changes, fetch others', write them into the local files,
 * and, on an owner's or administrator's computer, let in anyone waiting.
 */
export async function syncOrganization(localOrg: string): Promise<{ sent: number; received: number; waiting: boolean; admitted: string[]; missingAgents: string[]; newAgents: string[]; askAgain: string[]; files: FileRound; database: { changed: number; problems: { what: string; problem: string }[] } }> {
  const link = linkOf(localOrg);
  if (!link) throw new Error("This organization is not shared.");
  const me = meNow();
  const ring = await loadRing(me, link.cloud);
  if (!ring.size) return { sent: 0, received: 0, waiting: true, admitted: [], missingAgents: [], newAgents: [], askAgain: [], files: emptyRound(), database: { changed: 0, problems: [] } };
  const engine = engineFor(localOrg, me, ring);
  const local = orgs.list().orgs.find((o) => o.id === localOrg);
  const role = (await me.backend.listOrganizations(me.session)).find((o) => o.id === link.cloud)?.role;
  // A computer that has never pulled must not send its empty chart over the shared one.
  if (local && role && ROLE_RULES[role].push === "all" && engine.cursor > 0) {
    pushChart(engine, local);
    pushAgents(engine, local.members.map((m) => m.bot));
  }
  // Pages and memory: members write them too. A computer that has never pulled sends nothing over the shared ones.
  const seenFile = path.join(dir(), `rows-${link.cloud}.json`);
  const seen = readJson<SeenRows>(seenFile, {});
  if (role && ROLE_RULES[role].push !== "none" && engine.cursor > 0) sendDatabase(engine, localOrg, seen);
  const sent = engine.pending;
  await engine.push();
  const changed = await engine.pull();
  // Agents first, so the positions they hold have someone to hold them.
  const { arrived: newAgents, askAgain } = applyAgents(engine);
  const { missingAgents } = applyChart(engine, localOrg);
  const database = receiveDatabase(engine, localOrg, seen);
  writeJson(seenFile, seen);
  // The library folder, once the round has seen what others sent. Auditors read it but send nothing.
  const files = emptyRound();
  const root = libraryFolder(localOrg);
  fs.mkdirSync(root, { recursive: true });
  const knownFile = path.join(dir(), `files-${link.cloud}.json`);
  const known = readJson<KnownFiles>(knownFile, {});
  if (role && ROLE_RULES[role].push !== "none") await sendFiles(engine, ring, root, known, files);
  await engine.push();
  await engine.pull();
  await receiveFiles(engine, root, known, files);
  writeJson(knownFile, known);
  if (local && (files.received || files.removed)) await syncLibrary(local);
  const admitted = role && ROLE_RULES[role].grantKeys ? await admitWaiting(me, link.cloud, ring) : [];
  return { sent, received: changed.length, waiting: false, admitted, missingAgents, newAgents, askAgain, files, database };
}

/** Stops sharing on this computer: the local organization stays as it is; the cloud one is untouched. */
export function unlink(localOrg: string) {
  const all = links();
  const link = all[localOrg];
  if (!link) return;
  delete all[localOrg];
  saveLinks(all);
  engines.delete(localOrg);
  fs.rmSync(path.join(dir(), `sync-${link.cloud}.json`), { force: true });
  fs.rmSync(path.join(dir(), `files-${link.cloud}.json`), { force: true });
  fs.rmSync(path.join(dir(), `rows-${link.cloud}.json`), { force: true });
}

// ---------- what the Settings page shows, and the people in a shared organization ----------
export interface SharingState {
  available: boolean;
  signedIn: boolean;
  keys: { onAccount: boolean; onThisComputer: boolean; code: string | null } | null;
  /** The active local organization, and whether it is shared. */
  org: { id: string; name: string; shared: boolean };
  /** When it is shared: this person's role, the plan, the people, and the recovery setting. */
  cloud: null | {
    id: string;
    role: CloudRole;
    plan: string;
    seats: number;
    recovery: boolean;
    hasRecoveryKit: boolean;
    people: { userId: string; name: string; email: string; role: CloudRole; joined: boolean; waiting: boolean; you: boolean }[];
  };
  /** Shared organizations this person belongs to that this computer has not linked yet. */
  joinable: { id: string; name: string; role: CloudRole }[];
}

export async function sharingState(): Promise<SharingState> {
  const active = orgs.active();
  const org = { id: active.id, name: active.name, shared: Boolean(linkOf(active.id)) };
  const empty = { keys: null, org, cloud: null, joinable: [] };
  if (!context) return { available: false, signedIn: false, ...empty };
  const who = context.signedIn();
  if (!who) return { available: true, signedIn: false, ...empty };
  const keys = await keyStatus();
  const c = need();
  const mine = await c.backend.listOrganizations(c.session);
  const linked = new Set(Object.values(links()).map((l) => l.cloud));
  const joinable = mine.filter((o) => !linked.has(o.id)).map((o) => ({ id: o.id, name: o.name, role: o.role }));
  const link = linkOf(active.id);
  const info = link ? mine.find((o) => o.id === link.cloud) : undefined;
  if (!link || !info) return { available: true, signedIn: true, keys, org, cloud: null, joinable };
  const [members, holders] = await Promise.all([c.backend.listMembers(c.session, link.cloud), c.backend.listKeyHolders(c.session, link.cloud)]);
  const has = new Set(holders.filter((h) => h.ring === "org" && h.version === info.keyVersion).map((h) => h.holder));
  return {
    available: true,
    signedIn: true,
    keys,
    org,
    joinable,
    cloud: {
      id: info.id,
      role: info.role,
      plan: info.plan,
      seats: info.seats,
      recovery: info.recovery,
      hasRecoveryKit: Boolean(info.ownerRecovery),
      people: members.map((m) => ({ userId: m.userId, name: m.name, email: m.email, role: m.role, joined: m.joined, waiting: m.joined && !has.has(m.userId), you: m.userId === c.userId })),
    },
  };
}

const cloudOf = (localOrg: string) => {
  const link = linkOf(localOrg);
  if (!link) throw new Error("This organization is not shared.");
  return link.cloud;
};
const ROLE_NAMES = new Set(["admin", "manager", "member", "auditor"]);
const roleFrom = (role: unknown): Exclude<CloudRole, "owner"> => {
  if (!ROLE_NAMES.has(String(role))) throw new Error("Choose a role: administrator, manager, member or auditor.");
  return String(role) as Exclude<CloudRole, "owner">;
};

export async function invitePerson(localOrg: string, email: unknown, role: unknown) {
  const address = String(email ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) throw new Error("Type the person's email address.");
  const me = meNow();
  return me.backend.invite(me.session, cloudOf(localOrg), address, roleFrom(role));
}
export async function changeRole(localOrg: string, userId: string, role: unknown) {
  const me = meNow();
  await me.backend.setRole(me.session, cloudOf(localOrg), userId, roleFrom(role));
}
export async function removePerson(localOrg: string, userId: string) {
  await removeMember(meNow(), cloudOf(localOrg), userId);
}
export async function handOrganizationTo(localOrg: string, userId: string) {
  await handOver(meNow(), cloudOf(localOrg), userId);
}
/** Makes a new printed recovery key; the code is shown once. */
export async function newRecoveryKit(localOrg: string): Promise<{ recoveryCode: string }> {
  return { recoveryCode: await renewRecoveryKit(meNow(), cloudOf(localOrg)) };
}
export async function recoverOrganization(localOrg: string, code: unknown): Promise<{ recoveryCode: string }> {
  const { recoveryCode } = await recoverWithCode(meNow(), cloudOf(localOrg), String(code ?? ""));
  return { recoveryCode };
}
export async function setTalqavaRecovery(localOrg: string, on: unknown) {
  if (typeof on !== "boolean") throw new Error("Say whether Talqava recovery is on or off.");
  await setRecovery(meNow(), cloudOf(localOrg), on);
}
