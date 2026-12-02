// Reaching the outside web, and nothing else. Agents read pages and call APIs; they must never reach this computer,
// the local network or a cloud's credential service, because Talqava's own server answers on this computer and would
// treat such a request as the owner's.
//
// Two rules make that hold:
// 1. The address is looked up once and checked, and the connection is made to exactly that address, so a name whose
//    address changes between the check and the connection (DNS rebinding) cannot slip through.
// 2. An address is judged by what it really is: an IPv4 address written inside an IPv6 one (mapped, compatible,
//    NAT64, 6to4), in any spelling, is judged as the IPv4 address it carries.
//
// The list of address kinds to refuse follows the resolved-address check of Anthropic's Sandbox Runtime
// (Apache-2.0, https://github.com/anthropic-experimental/sandbox-runtime). The code here is Talqava's own.
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import type { LookupFunction } from "node:net";

/** The 16 bytes of an IPv6 address, or null when it is not one. */
function ipv6Bytes(text: string): number[] | null {
  let ip = text.replace(/^\[|\]$/g, "").replace(/%.*$/, "").toLowerCase();
  if (!net.isIPv6(ip)) return null;
  // A trailing dotted IPv4 part becomes two groups.
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (dotted) {
    const [a, b, c, d] = dotted[1].split(".").map(Number);
    ip = ip.slice(0, -dotted[1].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = ip.includes("::") ? ip.split("::") : [ip, null];
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === null ? left : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  if (groups.length !== 8) return null;
  return groups.flatMap((g) => {
    const n = parseInt(g || "0", 16);
    return [n >> 8, n & 255];
  });
}

const ipv4Private = (a: number, b: number, c: number, d: number): boolean =>
  a === 0 || // "this network", including 0.0.0.0
  a === 10 ||
  a === 127 ||
  (a === 169 && b === 254) || // link-local, where cloud metadata lives
  (a === 172 && b >= 16 && b <= 31) ||
  (a === 192 && b === 168) ||
  (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
  (a === 100 && b === 100 && c === 100 && d === 200) || // Alibaba metadata
  (a === 168 && b === 63 && c === 129 && d === 16) || // Azure platform
  (a === 192 && b === 0 && c === 0) || // IETF, including 192.0.0.192 (Oracle metadata)
  (a === 198 && (b === 18 || b === 19)) || // benchmarking
  a >= 224; // multicast, reserved and broadcast

/** True for loopback, private, link-local, metadata and other addresses that are not the public internet. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, "").toLowerCase();
  if (net.isIPv4(ip)) {
    const [a, b, c, d] = ip.split(".").map(Number);
    return ipv4Private(a, b, c, d);
  }
  const bytes = ipv6Bytes(ip);
  if (!bytes) return true; // not an address at all: refuse
  const zero = (from: number, to: number) => bytes.slice(from, to).every((x) => x === 0);
  const v4 = (at: number) => ipv4Private(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  // ::ffff:a.b.c.d (mapped), ::a.b.c.d (compatible, which also covers :: and ::1), ::ffff:0:a.b.c.d (translated)
  if (zero(0, 10) && bytes[10] === 0xff && bytes[11] === 0xff) return v4(12);
  if (zero(0, 12)) return true;
  if (zero(0, 8) && bytes[8] === 0xff && bytes[9] === 0xff && zero(10, 12)) return v4(12);
  // NAT64 well-known prefix 64:ff9b::/96 and 6to4 2002::/16 carry an IPv4 address inside.
  if (bytes[0] === 0 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && zero(4, 12)) return v4(12);
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return v4(2);
  if ((bytes[0] & 0xfe) === 0xfc) return true; // unique local fc00::/7, including AWS fd00:ec2::254
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true; // link-local fe80::/10
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0xc0) return true; // old site-local fec0::/10
  if (bytes[0] === 0xff) return true; // multicast
  return false;
}

/** Every address this computer answers on: a server listening on 0.0.0.0 answers on all of them, not only loopback. */
function ownAddresses(): Set<string> {
  const own = new Set<string>();
  for (const list of Object.values(os.networkInterfaces())) for (const entry of list ?? []) own.add(entry.address.toLowerCase());
  return own;
}

/** Why an address may not be reached, or null when it may. */
export function refusedAddress(address: string): string | null {
  if (isPrivateAddress(address)) return "is on this computer or a private network";
  if (ownAddresses().has(address.replace(/^\[|\]$/g, "").toLowerCase())) return "is this computer";
  return null;
}

const LOCAL_NAMES = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.home\.arpa|metadata\.google\.internal)$/i;

/** A refusal of a host before anything is looked up, or null. */
export function refusedName(hostname: string): string | null {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (LOCAL_NAMES.test(host)) return `${hostname} is on this computer or a private network, so it is not reached.`;
  if (net.isIP(host)) {
    const why = refusedAddress(host);
    if (why) return `${hostname} ${why}, so it is not reached.`;
  }
  return null;
}

/**
 * A DNS lookup that refuses every address that is not on the public internet. The connection is then made to the
 * address it returns, so the check and the connection always agree.
 */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, found) => {
    if (err) return (callback as (e: Error | null, a: string, f?: number) => void)(err, "", 4);
    const list = (Array.isArray(found) ? found : [{ address: found as unknown as string, family: 4 }]) as dns.LookupAddress[];
    const bad = list.map((entry) => refusedAddress(entry.address)).find(Boolean);
    if (!list.length || bad) {
      const error = Object.assign(new Error(`${hostname} ${bad ?? "has no address"}, so it is not reached.`), { code: "ETALQAVA_PRIVATE" });
      return (callback as (e: Error | null, a: string, f?: number) => void)(error, "", 4);
    }
    if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    (callback as (e: null, a: string, f: number) => void)(null, list[0].address, list[0].family);
  });
};

export interface WebResponse {
  status: number;
  ok: boolean;
  statusText: string;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

export interface WebRequest {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  /** Reach this computer and the local network too. Only for tests and for an owner who turned it on. */
  allowPrivate?: boolean;
  /** Stop reading the reply after this many bytes. */
  maxBytes?: number;
}

/**
 * One HTTP request to the public internet, without following redirects (each caller follows them by hand and
 * checks every hop). Refuses this computer, the local network and cloud metadata, after the address is looked up.
 */
export function webRequest(url: URL, init: WebRequest = {}): Promise<WebResponse> {
  if (!["http:", "https:"].includes(url.protocol)) return Promise.reject(new Error("Only http and https addresses are supported."));
  if (!init.allowPrivate) {
    const refused = refusedName(url.hostname);
    if (refused) return Promise.reject(new Error(refused));
  }
  const client = url.protocol === "https:" ? https : http;
  const maxBytes = init.maxBytes ?? 5_000_000;
  return new Promise((resolve, reject) => {
    const req = client.request(
      url,
      {
        method: init.method ?? "GET",
        headers: { "user-agent": "Talqava", ...(init.headers ?? {}) },
        ...(init.allowPrivate ? {} : { lookup: publicLookup }),
        signal: init.signal,
        // A fresh connection each time, so a connection opened to one checked address is never reused for another name.
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let done = false;
        const body = new Promise<string>((ok, fail) => {
          res.on("data", (chunk: Buffer) => {
            if (done) return;
            size += chunk.length;
            if (size > maxBytes) {
              done = true;
              chunks.push(chunk.subarray(0, Math.max(0, chunk.length - (size - maxBytes))));
              res.destroy();
              ok(Buffer.concat(chunks).toString("utf8"));
              return;
            }
            chunks.push(chunk);
          });
          res.on("end", () => !done && ((done = true), ok(Buffer.concat(chunks).toString("utf8"))));
          res.on("error", (err) => !done && ((done = true), fail(err)));
          res.on("close", () => !done && ((done = true), ok(Buffer.concat(chunks).toString("utf8"))));
        });
        body.catch(() => {});
        resolve({
          status: res.statusCode ?? 0,
          ok: (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300,
          statusText: res.statusMessage ?? "",
          headers: {
            get(name: string) {
              const value = res.headers[name.toLowerCase()];
              return value === undefined ? null : Array.isArray(value) ? value.join(", ") : String(value);
            },
          },
          text: () => body,
        });
      },
    );
    req.on("error", (err) => reject((err as { code?: string }).code === "ETALQAVA_PRIVATE" ? new Error(err.message) : err));
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}
