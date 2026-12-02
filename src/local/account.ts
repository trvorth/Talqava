// A Talqava account: optional, and only for what needs a server.
//
// Talqava does everything without one. Signing in adds services that run on Talqava's accounts service: for now, an off-site copy of the encrypted backups, and a private way
// to write to support. Nothing on this computer is unlocked, gated or changed by signing in or out.
//
// Signing in needs no password. The owner types their email in Settings; the service emails a 6-digit code and a
// short phrase; the app shows the same phrase, and the owner types the code. The session that comes back is kept in
// the settings on this computer and never shown to the page.
//
// What is sent, and to where, is in the Privacy Policy. Backups are encrypted here, with the owner's passphrase,
// before they are sent; the service cannot open them. TALQAVA_ACCOUNT_URL=off turns accounts off (for a company that
// forbids it); other settings point it at your own server (see the backend adapter). That each person
// reaches only their own files is enforced by the service, not by this file. Every request goes through backend.ts; who provides the
// service is that file's business alone.
import { checkHold } from "./hold.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BackendError, backend, type Fetch, type Plan, type RemoteBackup as StoredBackup, type Session } from "./backend.ts";
import { linkTermsRecord } from "./terms.ts";
import { ROOT } from "./env.ts";
import { getConfig, saveConfig } from "./store.ts";
import { listBackups, makeBackup, backupFolder, nightlyBackup } from "./backup.ts";
import { audit } from "./audit.ts";
import { noteSent } from "./sent.ts";

const MAGIC = "TALQAVA-BACKUP-1\n";

/** What this computer is called in the account's list of devices. */
export function deviceName(): string {
  const name = os.hostname().replace(/\.(local|lan|home)$/i, "").replace(/[-_]+/g, " ").trim();
  return (name || (process.platform === "darwin" ? "A Mac" : "A computer")).slice(0, 80);
}

function appVersion(): string {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version ?? "");
  } catch {
    return "";
  }
}

/** A sign-in that is waiting for the emailed code. Kept only in memory: quitting Talqava ends it. */
let waiting: { userId: string; phrase: string; email: string; until: number; tries: number } | null = null;

/** The owner's session, or a sentence saying to sign in. */
function session(): Session {
  if (backend.off()) throw new Error("Talqava accounts are turned off on this computer.");
  const a = getConfig().account;
  if (!a?.token) throw new Error("Sign in to your Talqava account first, in Settings.");
  return { token: a.token, userId: a.userId, sessionId: a.sessionId };
}

/** Asks the service something. Notes what left this computer, and forgets a session the service has ended. */
async function ask<T>(what: string | null, request: () => Promise<T>): Promise<T> {
  const note = () => what && noteSent({ kind: "service", to: new URL(backend.url()).host, what });
  try {
    const got = await request();
    note();
    return got;
  } catch (err) {
    if (err instanceof BackendError) {
      if (err.kind !== "unreachable" && !backend.off()) note();
      if (err.kind === "signed-out") saveConfig({ account: undefined });
    }
    throw err;
  }
}

/** Whether accounts are available, who is signed in, and a sign-in that is waiting. Asks nothing of the server. */
export function accountState() {
  const a = getConfig().account;
  if (waiting && waiting.until < Date.now()) waiting = null;
  return {
    off: backend.off(),
    site: backend.label(),
    signedIn: Boolean(a?.token),
    email: a?.email ?? null,
    name: a?.name ?? null,
    since: a?.signedInAt ?? null,
    offsite: Boolean(a?.offsite),
    lastSentAt: a?.lastSentAt ?? null,
    lastSentName: a?.lastSentName ?? null,
    waiting: waiting ? { email: waiting.email, phrase: waiting.phrase } : null,
  };
}

/** Starts signing in: the service emails a 6-digit code. Returns the phrase the email will show too. */
export async function startSignIn(email: unknown, get: Fetch = fetch) {
  const address = String(email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || address.length > 190) throw new Error("Give an email address, such as you@example.com.");
  const got = await ask("Asked for a sign-in code by email", () => backend.startSignIn(address, get));
  waiting = { ...got, email: address, tries: 0 };
  return accountState();
}

/** Finishes signing in with the code from the email. */
export async function checkSignIn(code: unknown, get: Fetch = fetch) {
  if (!waiting) throw new Error("Ask for a new code: this sign-in has ended.");
  const secret = String(code ?? "").replace(/\D/g, "");
  if (secret.length !== 6) throw new Error("Type the 6-digit code from the email.");
  const asked = waiting;
  let got: Session;
  try {
    got = await ask("The sign-in code", () => backend.signIn(asked.userId, secret, get));
  } catch (err) {
    // A wrong code may be typed again a few times; after that the sign-in is over.
    if (!(err instanceof BackendError && err.kind === "unreachable") && ++asked.tries >= 5) waiting = null;
    throw err;
  }
  waiting = null;
  saveConfig({ account: { ...got, email: asked.email, signedInAt: new Date().toISOString() } });
  // This computer's name, for the list of devices. Best effort: signing in has already worked.
  await ask("This computer's name", () => backend.nameDevice(got, deviceName(), get)).catch(() => {});
  // The record that the terms were agreed to on this computer is filed under the account from now on.
  await linkTermsRecord(get).catch(() => {});
  const me = await accountDetails(get).catch(() => null);
  audit({ actor: "system", actorName: "Talqava", kind: "security", action: "Signed in to a Talqava account", detail: me?.email ?? asked.email });
  return accountState();
}

/** Calls off a sign-in that is waiting. The emailed code then does nothing. */
export function cancelSignIn() {
  waiting = null;
  return accountState();
}

/** Signs this computer out. The session is forgotten here even if the service cannot be reached. */
export async function signOut(get: Fetch = fetch) {
  const a = getConfig().account;
  if (a?.token) {
    await ask(null, () => backend.signOut(a, get)).catch(() => {});
    audit({ actor: "system", actorName: "Talqava", kind: "security", action: "Signed out of the Talqava account", detail: a.email });
  }
  saveConfig({ account: undefined });
  return accountState();
}

interface RemoteBackup extends StoredBackup {
  madeAt: string;
}
interface Space {
  used: number;
  cap: number;
  keep: number;
}

/** When a backup was made, from its name (talqava-2026-11-28-02-00.tqbackup), else when it arrived. */
function madeAt(name: string, fallback: string): string {
  const m = /^talqava-(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})/.exec(name);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00.000Z` : fallback;
}

/** The backups kept off-site, newest first. */
async function storedBackups(get: Fetch): Promise<RemoteBackup[]> {
  const kept = await ask(null, () => backend.listBackups(session(), get));
  return kept.map((b) => ({ ...b, madeAt: madeAt(b.name, b.receivedAt) })).sort((a, b) => b.madeAt.localeCompare(a.madeAt) || b.receivedAt.localeCompare(a.receivedAt));
}
const spaceOf = (backups: RemoteBackup[], plan: Plan): Space => ({ used: backups.reduce((n, b) => n + b.bytes, 0), cap: plan.cap, keep: plan.keep });
const getPlan = (get: Fetch) => ask(null, () => backend.getPlan(session(), get));

/** The account as the service has it: name, devices signed in, and backup space. */
export async function accountDetails(get: Fetch = fetch) {
  const me = await ask(null, () => backend.getAccount(session(), get));
  const [devices, backups, plan] = await Promise.all([ask(null, () => backend.getDevices(session(), get)), storedBackups(get), getPlan(get)]);
  const kept = getConfig().account;
  if (kept && (kept.email !== me.email || (kept.name ?? "") !== me.name || kept.userId !== me.userId)) saveConfig({ account: { ...kept, email: me.email, name: me.name || undefined, userId: me.userId } });
  return { ...accountState(), name: me.name || null, accountSince: me.since, space: spaceOf(backups, plan), devices };
}

export async function renameAccount(name: unknown, get: Fetch = fetch) {
  await ask("Changed the account's name", () => backend.renameAccount(session(), String(name ?? "").trim().slice(0, 60), get));
  return accountDetails(get);
}

/** Deletes the account and everything the service keeps for it, at once. DELETE is typed as a check: there is no way back. */
export async function deleteAccount(confirm: unknown, get: Fetch = fetch) {
  checkHold();
  const email = getConfig().account?.email;
  if (String(confirm ?? "").trim() !== "DELETE") throw new Error("Type DELETE, in capitals, to delete your account.");
  await ask("Deleted the Talqava account", () => backend.deleteAccount(session(), get));
  saveConfig({ account: undefined });
  audit({ actor: "system", actorName: "Talqava", kind: "security", action: "Deleted the Talqava account and its off-site backups", detail: email });
  return accountState();
}

/** The backups kept off-site, newest first, and how much space they use. */
export async function offsiteBackups(get: Fetch = fetch): Promise<{ backups: RemoteBackup[]; space: Space; offsite: boolean; lastSentAt: string | null }> {
  const [backups, plan] = await Promise.all([storedBackups(get), getPlan(get)]);
  const a = getConfig().account;
  return { backups, space: spaceOf(backups, plan), offsite: Boolean(a?.offsite), lastSentAt: a?.lastSentAt ?? null };
}

/** After sending one: the list once the service has removed what is over the plan, which takes it a moment. */
async function settled(plan: Plan, get: Fetch): Promise<RemoteBackup[]> {
  for (let tries = 0; ; tries++) {
    const backups = await storedBackups(get);
    if (tries >= 4 || (backups.length <= plan.keep && spaceOf(backups, plan).used <= plan.cap)) return backups;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/**
 * Sends a backup off-site: the newest one on this computer, or a new one made now if there is none. It is sent
 * exactly as it is on disk, encrypted with the owner's passphrase. The service keeps the newest few that fit.
 */
export async function sendBackup(name?: unknown, get: Fetch = fetch) {
  const who = session();
  const all = listBackups();
  let pick = name ? all.find((b) => b.name === String(name)) : all[0];
  if (!pick && !name) {
    const made = makeBackup();
    pick = listBackups().find((b) => b.file === made.file);
  }
  if (!pick) throw new Error("That backup is not on this computer any more.");
  const raw = fs.readFileSync(pick.file);
  if (!raw.subarray(0, MAGIC.length).equals(Buffer.from(MAGIC))) throw new Error("That is not a Talqava backup file.");
  const plan = await getPlan(get);
  if (raw.length > plan.cap) throw new Error(`That backup is larger than the ${Math.round(plan.cap / 1e6)} MB an account can keep off-site.`);
  const already = (await storedBackups(get)).some((b) => b.checksum === backend.checksum(raw));
  if (!already) await ask(`An encrypted backup (${Math.round(raw.length / 1e5) / 10} MB)`, () => backend.uploadBackup(who, pick.name, raw, get));
  const backups = await settled(plan, get);
  saveConfig({ account: { ...getConfig().account!, lastSentAt: new Date().toISOString(), lastSentName: pick.name } });
  if (!already) audit({ actor: "system", actorName: "Talqava", kind: "security", action: "Sent an encrypted backup off-site", detail: `${pick.name} to ${backend.label()}` });
  return { name: pick.name, bytes: raw.length, already, backups, space: spaceOf(backups, plan) };
}

const fileIdOk = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/.test(id);

/** Brings an off-site backup back into this computer's backup folder, where it can be tested and restored as usual. */
export async function fetchBackup(id: unknown, get: Fetch = fetch) {
  if (!fileIdOk(id)) throw new Error("That is not one of your off-site backups.");
  const pick = (await storedBackups(get)).find((b) => b.id === id);
  if (!pick) throw new Error("That backup is not kept off-site any more.");
  const raw = await ask("Fetched an off-site backup", () => backend.downloadBackup(session(), pick.id, get));
  if (!raw.subarray(0, MAGIC.length).equals(Buffer.from(MAGIC))) throw new Error("What came back is not a Talqava backup. Nothing was saved.");
  if (backend.checksum(raw) !== pick.checksum) throw new Error("The backup was damaged on the way. Nothing was saved; try again.");
  const dir = backupFolder();
  fs.mkdirSync(dir, { recursive: true });
  const safe = /^talqava-[0-9-]+\.tqbackup$/.test(pick.name) ? pick.name : `talqava-offsite-${pick.id}.tqbackup`;
  let file = path.join(dir, safe);
  if (fs.existsSync(file)) {
    // Already here: the same file needs nothing more; a different one with the same name is kept beside it.
    if (backend.checksum(fs.readFileSync(file)) === pick.checksum) return { name: safe, already: true };
    file = path.join(dir, safe.replace(/\.tqbackup$/, `-offsite.tqbackup`));
  }
  fs.writeFileSync(file, raw, { mode: 0o600 });
  // Its date on this computer is when it was made, so it sorts with the others.
  const made = new Date(pick.madeAt);
  if (!Number.isNaN(made.getTime())) fs.utimesSync(file, made, made);
  audit({ actor: "system", actorName: "Talqava", kind: "security", action: "Brought back an off-site backup", detail: path.basename(file) });
  return { name: path.basename(file), already: false };
}

export async function removeOffsiteBackup(id: unknown, get: Fetch = fetch) {
  checkHold();
  if (!fileIdOk(id)) throw new Error("That is not one of your off-site backups.");
  await ask("Removed an off-site backup", () => backend.removeBackup(session(), id, get));
  return offsiteBackups(get);
}

/** Whether each nightly backup is also sent off-site. */
export function setOffsite(on: unknown) {
  const a = getConfig().account;
  if (!a?.token) throw new Error("Sign in to your Talqava account first, in Settings.");
  saveConfig({ account: { ...a, offsite: Boolean(on) } });
  return accountState();
}

/** After the nightly backup: sends the newest one off-site when that is turned on and it has not gone yet. Never throws. */
export async function nightlyOffsite(get: Fetch = fetch) {
  try {
    const a = getConfig().account;
    const newest = listBackups()[0];
    if (!a?.token || !a.offsite || !newest || a.lastSentName === newest.name) return;
    await sendBackup(newest.name, get);
  } catch (err) {
    audit({ actor: "system", actorName: "Talqava", kind: "security", ok: false, action: "Sending the nightly backup off-site failed", detail: (err as Error).message.slice(0, 200) });
  }
}

/** The nightly backup on this computer, then (when turned on) its off-site copy. */
export function nightly() {
  nightlyBackup();
  void nightlyOffsite();
}

/** A message to Talqava's support. The answer comes by email to the account's address. */
export async function writeToSupport(input: { subject?: unknown; message?: unknown }, get: Fetch = fetch) {
  const message = String(input.message ?? "").trim();
  if (!message) throw new Error("Write a message first.");
  if (message.length > 20000) throw new Error("That message is too long. Keep it under 20,000 characters.");
  // Filed under the account it came from. Nobody outside the team can read it back, the sender included.
  await ask("A message to support", () => backend.sendSupportMessage(session(), { subject: String(input.subject ?? "").trim().slice(0, 120), message, appVersion: appVersion() }, get));
  return { ok: true, email: getConfig().account?.email ?? null };
}
