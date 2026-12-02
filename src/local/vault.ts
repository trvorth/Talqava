// The vault: the owner's AI keys, kept encrypted on this computer.
//
// The keys someone pastes under Connections › AI models (their own Anthropic, OpenAI or other key, which they pay the
// service for directly) are never written to the settings file as they are. Each one is encrypted (AES-256-GCM) with
// a vault key, and the vault key is kept where the computer keeps passwords:
//
//   - on a Mac, the login Keychain (an item called "Talqava", one per data folder);
//   - on Linux, the desktop's password store through secret-tool, when it is installed;
//   - otherwise (a server, Docker, Windows for now), a file beside the settings, readable only by this user. That is
//     no stronger than the computer's own disk encryption, but a copy of the settings on its own never holds a key.
//
// A vault key can also be given with TALQAVA_VAULT_KEY (64 hex characters), for a server that has a secret store of
// its own. Tests keep theirs in a file, so running them never touches the Keychain.
//
// Backups are encrypted with the owner's passphrase, so the settings inside a backup hold the keys opened: a backup
// restored on another computer keeps working there, and the keys are sealed again with that computer's vault key.
//
// Later, for agents that run in the cloud while this computer is off: a key the owner chooses to share is sealed
// again, on this computer, to the cloud runner's public key (X25519), and only that sealed copy is synced. Talqava's
// servers store it but cannot open it; only the runner can, at the moment it runs that owner's agent. Nothing here
// changes for that: what is on this computer stays sealed with this computer's vault key.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { setting } from "../core/index.ts";

const PREFIX = "vault:v1:";
const SERVICE = "Talqava";
const LABEL = "Talqava AI keys";
/** Ties every sealed value to its purpose, so it cannot be passed off as anything else. */
const AAD = Buffer.from("talqava ai key");

/** Where the vault key is kept. */
export type VaultPlace = "keychain" | "password-store" | "file" | "setting";

interface Held {
  dir: string;
  key: Buffer | null;
  place: VaultPlace | null;
  /** Why the vault key could not be read, when it exists but could not be opened (a locked Keychain). */
  problem?: string;
}
let held: Held | null = null;

export const isSealed = (value: unknown): value is string => typeof value === "string" && value.startsWith(PREFIX);

/** One Keychain item per data folder, so a test copy of Talqava never shares keys with the real one. */
const account = (dir: string) => `ai-keys-${crypto.createHash("sha256").update(path.resolve(dir)).digest("hex").slice(0, 12)}`;
const keyFile = (dir: string) => path.join(dir, "vault.key");
const fromHex = (hex: string): Buffer | null => (/^[0-9a-f]{64}$/i.test(hex.trim()) ? Buffer.from(hex.trim(), "hex") : null);
const usesSystemStore = () => setting("VAULT") !== "file" && !process.env.NODE_TEST_CONTEXT;

type Lookup = { key: Buffer } | { missing: true } | { problem: string } | { unavailable: true };

function lookInSystemStore(dir: string): Lookup {
  if (!usesSystemStore()) return { unavailable: true };
  if (process.platform === "darwin") {
    try {
      const out = execFileSync("security", ["find-generic-password", "-s", SERVICE, "-a", account(dir), "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15_000 });
      const key = fromHex(out);
      return key ? { key } : { problem: "The Keychain item for your AI keys is damaged." };
    } catch (err) {
      const e = err as { status?: number; code?: string };
      if (e.code === "ENOENT") return { unavailable: true };
      // 44: no such item yet.
      if (e.status === 44) return { missing: true };
      return { problem: "Your Mac's Keychain could not be opened. It may be locked." };
    }
  }
  if (process.platform === "linux") {
    try {
      const out = execFileSync("secret-tool", ["lookup", "service", SERVICE, "account", account(dir)], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15_000 });
      const key = fromHex(out);
      return key ? { key } : { missing: true };
    } catch (err) {
      const e = err as { status?: number; code?: string; stdout?: string };
      if (e.code === "ENOENT") return { unavailable: true };
      // secret-tool answers 1 with nothing when there is no such item; a password store that is not running is treated the same.
      return e.status === 1 && !String(e.stdout ?? "").trim() ? { missing: true } : { unavailable: true };
    }
  }
  return { unavailable: true };
}

function putInSystemStore(dir: string, hex: string): boolean {
  if (!usesSystemStore()) return false;
  try {
    if (process.platform === "darwin") {
      // -U updates an item that is already there. The key is passed once, to Apple's own tool, by this same user.
      execFileSync("security", ["add-generic-password", "-U", "-s", SERVICE, "-a", account(dir), "-l", LABEL, "-w", hex], { stdio: "ignore", timeout: 15_000 });
    } else if (process.platform === "linux") {
      execFileSync("secret-tool", ["store", `--label=${LABEL}`, "service", SERVICE, "account", account(dir)], { input: hex, stdio: ["pipe", "ignore", "ignore"], timeout: 15_000 });
    } else return false;
  } catch {
    return false;
  }
  const back = lookInSystemStore(dir);
  return "key" in back && back.key.toString("hex") === hex;
}

/**
 * The vault key for a data folder. With `make`, one is made when there is none yet (only when there is a key to seal,
 * so a copy of Talqava with no AI key never touches the Keychain). Never makes a new one while an existing one only
 * cannot be opened right now: keys sealed with it would be lost.
 */
function vaultKey(dir: string, make: boolean): Held {
  if (held && held.dir === dir && (held.key || !make || held.problem)) return held;
  const given = setting("VAULT_KEY");
  if (given) {
    const key = fromHex(given);
    return (held = key ? { dir, key, place: "setting" } : { dir, key: null, place: null, problem: "TALQAVA_VAULT_KEY must be 64 hex characters." });
  }
  try {
    const key = fromHex(fs.readFileSync(keyFile(dir), "utf8"));
    if (key) return (held = { dir, key, place: "file" });
  } catch {
    // No key file: look in the computer's password store.
  }
  const found = lookInSystemStore(dir);
  if ("key" in found) return (held = { dir, key: found.key, place: process.platform === "darwin" ? "keychain" : "password-store" });
  if ("problem" in found) return (held = { dir, key: null, place: null, problem: found.problem });
  if (!make) return (held = { dir, key: null, place: null });
  const hex = crypto.randomBytes(32).toString("hex");
  if (putInSystemStore(dir, hex)) return (held = { dir, key: Buffer.from(hex, "hex"), place: process.platform === "darwin" ? "keychain" : "password-store" });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(keyFile(dir), hex, { mode: 0o600, flag: "wx" });
  return (held = { dir, key: Buffer.from(hex, "hex"), place: "file" });
}

/** Where this data folder's vault key is kept, and why it cannot be opened when it cannot. */
export function vaultStatus(dir: string): { place: VaultPlace | null; problem?: string } {
  const h = vaultKey(dir, false);
  return { place: h.place, ...(h.problem ? { problem: h.problem } : {}) };
}

export function seal(plain: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(AAD);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/** The value inside, or null when this key does not open it or it was changed. */
export function unseal(sealed: string, key: Buffer): string | null {
  try {
    const raw = Buffer.from(sealed.slice(PREFIX.length), "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAAD(AAD);
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** The settings fields that hold AI keys. */
interface Keyed {
  apiKey?: string;
  providers?: { id: string; apiKey?: string; moreKeys?: string[] }[];
}

/** Sealed values that could not be opened, by where they are in the settings; written back as they were. */
export type Unopened = Map<string, string | string[]>;

/**
 * The settings as read from the file, with every AI key opened. A key that cannot be opened (the Keychain is locked,
 * or the settings came from another computer without its vault key) reads as no key, and is kept in `unopened` so
 * that saving the settings never loses it.
 */
export function openKeys<T extends Keyed>(raw: T, dir: string): { cfg: T; unopened: Unopened; plain: boolean } {
  const unopened: Unopened = new Map();
  let plain = false;
  const needsKey = isSealed(raw.apiKey) || (raw.providers ?? []).some((p) => isSealed(p?.apiKey) || (p?.moreKeys ?? []).some(isSealed));
  const key = needsKey ? vaultKey(dir, false).key : null;
  /** The key inside a value, or null when it is sealed and cannot be opened. */
  const openOne = (value: string): string | null => {
    if (!isSealed(value)) {
      plain = true;
      return value;
    }
    return key ? unseal(value, key) : null;
  };
  const cfg = { ...raw };
  if (raw.apiKey) {
    const opened = openOne(raw.apiKey);
    if (opened === null) unopened.set("apiKey", raw.apiKey);
    cfg.apiKey = opened ?? "";
  }
  if (Array.isArray(raw.providers)) {
    cfg.providers = raw.providers.map((p) => {
      if (!p || typeof p !== "object") return p;
      const next = { ...p };
      if (p.apiKey) {
        const opened = openOne(p.apiKey);
        if (opened === null) unopened.set(`providers.${p.id}.apiKey`, p.apiKey);
        next.apiKey = opened ?? "";
      }
      if (Array.isArray(p.moreKeys)) {
        const opened = p.moreKeys.map((k) => (k ? openOne(k) : k));
        // The extra keys are kept, or lost, together.
        if (opened.some((k) => k === null)) {
          unopened.set(`providers.${p.id}.moreKeys`, p.moreKeys);
          next.moreKeys = [];
        } else next.moreKeys = opened.filter((k): k is string => Boolean(k));
      }
      return next;
    });
  }
  return { cfg, unopened, plain };
}

/**
 * The settings as they are written to the file: every AI key sealed. With `sealed: false`, the keys are left open,
 * for the settings inside an encrypted backup. When no vault key can be had at all, keys are written as they are
 * (as they were before the vault) and sealed the next time it can be opened.
 */
export function sealKeys<T extends Keyed>(cfg: T, dir: string, unopened: Unopened, { sealed = true } = {}): T {
  const anyPlain = (v: string | undefined) => Boolean(v) && !isSealed(v);
  const needsKey = sealed && (anyPlain(cfg.apiKey) || (cfg.providers ?? []).some((p) => anyPlain(p?.apiKey) || (p?.moreKeys ?? []).some(anyPlain)));
  const key = needsKey ? vaultKey(dir, true).key : null;
  const close = (value: string | undefined): string | undefined => (key && anyPlain(value) ? seal(value!, key) : value);
  const out = { ...cfg };
  if ("apiKey" in cfg) {
    const kept = unopened.get("apiKey");
    out.apiKey = !cfg.apiKey && typeof kept === "string" ? kept : close(cfg.apiKey);
  }
  if (Array.isArray(cfg.providers)) {
    out.providers = cfg.providers.map((p) => {
      if (!p || typeof p !== "object") return p;
      const next = { ...p };
      const keptKey = unopened.get(`providers.${p.id}.apiKey`);
      if (!p.apiKey && typeof keptKey === "string") next.apiKey = keptKey;
      else if (p.apiKey !== undefined) next.apiKey = close(p.apiKey);
      const keptMore = unopened.get(`providers.${p.id}.moreKeys`);
      if (!p.moreKeys?.length && Array.isArray(keptMore)) next.moreKeys = keptMore;
      else if (Array.isArray(p.moreKeys)) next.moreKeys = p.moreKeys.map((k) => close(k) ?? k);
      return next;
    });
  }
  return out;
}

/** Forgets the vault key held in memory; for tests that change the data folder or the vault key. */
/** The vault key already in use, as hex (for hiding it from tool output), or null. Never makes or looks one up. */
export const heldVaultKey = (): string | null => held?.key?.toString("hex") ?? null;

export function forgetVaultKey() {
  held = null;
}
