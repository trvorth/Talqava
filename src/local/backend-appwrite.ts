// The Appwrite adapter: the only file that knows accounts and backups run on Appwrite (see backend.ts for the rule).
//
// It calls an Appwrite project, set up from the files in appwrite/, over plain web requests. TALQAVA_ACCOUNT_URL and
// TALQAVA_ACCOUNT_PROJECT point at another project set up the same way. The project makes sure
// each account sees only its own files and stays within its plan.
import crypto from "node:crypto";
import os from "node:os";
import { setting } from "../core/index.ts";
import { BackendError, type Backend, type Fetch, type PieceAddress, type Plan, type Session, type SpaceUsage } from "./backend.ts";

/** Talqava's own project, in New York. Its ID is public, like the address. */
const HOME_URL = "https://nyc.cloud.appwrite.io/v1";
const HOME_PROJECT = "6b0c9eb9003662dc21cf";
const FILES = "/storage/buckets/backups/files";
/** The app catalog and the apps it lists, readable by anyone. A package's file ID is its name without ".tqapp". */
const APPS = "/storage/buckets/apps/files";
/** The function for support messages and deleting one's own account, and the one for terms records. */
const SUPPORT_FUNCTION = "support";
const TERMS_FUNCTION = "terms";
/** What each plan may keep, by its label. The same numbers are enforced by appwrite/functions/support. */
const PLANS: Record<string, Plan> = { free: { name: "Free", cap: 50_000_000, keep: 3 }, plus: { name: "Plus", cap: 5_000_000_000, keep: 30 } };
/** Files larger than this are sent in pieces of this size. */
const CHUNK = 5 * 1024 * 1024;

const trimmed = (url: string) => url.replace(/\/+$/, "");
const url = () => trimmed(setting("ACCOUNT_URL") || HOME_URL);
const project = () => setting("ACCOUNT_PROJECT") || HOME_PROJECT;
const off = () => !/^https?:\/\//.test(url());
const cookie = () => `a_session_${project()}`;
const label = () => (url() === HOME_URL && project() === HOME_PROJECT ? "Talqava's accounts service" : off() ? "Talqava's accounts service" : new URL(url()).host);

/**
 * Says which app and system is asking, in the form the service recognises, so its sign-in email can name the system
 * instead of "UNKNOWN". The app's name is not one it knows, so it leaves that out.
 */
const AGENT = `Mozilla/5.0 (${process.platform === "darwin" ? "Macintosh; Intel Mac OS X 10_15_7" : process.platform === "win32" ? "Windows NT 10.0; Win64; x64" : `X11; Linux ${os.arch()}`}) Talqava`;

/** The service keeps no checksum of a whole file that came in pieces, so a backup's own goes in its name there. */
const nameThere = (name: string, checksum: string) => `${name.replace(/\.tqbackup$/, "")}.${checksum}.tqbackup`;
const nameHere = (name: string) => ((m) => (m ? { name: `${m[1]}.tqbackup`, checksum: m[2] } : null))(/^(.+)\.([0-9a-f]{64})\.tqbackup$/.exec(name));

/** Plain sentences for the service's refusals, by its error type. */
const SAID: Record<string, string> = {
  user_invalid_token: "That code is not right, or it has run out. Check the email, or ask for a new code.",
  user_blocked: "This account was turned off. Write to us through talqava.com.",
  general_rate_limit_exceeded: "Too many tries in a short time. Wait a minute, then try again.",
  storage_file_type_unsupported: "That is not a Talqava backup file.",
  storage_invalid_file_size: "That backup is larger than the 50 MB an account can keep off-site.",
  storage_file_not_found: "That backup is not kept off-site any more.",
};

interface Asking {
  body?: unknown;
  form?: FormData;
  headers?: Record<string, string>;
  session?: Session;
  timeout?: number;
  /** Another address than the accounts service's own. */
  at?: string;
}

async function call(method: string, route: string, opts: Asking, get: Fetch = fetch): Promise<Response> {
  if (!opts.at && off()) throw new BackendError("refused", "Talqava accounts are turned off on this computer.");
  const headers: Record<string, string> = { accept: "application/json", "user-agent": AGENT, "x-appwrite-project": project(), ...opts.headers };
  if (opts.session) {
    headers.cookie = `${cookie()}=${encodeURIComponent(opts.session.token)}`;
    headers["x-fallback-cookies"] = JSON.stringify({ [cookie()]: opts.session.token });
  }
  if (!opts.form && opts.body !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await get(`${opts.at ? trimmed(opts.at) : url()}${route}`, { method, headers, body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined), signal: AbortSignal.timeout(opts.timeout ?? 20_000), redirect: "error" });
  } catch {
    throw new BackendError("unreachable", `${label()} could not be reached. Check this computer is online, then try again.`);
  }
  if (res.ok) return res;
  if (res.status === 401 && opts.session) throw new BackendError("signed-out", "You were signed out of your Talqava account. Sign in again in Settings.");
  const said = (await res.json().catch(() => null)) as { type?: string } | null;
  throw new BackendError("refused", (said?.type && SAID[said.type]) || (res.status === 429 && SAID.general_rate_limit_exceeded) || `${label()} answered with an error (${res.status}). Try again later.`, res.status);
}
const ask = async <T>(method: string, route: string, opts: Asking, get?: Fetch) => (await (await call(method, route, opts, get)).json()) as T;

/** Runs one of the project's functions, and turns its refusal into its plain sentence. */
async function run<T = unknown>(id: string, body: unknown, opts: Asking, get?: Fetch): Promise<T> {
  const ran = await ask<{ status: string; responseStatusCode: number; responseBody: string }>("POST", `/functions/${id}/executions`, { ...opts, body: { body: JSON.stringify(body), async: false, method: "POST", path: "/" } }, get);
  if (ran.status === "completed" && ran.responseStatusCode < 300) {
    try {
      return JSON.parse(ran.responseBody || "{}") as T;
    } catch {
      return {} as T;
    }
  }
  let said: string | undefined;
  try {
    said = (JSON.parse(ran.responseBody) as { error?: string }).error;
  } catch {}
  throw new BackendError("refused", said || `${label()} could not do that just now. Try again later.`);
}

const store = <T>(session: Session, body: Record<string, unknown>, get?: Fetch) => run<T>(SUPPORT_FUNCTION, { action: "storage", ...body }, { session, timeout: 60_000 }, get);

/** A single-use storage address: only to the store's own host, over HTTPS, never with the session. */
async function outside(method: "PUT" | "GET", address: PieceAddress, data: Buffer | undefined, get: Fetch): Promise<Response> {
  if (!/^https:\/\/[a-z0-9.-]+\.amazonaws\.com\//.test(address.url)) throw new BackendError("refused", "Cloud storage gave an address that is not its own.");
  let res: Response;
  try {
    res = await get(address.url, { method, headers: method === "PUT" ? address.headers : {}, body: data ? new Uint8Array(data) : undefined, signal: AbortSignal.timeout(5 * 60_000), redirect: "error" });
  } catch {
    throw new BackendError("unreachable", "Cloud storage could not be reached. Check this computer is online, then try again.");
  }
  if (!res.ok) throw new BackendError("refused", res.status === 403 ? "That storage address has run out. Try again." : `Cloud storage answered with an error (${res.status}). Try again later.`);
  return res;
}

/** The session the service handed back, from its cookie. */
function tokenFrom(res: Response): string | null {
  for (const c of res.headers.getSetCookie()) {
    const m = new RegExp(`^${cookie()}=([^;]+)`).exec(c);
    if (m && m[1] !== "deleted") return decodeURIComponent(m[1]);
  }
  try {
    return (JSON.parse(res.headers.get("x-fallback-cookies") || "{}") as Record<string, string>)[cookie()] ?? null;
  } catch {
    return null;
  }
}

/** The names computers gave themselves, kept with the account's preferences. */
type Prefs = { devices?: Record<string, string> };
const prefs = (session: Session, get?: Fetch) => ask<Prefs>("GET", "/account/prefs", { session }, get);
const savePrefs = (session: Session, p: Prefs, get?: Fetch) => call("PATCH", "/account/prefs", { session, body: { prefs: p }, timeout: 8000 }, get);

const getAccount: Backend["getAccount"] = async (session, get) => {
  const me = await ask<{ $id: string; email: string; name: string; registration: string }>("GET", "/account", { session }, get);
  return { userId: me.$id, email: me.email, name: me.name, since: me.registration };
};

export const appwrite: Backend = {
  url,
  homeUrl: HOME_URL,
  off,
  label,

  async startSignIn(email, get) {
    const got = await ask<{ userId: string; phrase?: string; expire?: string }>("POST", "/account/tokens/email", { body: { userId: "unique()", email, phrase: true } }, get);
    const until = Date.parse(got.expire ?? "");
    return { userId: got.userId, phrase: got.phrase ?? "", until: Number.isNaN(until) ? Date.now() + 15 * 60_000 : until };
  },
  async signIn(userId, code, get) {
    const res = await call("POST", "/account/sessions/token", { body: { userId, secret: code } }, get);
    const got = (await res.json()) as { $id: string; userId: string };
    const token = tokenFrom(res);
    if (!token) throw new BackendError("refused", `${label()} signed you in but sent no session back. Try again later.`);
    return { token, userId: got.userId, sessionId: got.$id };
  },
  async signOut(session, get) {
    if (session.sessionId) {
      await (async () => {
        const p = await prefs(session, get);
        if (!p.devices?.[session.sessionId!]) return;
        delete p.devices[session.sessionId!];
        await savePrefs(session, p, get);
      })().catch(() => {});
    }
    await call("DELETE", "/account/sessions/current", { session, timeout: 8000 }, get);
  },
  async nameDevice(session, name, get) {
    if (!session.sessionId) return;
    const p = await prefs(session, get);
    await savePrefs(session, { ...p, devices: { ...p.devices, [session.sessionId]: name } }, get);
  },
  getAccount,
  async getDevices(session, get) {
    const [got, p] = await Promise.all([ask<{ sessions: { $id: string; $createdAt: string; $updatedAt?: string; current: boolean; clientName?: string; osName?: string }[] }>("GET", "/account/sessions", { session }, get), prefs(session, get)]);
    return got.sessions.map((x) => ({ device: p.devices?.[x.$id] || [x.clientName, x.osName].filter(Boolean).join(" on ") || "A computer", since: x.$createdAt, lastUsed: x.$updatedAt ?? x.$createdAt, this: x.current }));
  },
  // The plan is a label on the account, which only the team can set.
  async getPlan(session, get) {
    const { labels = [] } = await ask<{ labels?: string[] }>("GET", "/account", { session }, get);
    return labels.filter((l) => Object.hasOwn(PLANS, l)).map((l) => PLANS[l]).reduce((best, p) => (p.cap > best.cap ? p : best), PLANS.free);
  },
  async renameAccount(session, name, get) {
    await call("PATCH", "/account/name", { session, body: { name } }, get);
  },
  // The project's function does this, and only for whoever the session belongs to.
  deleteAccount: async (session, get) => void (await run(SUPPORT_FUNCTION, { action: "delete-account", confirm: "DELETE" }, { session, timeout: 60_000 }, get)),

  // Cloud storage: the support function (Appwrite Free allows two functions) checks the caller and the plan's room and
  // hands out single-use Amazon S3 addresses; the bytes go straight to S3. See appwrite/functions/support/src/storage.js.
  storageUsage: (session, space, get) => store<SpaceUsage>(session, { op: "usage", space }, get),
  async reservePieces(session, space, sizes, kind, get) {
    return (await store<{ pieces: PieceAddress[] }>(session, { op: "put", space, sizes, kind }, get)).pieces;
  },
  async sendPiece(address, data, get = fetch) {
    await outside("PUT", address, data, get);
  },
  async confirmPieces(session, space, ids, get) {
    return (await store<{ stored: string[] }>(session, { op: "done", space, ids }, get)).stored;
  },
  async piecesToRead(session, space, ids, get) {
    return (await store<{ pieces: PieceAddress[] }>(session, { op: "get", space, ids }, get)).pieces;
  },
  async readPiece(address, get = fetch) {
    return Buffer.from(await (await outside("GET", address, undefined, get)).arrayBuffer());
  },
  async removePieces(session, space, ids, get) {
    return (await store<{ removed: string[] }>(session, { op: "remove", space, ids }, get)).removed;
  },

  checksum: (raw) => crypto.createHash("sha256").update(raw).digest("hex"),
  async listBackups(session, get) {
    const got = await ask<{ files: { $id: string; name: string; sizeOriginal: number; $createdAt: string; chunksTotal?: number; chunksUploaded?: number }[] }>("GET", `${FILES}?queries[]=${encodeURIComponent(JSON.stringify({ method: "limit", values: [100] }))}`, { session }, get);
    // Pieces of an upload that never finished are left out.
    return got.files.filter((f) => !f.chunksTotal || f.chunksUploaded === f.chunksTotal).map((f) => ({ id: f.$id, ...(nameHere(f.name) ?? { name: f.name, checksum: "" }), bytes: f.sizeOriginal, receivedAt: f.$createdAt }));
  },
  async uploadBackup(session, name, raw, get) {
    const owner = `user:${session.userId ?? (await getAccount(session, get)).userId}`;
    const fileId = crypto.randomBytes(10).toString("hex");
    const there = nameThere(name, appwrite.checksum(raw));
    for (let start = 0; start < raw.length; start += CHUNK) {
      const end = Math.min(start + CHUNK, raw.length);
      const send = async () => {
        const form = new FormData();
        form.append("fileId", fileId);
        // Readable and removable only by its owner.
        form.append("permissions[]", `read("${owner}")`);
        form.append("permissions[]", `delete("${owner}")`);
        form.append("file", new Blob([new Uint8Array(raw.subarray(start, end))], { type: "application/octet-stream" }), there);
        const headers: Record<string, string> = {};
        if (raw.length > CHUNK) headers["content-range"] = `bytes ${start}-${end - 1}/${raw.length}`;
        if (start > 0) headers["x-appwrite-id"] = fileId;
        await call("POST", FILES, { session, form, headers, timeout: 5 * 60_000 }, get);
      };
      // The service sometimes gives up on a piece (a 504, seen live). It is sent again, unless it arrived after all.
      for (let tries = 1; ; tries++) {
        try {
          await send();
          break;
        } catch (err) {
          if (!(err instanceof BackendError) || (err.status ?? 0) < 500 || tries >= 3) throw err;
          const kept = await ask<{ chunksTotal: number; chunksUploaded: number }>("GET", `${FILES}/${fileId}`, { session }, get).catch(() => null);
          if (kept && (kept.chunksUploaded === kept.chunksTotal || kept.chunksUploaded * CHUNK >= end)) break;
        }
      }
    }
  },
  async downloadBackup(session, id, get) {
    return Buffer.from(await (await call("GET", `${FILES}/${id}/download`, { session, timeout: 10 * 60_000 }, get)).arrayBuffer());
  },
  async removeBackup(session, id, get) {
    await call("DELETE", `${FILES}/${id}`, { session }, get);
  },

  sendSupportMessage: async (session, message, get) => void (await run(SUPPORT_FUNCTION, message, { session, timeout: 60_000 }, get)),
  async recordTermsAcceptance(record, at, session, get) {
    // The session goes only to the service it came from, never to another address the record was pointed at.
    const own = !off() && trimmed(at) === url() ? session : undefined;
    const send = (s?: Session) => run(TERMS_FUNCTION, record, { at, session: s, timeout: 15_000 }, get).then(() => true);
    try {
      return await send(own);
    } catch (err) {
      // A session that has ended must not stop the record: it goes without one.
      if (!(err instanceof BackendError && err.kind === "signed-out")) return false;
    }
    return send().catch(() => false);
  },

  async getAppCatalog(get) {
    return Buffer.from(await (await call("GET", `${APPS}/catalog/download`, { timeout: 15_000 }, get)).arrayBuffer());
  },
  async getAppPackage(file, get) {
    const id = file.replace(/\.tqapp$/, "");
    if (!/^[a-z0-9][a-z0-9.-]{1,35}$/.test(id)) throw new BackendError("refused", "That is not an app in the catalog.");
    return Buffer.from(await (await call("GET", `${APPS}/${id}/download`, { timeout: 2 * 60_000 }, get)).arrayBuffer());
  },
};
