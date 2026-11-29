// A Talqava account: optional, and only for what needs a server.
//
// Talqava does everything without one. Signing in adds services that run on Talqava's accounts service (an Appwrite
// project, set up from the files in appwrite/): for now, an off-site copy of the encrypted backups, and a private way
// to write to support. Nothing on this computer is unlocked, gated or changed by signing in or out.
//
// Signing in needs no password. The owner types their email in Settings; the service emails a 6-digit code and a
// short phrase; the app shows the same phrase, and the owner types the code. The session that comes back is kept in
// the settings on this computer and never shown to the page.
//
// What is sent, and to where, is in the Privacy Policy. Backups are encrypted here, with the owner's passphrase,
// before they are sent; the service cannot open them. TALQAVA_ACCOUNT_URL=off turns accounts off (for a company that
// forbids it); pointing it, with TALQAVA_ACCOUNT_PROJECT, at your own Appwrite set up from appwrite/ keeps accounts
// on your own server. The rules that protect other people (each sees only their own files, 50 MB, 3 copies) are
// enforced by the service, not by this file.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ACCOUNT_PROJECT, ACCOUNT_URL, DEFAULT_PROJECT, accountsOff, runServiceFunction, serviceHeaders, sessionCookie } from "./appwrite.ts";
import { linkTermsRecord } from "./terms.ts";
import { ROOT } from "./env.ts";
import { getConfig, saveConfig } from "./store.ts";
import { listBackups, makeBackup, backupFolder, nightlyBackup } from "./backup.ts";
import { audit } from "./audit.ts";
import { noteSent } from "./sent.ts";

export { ACCOUNT_URL, accountsOff } from "./appwrite.ts";

type Fetch = typeof fetch;
const MAGIC = "TALQAVA-BACKUP-1\n";

/** What each account may keep off-site. The service enforces the same numbers (appwrite/functions/support). */
export const SPACE = { cap: 50_000_000, keep: 3 } as const;
const BUCKET = "backups";
/** The service's account function (appwrite/functions/support): support messages and account deletion. */
const ACCOUNT_FUNCTION = "support";
/** Appwrite takes files over 5 MB in pieces of this size. */
const CHUNK = 5 * 1024 * 1024;

/** The service's name as people see it: "Talqava's accounts service", or the host of one set up elsewhere. */
const host = () => {
  try {
    const h = new URL(ACCOUNT_URL()).host;
    return /(^|\.)cloud\.appwrite\.io$/.test(h) && ACCOUNT_PROJECT() === DEFAULT_PROJECT ? "Talqava's accounts service" : h;
  } catch {
    return "Talqava's accounts service";
  }
};
const cookieName = sessionCookie;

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

/** Plain sentences for the service's refusals, by Appwrite's error type. */
const SAID: Record<string, string> = {
  user_invalid_token: "That code is not right, or it has run out. Check the email, or ask for a new code.",
  user_blocked: "This account was turned off. Write to us through talqava.com.",
  general_rate_limit_exceeded: "Too many tries in a short time. Wait a minute, then try again.",
  storage_file_type_unsupported: "That is not a Talqava backup file.",
  storage_invalid_file_size: "That backup is larger than the 50 MB an account can keep off-site.",
  storage_file_not_found: "That backup is not kept off-site any more.",
};

/** The session the service handed back, from its cookie. */
function sessionFrom(res: Response): string | null {
  const name = cookieName();
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const m = new RegExp(`^${name}=([^;]+)`).exec(c);
    if (m && m[1] && m[1] !== "deleted") return decodeURIComponent(m[1]);
  }
  try {
    const fallback = JSON.parse(res.headers.get("x-fallback-cookies") || "{}") as Record<string, string>;
    if (fallback[name]) return fallback[name];
  } catch {}
  return null;
}

/** Calls the accounts service. Turns its refusals into plain sentences, and notes what left this computer. */
async function call(method: string, route: string, opts: { body?: unknown; form?: FormData; headers?: Record<string, string>; signedIn?: boolean; what?: string; timeout?: number } = {}, get: Fetch = fetch): Promise<Response> {
  if (accountsOff()) throw new Error("Talqava accounts are turned off on this computer.");
  const token = getConfig().account?.token;
  if (opts.signedIn && !token) throw new Error("Sign in to your Talqava account first, in Settings.");
  const headers: Record<string, string> = { ...serviceHeaders(ACCOUNT_PROJECT(), opts.signedIn ? token : undefined), ...(opts.headers ?? {}) };
  if (!opts.form && opts.body !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await get(`${ACCOUNT_URL()}${route}`, {
      method,
      headers,
      body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
      signal: AbortSignal.timeout(opts.timeout ?? 20_000),
      redirect: "error",
    });
  } catch {
    throw new Error(`${host()} could not be reached. Check this computer is online, then try again.`);
  }
  if (opts.what) noteSent({ kind: "service", to: new URL(ACCOUNT_URL()).host, what: opts.what });
  if (res.status === 401 && opts.signedIn) {
    // The session ended (signed out elsewhere, or the account was deleted): forget it here too.
    saveConfig({ account: undefined });
    throw new Error("You were signed out of your Talqava account. Sign in again in Settings.");
  }
  if (!res.ok) {
    const said = (await res.json().catch(() => null)) as { type?: string; message?: string } | null;
    throw new Error((said?.type && SAID[said.type]) || (res.status === 429 ? SAID.general_rate_limit_exceeded : "") || `${host()} answered with an error (${res.status}). Try again later.`);
  }
  return res;
}

const json = async <T>(res: Response) => (await res.json()) as T;

/** Whether accounts are available, who is signed in, and a sign-in that is waiting. Asks nothing of the server. */
export function accountState() {
  const a = getConfig().account;
  if (waiting && waiting.until < Date.now()) waiting = null;
  return {
    off: accountsOff(),
    site: host(),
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
  const res = await call("POST", "/account/tokens/email", { body: { userId: "unique()", email: address, phrase: true }, what: "Asked for a sign-in code by email" }, get);
  const got = await json<{ userId: string; phrase?: string; expire?: string }>(res);
  const until = got.expire ? Date.parse(got.expire) : NaN;
  waiting = { userId: got.userId, phrase: got.phrase ?? "", email: address, until: Number.isNaN(until) ? Date.now() + 15 * 60_000 : until, tries: 0 };
  return accountState();
}

/** Finishes signing in with the code from the email. */
export async function checkSignIn(code: unknown, get: Fetch = fetch) {
  if (!waiting) throw new Error("Ask for a new code: this sign-in has ended.");
  const secret = String(code ?? "").replace(/\D/g, "");
  if (secret.length !== 6) throw new Error("Type the 6-digit code from the email.");
  const asked = waiting;
  let res: Response;
  try {
    res = await call("POST", "/account/sessions/token", { body: { userId: asked.userId, secret } }, get);
  } catch (err) {
    // A wrong code may be typed again a few times; after that, or once it ran out, the sign-in is over.
    if (!/could not be reached/.test((err as Error).message) && ++asked.tries >= 5) waiting = null;
    throw err;
  }
  const session = await json<{ $id: string; userId: string }>(res);
  const token = sessionFrom(res);
  if (!token) throw new Error(`${host()} signed you in but sent no session back. Try again later.`);
  waiting = null;
  saveConfig({ account: { token, userId: session.userId, sessionId: session.$id, email: asked.email, signedInAt: new Date().toISOString() } });
  // This computer's name, for the list of devices. Best effort: signing in has already worked.
  await nameThisDevice(session.$id, get).catch(() => {});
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

type Prefs = { devices?: Record<string, string> };
async function prefs(get: Fetch): Promise<Prefs> {
  return json<Prefs>(await call("GET", "/account/prefs", { signedIn: true }, get));
}
async function nameThisDevice(sessionId: string, get: Fetch) {
  const p = await prefs(get);
  await call("PATCH", "/account/prefs", { body: { prefs: { ...p, devices: { ...(p.devices ?? {}), [sessionId]: deviceName() } } }, signedIn: true, what: "This computer's name" }, get);
}

/** Signs this computer out. The session is forgotten here even if the service cannot be reached. */
export async function signOut(get: Fetch = fetch) {
  const a = getConfig().account;
  if (a?.token) {
    if (a.sessionId) {
      await (async () => {
        const p = await prefs(get);
        if (p.devices?.[a.sessionId!]) {
          delete p.devices[a.sessionId!];
          await call("PATCH", "/account/prefs", { body: { prefs: p }, signedIn: true, timeout: 8000 }, get);
        }
      })().catch(() => {});
    }
    await call("DELETE", "/account/sessions/current", { signedIn: true, timeout: 8000 }, get).catch(() => {});
    audit({ actor: "system", actorName: "Talqava", kind: "security", action: "Signed out of the Talqava account", detail: a.email });
  }
  saveConfig({ account: undefined });
  return accountState();
}

interface StoredFile {
  $id: string;
  name: string;
  signature: string;
  sizeOriginal: number;
  $createdAt: string;
  chunksTotal?: number;
  chunksUploaded?: number;
}
interface RemoteBackup {
  id: string;
  name: string;
  bytes: number;
  md5: string;
  madeAt: string;
  receivedAt: string;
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

/** The backups kept off-site, newest first. Pieces of an upload that never finished are left out. */
async function storedBackups(get: Fetch): Promise<RemoteBackup[]> {
  const got = await json<{ files: StoredFile[] }>(await call("GET", `/storage/buckets/${BUCKET}/files`, { signedIn: true }, get));
  return got.files
    .filter((f) => !f.chunksTotal || f.chunksUploaded === f.chunksTotal)
    .map((f) => ({ id: f.$id, name: f.name, bytes: f.sizeOriginal, md5: f.signature, madeAt: madeAt(f.name, f.$createdAt), receivedAt: f.$createdAt }))
    .sort((a, b) => b.madeAt.localeCompare(a.madeAt) || b.receivedAt.localeCompare(a.receivedAt));
}
const spaceOf = (backups: RemoteBackup[]): Space => ({ used: backups.reduce((n, b) => n + b.bytes, 0), ...SPACE });

/** The account as the service has it: name, devices signed in, and backup space. */
export async function accountDetails(get: Fetch = fetch) {
  const me = await json<{ $id: string; email: string; name: string; registration: string }>(await call("GET", "/account", { signedIn: true }, get));
  const [sessions, p, backups] = await Promise.all([
    call("GET", "/account/sessions", { signedIn: true }, get).then((r) => json<{ sessions: { $id: string; $createdAt: string; $updatedAt?: string; current: boolean; clientName?: string; osName?: string; deviceName?: string }[] }>(r)),
    prefs(get),
    storedBackups(get),
  ]);
  const kept = getConfig().account;
  if (kept && (kept.email !== me.email || (kept.name ?? "") !== (me.name ?? "") || kept.userId !== me.$id)) saveConfig({ account: { ...kept, email: me.email, name: me.name || undefined, userId: me.$id } });
  const devices = sessions.sessions.map((x) => ({
    device: p.devices?.[x.$id] || [x.clientName, x.osName].filter(Boolean).join(" on ") || "A computer",
    since: x.$createdAt,
    lastUsed: x.$updatedAt ?? x.$createdAt,
    this: x.current,
  }));
  return { ...accountState(), name: me.name || null, accountSince: me.registration, space: spaceOf(backups), devices };
}

export async function renameAccount(name: unknown, get: Fetch = fetch) {
  await call("PATCH", "/account/name", { body: { name: String(name ?? "").trim().slice(0, 60) }, signedIn: true, what: "Changed the account's name" }, get);
  return accountDetails(get);
}

/** Runs one of the service's functions as the signed-in owner, and turns a refusal into its plain sentence. */
async function runFunction(id: string, body: unknown, what: string, get: Fetch) {
  const token = getConfig().account?.token;
  if (!token) throw new Error("Sign in to your Talqava account first, in Settings.");
  let ran: Awaited<ReturnType<typeof runServiceFunction>>;
  try {
    ran = await runServiceFunction(ACCOUNT_URL(), ACCOUNT_PROJECT(), id, body, { session: token, timeout: 60_000 }, get);
  } catch {
    throw new Error(`${host()} could not be reached. Check this computer is online, then try again.`);
  }
  noteSent({ kind: "service", to: new URL(ACCOUNT_URL()).host, what });
  if (ran.reached === 401) {
    saveConfig({ account: undefined });
    throw new Error("You were signed out of your Talqava account. Sign in again in Settings.");
  }
  if (!ran.ok) throw new Error(ran.error || `${host()} could not do that just now. Try again later.`);
}

/** Deletes the account and everything the service keeps for it. The email is typed again as a check. */
export async function deleteAccount(confirm: unknown, get: Fetch = fetch) {
  const email = getConfig().account?.email ?? "";
  if (String(confirm ?? "").trim().toLowerCase() !== email.toLowerCase()) throw new Error("Type your account's email address to delete it.");
  // Only the service can delete an account and its files: its account function does, for whoever calls it.
  await runFunction(ACCOUNT_FUNCTION, { action: "delete-account", confirm: email }, "Deleted the Talqava account", get);
  saveConfig({ account: undefined });
  audit({ actor: "system", actorName: "Talqava", kind: "security", action: "Deleted the Talqava account and its off-site backups", detail: email });
  return accountState();
}

/** The backups kept off-site, newest first, and how much space they use. */
export async function offsiteBackups(get: Fetch = fetch): Promise<{ backups: RemoteBackup[]; space: Space; offsite: boolean; lastSentAt: string | null }> {
  const backups = await storedBackups(get);
  const a = getConfig().account;
  return { backups, space: spaceOf(backups), offsite: Boolean(a?.offsite), lastSentAt: a?.lastSentAt ?? null };
}

/** Removes the oldest backups until the newest few fit. The service does the same after every upload. */
async function trim(get: Fetch): Promise<RemoteBackup[]> {
  const all = await storedBackups(get);
  let used = 0;
  const keep: RemoteBackup[] = [];
  for (const b of all) {
    if (keep.length < SPACE.keep && used + b.bytes <= SPACE.cap) {
      keep.push(b);
      used += b.bytes;
    } else await call("DELETE", `/storage/buckets/${BUCKET}/files/${b.id}`, { signedIn: true }, get).catch(() => {});
  }
  return keep;
}

/** Sends one file to the backups bucket, in 5 MB pieces when it is larger, readable and removable only by its owner. */
async function upload(raw: Buffer, name: string, userId: string, get: Fetch) {
  const fileId = crypto.randomBytes(10).toString("hex");
  const owner = `user:${userId}`;
  for (let start = 0; start < raw.length || start === 0; start += CHUNK) {
    const end = Math.min(start + CHUNK, raw.length);
    const form = new FormData();
    form.append("fileId", fileId);
    form.append("permissions[]", `read("${owner}")`);
    form.append("permissions[]", `delete("${owner}")`);
    form.append("file", new Blob([new Uint8Array(raw.subarray(start, end))], { type: "application/octet-stream" }), name);
    const headers: Record<string, string> = {};
    if (raw.length > CHUNK) {
      headers["content-range"] = `bytes ${start}-${end - 1}/${raw.length}`;
      if (start > 0) headers["x-appwrite-id"] = fileId;
    }
    await call("POST", `/storage/buckets/${BUCKET}/files`, { form, headers, signedIn: true, timeout: 5 * 60_000, what: start === 0 ? `An encrypted backup (${Math.round(raw.length / 1e5) / 10} MB)` : undefined }, get);
    if (end >= raw.length) break;
  }
}

/**
 * Sends a backup off-site: the newest one on this computer, or a new one made now if there is none. It is sent
 * exactly as it is on disk, encrypted with the owner's passphrase. The service keeps the newest few that fit.
 */
export async function sendBackup(name?: unknown, get: Fetch = fetch) {
  const account = getConfig().account;
  if (!account?.token) throw new Error("Sign in to your Talqava account first, in Settings.");
  const all = listBackups();
  let pick = name ? all.find((b) => b.name === String(name)) : all[0];
  if (!pick && !name) {
    const made = makeBackup();
    pick = listBackups().find((b) => b.file === made.file);
  }
  if (!pick) throw new Error("That backup is not on this computer any more.");
  const raw = fs.readFileSync(pick.file);
  if (!raw.subarray(0, MAGIC.length).equals(Buffer.from(MAGIC))) throw new Error("That is not a Talqava backup file.");
  if (raw.length > SPACE.cap) throw new Error(SAID.storage_invalid_file_size);
  const md5 = crypto.createHash("md5").update(raw).digest("hex");
  const already = (await storedBackups(get)).some((b) => b.md5 === md5);
  if (!already) {
    const userId = account.userId || (await json<{ $id: string }>(await call("GET", "/account", { signedIn: true }, get))).$id;
    await upload(raw, pick.name, userId, get);
  }
  const backups = await trim(get);
  saveConfig({ account: { ...getConfig().account!, lastSentAt: new Date().toISOString(), lastSentName: pick.name } });
  if (!already) audit({ actor: "system", actorName: "Talqava", kind: "security", action: "Sent an encrypted backup off-site", detail: `${pick.name} to ${host()}` });
  return { name: pick.name, bytes: raw.length, already, backups, space: spaceOf(backups) };
}

const fileIdOk = (id: unknown) => typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/.test(id);

/** Brings an off-site backup back into this computer's backup folder, where it can be tested and restored as usual. */
export async function fetchBackup(id: unknown, get: Fetch = fetch) {
  if (!fileIdOk(id)) throw new Error("That is not one of your off-site backups.");
  const pick = (await storedBackups(get)).find((b) => b.id === id);
  if (!pick) throw new Error("That backup is not kept off-site any more.");
  const res = await call("GET", `/storage/buckets/${BUCKET}/files/${pick.id}/download`, { signedIn: true, timeout: 10 * 60_000, what: "Fetched an off-site backup" }, get);
  const raw = Buffer.from(await res.arrayBuffer());
  if (!raw.subarray(0, MAGIC.length).equals(Buffer.from(MAGIC))) throw new Error("What came back is not a Talqava backup. Nothing was saved.");
  if (crypto.createHash("md5").update(raw).digest("hex") !== pick.md5) throw new Error("The backup was damaged on the way. Nothing was saved; try again.");
  const dir = backupFolder();
  fs.mkdirSync(dir, { recursive: true });
  const safe = /^talqava-[0-9-]+\.tqbackup$/.test(pick.name) ? pick.name : `talqava-offsite-${pick.id}.tqbackup`;
  let file = path.join(dir, safe);
  if (fs.existsSync(file)) {
    // Already here: the same file needs nothing more; a different one with the same name is kept beside it.
    if (crypto.createHash("md5").update(fs.readFileSync(file)).digest("hex") === pick.md5) return { name: safe, already: true };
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
  if (!fileIdOk(id)) throw new Error("That is not one of your off-site backups.");
  await call("DELETE", `/storage/buckets/${BUCKET}/files/${id}`, { signedIn: true, what: "Removed an off-site backup" }, get);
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
  // The support function files it under the account it came from, and emails it to the team. Nobody outside the team
  // can read it back, the sender included.
  await runFunction(ACCOUNT_FUNCTION, { action: "support", subject: String(input.subject ?? "").trim().slice(0, 120), message, appVersion: appVersion() }, "A message to support", get);
  return { ok: true, email: getConfig().account?.email ?? null };
}
