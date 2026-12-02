// The server's front door: which names it answers to, the desktop app's launch secret, and limits on what someone
// not signed in can make it do (security findings F17, F41, F58, F74).
import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { BRAND } from "../core/index.ts";
import { HttpError } from "./refusals.ts";
import { people } from "./people.ts";
import { audit } from "./audit.ts";

export const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
/** Other names this copy answers to, such as the name a reverse proxy on the same machine forwards (TALQAVA_HOSTS). */
const EXTRA_HOSTS = new Set((process.env.TALQAVA_HOSTS || "").split(",").map((h) => h.trim().toLowerCase().replace(/:\d+$/, "")).filter(Boolean));
/**
 * A secret the desktop app makes each time it starts. When set, every request to the API must carry it (a cookie the
 * window gets on its first page, or a header), so other accounts and programs on the same computer cannot drive
 * Talqava through its port (F58).
 */
export const LAUNCH = process.env.TALQAVA_LAUNCH_TOKEN || "";
const LAUNCH_COOKIE = `${BRAND.slug}_launch`;

// Without a password the page only answers to this machine's own address, and
// only to requests that come from the page itself. This stops other websites
// open in the same browser from reaching the agent.
export function checkOrigin(req: IncomingMessage, HOST: string, PASSWORD: string) {
  const host = (req.headers.host || "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "").toLowerCase();
  // A copy listening on this computer's own address answers only to this computer's names (and any set in
  // TALQAVA_HOSTS), with or without a password: a page on another site that points its own name at 127.0.0.1 is
  // refused (F74). One listening on the network keeps answering to the names it is reached by, behind its password.
  const known = LOCAL_HOSTS.has(host) || EXTRA_HOSTS.has(host);
  const open = !LOCAL_HOSTS.has(HOST) && !EXTRA_HOSTS.size && (PASSWORD || people.enabled());
  if (!known && !open) throw new HttpError(403, "Open this page as http://localhost.");
  const origin = req.headers.origin;
  if (!origin) return;
  // A page in a sandboxed frame, or opened from a file, says "null": that is another site too.
  let from = "";
  try {
    from = new URL(origin).host;
  } catch {}
  if (from !== req.headers.host) throw new HttpError(403, "Cross-site request refused.");
}

/** Whether a request carries the desktop app's launch secret, when there is one. */
export function launched(req: IncomingMessage): boolean {
  if (!LAUNCH) return true;
  const given = String(req.headers["x-talqava-launch"] ?? "") || (new RegExp(`(?:^|;\\s*)${LAUNCH_COOKIE}=([a-f0-9]+)`).exec(req.headers.cookie || "")?.[1] ?? "");
  return given.length === LAUNCH.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(LAUNCH));
}

/** The desktop window's first page carries the launch secret once; it becomes a cookie, and the address is cleaned. */
export function takeLaunch(req: IncomingMessage, res: ServerResponse, url: URL): boolean {
  if (!LAUNCH || req.method !== "GET" || !url.searchParams.has("launch")) return false;
  const given = url.searchParams.get("launch") ?? "";
  if (given.length !== LAUNCH.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(LAUNCH))) return false;
  res.writeHead(302, { location: url.pathname, "cache-control": "no-store", "set-cookie": `${LAUNCH_COOKIE}=${LAUNCH}; HttpOnly; SameSite=Strict; Path=/` });
  res.end();
  return true;
}

/**
 * Refusals from someone not signed in are written at most 30 a minute; the rest are counted in one line, so nobody can
 * flood the activity log from outside until its older history rotates away (F17).
 */
let refusals = { minute: 0, written: 0, dropped: 0 };
export function auditRefused(entry: Parameters<typeof audit>[0]) {
  const minute = Math.floor(Date.now() / 60_000);
  if (minute !== refusals.minute) {
    if (refusals.dropped) audit({ actor: "system", actorName: "Talqava", kind: "security", ok: false, action: `${refusals.dropped} more refused requests from someone not signed in were not written one by one`, detail: "More than 30 in one minute" });
    refusals = { minute, written: 0, dropped: 0 };
  }
  if (refusals.written++ < 30) audit(entry);
  else refusals.dropped++;
}

/** Someone not signed in has only a few request bodies read at a time, so nobody can fill the memory from outside. */
let strangerReads = 0;
export async function strangerLimit<T>(known: boolean, read: () => Promise<T>): Promise<T> {
  if (known) return read();
  if (strangerReads >= 32) throw new HttpError(503, "Too many requests at once. Try again in a moment.");
  strangerReads++;
  try {
    return await read();
  } finally {
    strangerReads--;
  }
}

/** Whoever sets the single sign-on provider decides who can sign in as anyone: only the owner may change which one (F81). */
export function checkSsoChange(me: { role: string } | null, body: { issuer?: unknown; clientId?: unknown }, now: { issuer: string; clientId: string } | null) {
  if (!me || me.role === "owner") return;
  const same = (a: unknown, b: string | undefined) => String(a ?? "").replace(/\/$/, "") === (b ?? "").replace(/\/$/, "");
  if (!body.issuer ? Boolean(now) : !same(body.issuer, now?.issuer) || !same(body.clientId, now?.clientId)) throw new HttpError(403, "Only the owner can choose or change the single sign-on provider.");
}

/**
 * Proxies on this machine or network that Talqava trusts to say who the client is (TALQAVA_TRUST_PROXY, addresses
 * separated by commas). Behind such a proxy every request arrives from the proxy's address, so the approved-networks
 * rule judges the address the proxy names in X-Forwarded-For instead; without this, it would see only the proxy (F27).
 */
const TRUSTED = new Set((process.env.TALQAVA_TRUST_PROXY || "").split(",").map((a) => a.trim().replace(/^::ffff:/, "")).filter(Boolean));
export function clientAddress(req: IncomingMessage): string {
  const peer = String(req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  if (!TRUSTED.has(peer)) return peer;
  // The right-most address the trusted proxies did not add themselves is the client; the rest could be made up.
  const chain = String(req.headers["x-forwarded-for"] ?? "").split(",").map((a) => a.trim().replace(/^::ffff:/, "")).filter(Boolean);
  // With no such header the request did not come through the proxy (an SSH tunnel, a browser on this machine).
  if (!chain.length) return peer;
  for (let i = chain.length - 1; i >= 0; i--) if (!TRUSTED.has(chain[i])) return chain[i];
  return "";
}

/**
 * The settings as a role may see them. A connector's address or command line can hold its key (a hosted connector's
 * secret path, a program's argument), so only owners and administrators get them whole; others see its name and
 * host (F80).
 */
export function forRole<T extends { mcpServers: { name: string; url?: string | null; command: string | null; hasToken: boolean }[] }>(config: T, me: { role: string } | null): T {
  if (!me || me.role === "owner" || me.role === "admin") return config;
  const hostOf = (url?: string | null) => {
    try {
      return url ? new URL(url).host : null;
    } catch {
      return null;
    }
  };
  return { ...config, mcpServers: config.mcpServers.map((s) => ({ name: s.name, url: hostOf(s.url), command: s.command ? "(a program on this computer)" : null, hasToken: s.hasToken })) };
}
