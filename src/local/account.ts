// A Talqava account: optional, and only for what needs a server.
//
// Talqava does everything without one. Signing in adds services that run on talqava.com: for now, an off-site copy
// of the encrypted backups, and a private way to write to support. Nothing on this computer is unlocked, gated or
// changed by signing in or out.
//
// Signing in needs no password. The owner types their email in Settings; talqava.com emails a link; they open it on
// any device and press "Yes, sign me in" on a page that shows the same code as the app. Meanwhile the app asks every
// few seconds whether that happened, and then gets a token, which is kept in the settings on this computer.
//
// What is sent, and to where, is in the Privacy Policy. Backups are encrypted here, with the owner's passphrase,
// before they are sent; talqava.com cannot open them. TALQAVA_ACCOUNT_URL=off turns accounts off (for a company that
// forbids it), and pointing it at another site with the same WordPress plugin keeps accounts on your own server.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setting } from "../core/index.ts";
import { ROOT } from "./env.ts";
import { getConfig, saveConfig } from "./store.ts";
import { listBackups, makeBackup, backupFolder, nightlyBackup } from "./backup.ts";
import { audit } from "./audit.ts";
import { noteSent } from "./sent.ts";

type Fetch = typeof fetch;
const MAGIC = "TALQAVA-BACKUP-1\n";

/** The address of the accounts service: the Talqava Accounts plugin on talqava.com, unless set otherwise. */
export const ACCOUNT_URL = () => (setting("ACCOUNT_URL") || "https://talqava.com/wp-json/talqava/v1").replace(/\/+$/, "");
export const accountsOff = () => ACCOUNT_URL() === "off" || !/^https?:\/\//.test(ACCOUNT_URL());
const host = () => {
  try {
    return new URL(ACCOUNT_URL()).host;
  } catch {
    return "talqava.com";
  }
};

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

/** A sign-in that is waiting for the email link. Kept only in memory: quitting Talqava ends it. */
let waiting: { session: string; code: string; email: string; until: number } | null = null;

/** Calls the accounts service. Turns its refusals into plain sentences, and notes what left this computer. */
async function call(method: string, route: string, opts: { body?: unknown; raw?: Buffer; headers?: Record<string, string>; signedIn?: boolean; what?: string; timeout?: number } = {}, get: Fetch = fetch): Promise<Response> {
  if (accountsOff()) throw new Error("Talqava accounts are turned off on this computer.");
  const token = getConfig().account?.token;
  if (opts.signedIn && !token) throw new Error("Sign in to your Talqava account first, in Settings.");
  const headers: Record<string, string> = { accept: "application/json", ...(opts.headers ?? {}) };
  if (opts.signedIn) headers["x-talqava-token"] = token!;
  if (opts.raw) headers["content-type"] = "application/octet-stream";
  else if (opts.body !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await get(`${ACCOUNT_URL()}${route}`, {
      method,
      headers,
      body: opts.raw ? new Uint8Array(opts.raw) : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(opts.timeout ?? 20_000),
      redirect: "error",
    });
  } catch {
    throw new Error(`${host()} could not be reached. Check this computer is online, then try again.`);
  }
  if (opts.what) noteSent({ kind: "service", to: host(), what: opts.what });
  if (res.status === 401 && opts.signedIn) {
    // The token was revoked (signed out elsewhere, or the account was deleted): forget it here too.
    saveConfig({ account: undefined });
    throw new Error("You were signed out of your Talqava account. Sign in again in Settings.");
  }
  if (!res.ok) {
    const said = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
    throw new Error(said?.error || said?.message || `${host()} answered with an error (${res.status}). Try again later.`);
  }
  return res;
}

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
    waiting: waiting ? { email: waiting.email, code: waiting.code } : null,
  };
}

/** Starts signing in: talqava.com emails a link. Returns the code the link's page will show. */
export async function startSignIn(email: unknown, get: Fetch = fetch) {
  const address = String(email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || address.length > 190) throw new Error("Give an email address, such as you@example.com.");
  const res = await call("POST", "/account/sign-in", { body: { email: address, device: deviceName() }, what: "Asked for a sign-in email" }, get);
  const got = (await res.json()) as { session: string; code: string; expiresIn: number };
  waiting = { session: got.session, code: got.code, email: address, until: Date.now() + (got.expiresIn || 900) * 1000 };
  return accountState();
}

/** Asked every few seconds while a sign-in waits. Signs in once the link's button was pressed. */
export async function checkSignIn(get: Fetch = fetch) {
  if (!waiting) return accountState();
  const asked = waiting;
  let res: Response;
  try {
    res = await call("POST", "/account/sign-in/wait", { body: { session: asked.session } }, get);
  } catch (err) {
    // The link ran out or was turned down: the sign-in is over, and the reason is said once.
    if (!/could not be reached/.test((err as Error).message)) waiting = null;
    throw err;
  }
  const got = (await res.json()) as { waiting?: boolean; token?: string; account?: { email: string; name?: string } };
  if (got.waiting || !got.token) return accountState();
  waiting = null;
  saveConfig({ account: { token: got.token, email: got.account?.email ?? asked.email, name: got.account?.name || undefined, signedInAt: new Date().toISOString() } });
  audit({ actor: "system", actorName: "Talqava", kind: "security", action: "Signed in to a Talqava account", detail: got.account?.email ?? asked.email });
  return accountState();
}

/** Calls off a sign-in that is waiting. The emailed link then does nothing useful. */
export function cancelSignIn() {
  waiting = null;
  return accountState();
}

/** Signs this computer out. The token is forgotten here even if talqava.com cannot be reached. */
export async function signOut(get: Fetch = fetch) {
  if (getConfig().account?.token) {
    await call("POST", "/account/sign-out", { signedIn: true, timeout: 8000 }, get).catch(() => {});
    audit({ actor: "system", actorName: "Talqava", kind: "security", action: "Signed out of the Talqava account", detail: getConfig().account?.email });
  }
  saveConfig({ account: undefined });
  return accountState();
}

interface RemoteBackup {
  id: number;
  name: string;
  bytes: number;
  sha256: string;
  madeAt: string;
  receivedAt: string;
}
interface Space {
  used: number;
  cap: number;
  keep: number;
}

/** The account as talqava.com has it: name, devices signed in, and backup space. */
export async function accountDetails(get: Fetch = fetch) {
  const res = await call("GET", "/account", { signedIn: true }, get);
  const got = (await res.json()) as { email: string; name: string; since: string; backups: Space; devices: { device: string; since: string; lastUsed: string; this: boolean }[] };
  const kept = getConfig().account;
  if (kept && (kept.email !== got.email || (kept.name ?? "") !== (got.name ?? ""))) saveConfig({ account: { ...kept, email: got.email, name: got.name || undefined } });
  return { ...accountState(), name: got.name || null, accountSince: got.since, space: got.backups, devices: got.devices };
}

export async function renameAccount(name: unknown, get: Fetch = fetch) {
  await call("PATCH", "/account", { body: { name: String(name ?? "").trim().slice(0, 60) }, signedIn: true, what: "Changed the account's name" }, get);
  return accountDetails(get);
}

/** Deletes the account and everything talqava.com keeps for it. The email is typed again as a check. */
export async function deleteAccount(confirm: unknown, get: Fetch = fetch) {
  const email = getConfig().account?.email ?? "";
  if (String(confirm ?? "").trim().toLowerCase() !== email.toLowerCase()) throw new Error("Type your account's email address to delete it.");
  await call("DELETE", "/account", { body: { confirm: email }, signedIn: true, what: "Deleted the Talqava account" }, get);
  saveConfig({ account: undefined });
  audit({ actor: "system", actorName: "Talqava", kind: "security", action: "Deleted the Talqava account and its off-site backups", detail: email });
  return accountState();
}

/** The backups kept off-site, newest first, and how much space they use. */
export async function offsiteBackups(get: Fetch = fetch): Promise<{ backups: RemoteBackup[]; space: Space; offsite: boolean; lastSentAt: string | null }> {
  const res = await call("GET", "/account/backups", { signedIn: true }, get);
  const got = (await res.json()) as { backups: RemoteBackup[]; account: { backups: Space } };
  const a = getConfig().account;
  return { backups: got.backups, space: got.account.backups, offsite: Boolean(a?.offsite), lastSentAt: a?.lastSentAt ?? null };
}

/**
 * Sends a backup off-site: the newest one on this computer, or a new one made now if there is none. It is sent
 * exactly as it is on disk, encrypted with the owner's passphrase. talqava.com keeps the newest few that fit.
 */
export async function sendBackup(name?: unknown, get: Fetch = fetch) {
  if (!getConfig().account?.token) throw new Error("Sign in to your Talqava account first, in Settings.");
  const all = listBackups();
  let pick = name ? all.find((b) => b.name === String(name)) : all[0];
  if (!pick && !name) {
    const made = makeBackup();
    pick = listBackups().find((b) => b.file === made.file);
  }
  if (!pick) throw new Error("That backup is not on this computer any more.");
  const raw = fs.readFileSync(pick.file);
  if (!raw.subarray(0, MAGIC.length).equals(Buffer.from(MAGIC))) throw new Error("That is not a Talqava backup file.");
  const res = await call("POST", "/account/backups", { raw, signedIn: true, headers: { "x-talqava-backup-name": pick.name, "x-talqava-made-at": pick.at }, what: `An encrypted backup (${Math.round(raw.length / 1e5) / 10} MB)`, timeout: 10 * 60_000 }, get);
  const got = (await res.json()) as { backups: RemoteBackup[]; account: { backups: Space }; already?: boolean };
  saveConfig({ account: { ...getConfig().account!, lastSentAt: new Date().toISOString(), lastSentName: pick.name } });
  if (!got.already) audit({ actor: "system", actorName: "Talqava", kind: "security", action: "Sent an encrypted backup off-site", detail: `${pick.name} to ${host()}` });
  return { name: pick.name, bytes: raw.length, already: Boolean(got.already), backups: got.backups, space: got.account.backups };
}

/** Brings an off-site backup back into this computer's backup folder, where it can be tested and restored as usual. */
export async function fetchBackup(id: unknown, get: Fetch = fetch) {
  const n = Number(id);
  if (!Number.isInteger(n) || n < 1) throw new Error("That is not one of your off-site backups.");
  const { backups } = await offsiteBackups(get);
  const pick = backups.find((b) => b.id === n);
  if (!pick) throw new Error("That backup is not kept off-site any more.");
  const res = await call("GET", `/account/backups/${n}`, { signedIn: true, timeout: 10 * 60_000, what: "Fetched an off-site backup" }, get);
  const raw = Buffer.from(await res.arrayBuffer());
  if (!raw.subarray(0, MAGIC.length).equals(Buffer.from(MAGIC))) throw new Error("What came back is not a Talqava backup. Nothing was saved.");
  if (crypto.createHash("sha256").update(raw).digest("hex") !== pick.sha256) throw new Error("The backup was damaged on the way. Nothing was saved; try again.");
  const dir = backupFolder();
  fs.mkdirSync(dir, { recursive: true });
  const safe = /^talqava-[0-9-]+\.tqbackup$/.test(pick.name) ? pick.name : `talqava-offsite-${n}.tqbackup`;
  let file = path.join(dir, safe);
  if (fs.existsSync(file)) {
    // Already here: the same file needs nothing more; a different one with the same name is kept beside it.
    if (crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") === pick.sha256) return { name: safe, already: true };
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
  const n = Number(id);
  if (!Number.isInteger(n) || n < 1) throw new Error("That is not one of your off-site backups.");
  await call("DELETE", `/account/backups/${n}`, { signedIn: true, what: "Removed an off-site backup" }, get);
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
  await call("POST", "/account/support", { body: { subject: String(input.subject ?? "").trim().slice(0, 120), message, appVersion: appVersion() }, signedIn: true, what: "A message to support" }, get);
  return { ok: true, email: getConfig().account?.email ?? null };
}
