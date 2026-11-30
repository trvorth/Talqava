// Signing apps and the catalog, and checking what was signed.
//
// A signed file is JSON: { talqava: "signed", keyId, signature, body }. body is the signed thing itself, kept as the
// exact text that was signed, so checking it never depends on how JSON is written out. signature is Ed25519 over
// that text. Office knows a short list of public keys by keyId and accepts nothing signed by any other.
//
// Two kinds of body are signed:
//   an app package (.tqapp):  { format: 1, kind: "app", manifest, files: { "<name>": "<base64>" } }
//   the catalog (catalog.json): { format: 1, kind: "catalog", issued, apps: [ CatalogEntry ] }
// The catalog also names the SHA-256 of each package, so an old package cannot stand in for a newer one.
import crypto from "node:crypto";
import { checkManifest, fileNameOk, type Manifest } from "./manifest.ts";

export interface Signed {
  talqava: "signed";
  keyId: string;
  signature: string;
  body: string;
}
export interface AppPackage {
  format: 1;
  kind: "app";
  manifest: Manifest;
  files: Record<string, string>;
}
export interface CatalogEntry {
  manifest: Manifest;
  /** The package's file name where the catalog is kept, its SHA-256 (hex) and its size. */
  package: { file: string; sha256: string; bytes: number };
}
export interface Catalog {
  format: 1;
  kind: "catalog";
  issued: string;
  apps: CatalogEntry[];
}
/** Public keys Office trusts, by keyId: the raw 32-byte Ed25519 key, in base64. */
export type TrustedKeys = Record<string, string>;
/** A signing key as kept by whoever signs: never in Office, never in a repository (the test key aside). */
export interface SigningKey {
  keyId: string;
  /** PKCS#8, PEM. */
  privateKey: string;
  /** Raw, base64: what goes in Office's list of trusted keys. */
  publicKey: string;
}

/** Packages are at most this large. */
export const PACKAGE_LIMIT = 20 * 1024 * 1024;

export const sha256 = (raw: Buffer | string) => crypto.createHash("sha256").update(raw).digest("hex");

/** A new signing key. Make the real one on a computer that is not online, and keep it there. */
export function newSigningKey(keyId: string): SigningKey {
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(keyId)) throw new Error("A key's name is lower case letters, digits and dashes.");
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url").toString("base64");
  return { keyId, privateKey: privateKey.export({ format: "pem", type: "pkcs8" }).toString(), publicKey: raw };
}

const publicKeyFrom = (raw: string) => crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(raw, "base64").toString("base64url") }, format: "jwk" });

/** Signs a body. */
export function sign(body: object, key: SigningKey): string {
  const text = JSON.stringify(body);
  const signature = crypto.sign(null, Buffer.from(text), crypto.createPrivateKey(key.privateKey)).toString("base64");
  // The signer's own public key must match, so a mixed-up key file is caught before anything is published.
  if (!crypto.verify(null, Buffer.from(text), publicKeyFrom(key.publicKey), Buffer.from(signature, "base64"))) throw new Error("This signing key's two halves do not match.");
  return `${JSON.stringify({ talqava: "signed", keyId: key.keyId, signature, body: text } satisfies Signed, null, 1)}\n`;
}

/** The body of a signed file, once its signature is checked against the trusted keys. Throws a plain sentence otherwise. */
export function openSigned(raw: Buffer | string, trusted: TrustedKeys): any {
  let s: Signed;
  try {
    s = JSON.parse(raw.toString());
  } catch {
    throw new Error("This is not a signed Talqava file.");
  }
  if (s?.talqava !== "signed" || typeof s.body !== "string" || typeof s.signature !== "string" || typeof s.keyId !== "string") throw new Error("This is not a signed Talqava file.");
  if (!Object.hasOwn(trusted, s.keyId)) throw new Error(`This was signed with a key Talqava does not trust (${s.keyId.slice(0, 40)}).`);
  let ok = false;
  try {
    ok = crypto.verify(null, Buffer.from(s.body), publicKeyFrom(trusted[s.keyId]), Buffer.from(s.signature, "base64"));
  } catch {}
  if (!ok) throw new Error("This file was changed after it was signed, so it cannot be used.");
  return JSON.parse(s.body);
}

/** Makes a package from an app's manifest and files. */
export function packApp(manifest: unknown, files: Record<string, Buffer>): AppPackage {
  const m = checkManifest(manifest);
  const out: Record<string, string> = {};
  for (const name of Object.keys(files).sort()) {
    if (!fileNameOk(name)) throw new Error(`"${name}" is not a file name a package can hold.`);
    out[name] = files[name].toString("base64");
  }
  if (m.screens === "frame" && !out[m.entry!]) throw new Error(`The app's page, ${m.entry}, is not in the package.`);
  return { format: 1, kind: "app", manifest: m, files: out };
}

/** Opens a signed package and checks everything about it; it is safe to use once this returns. */
export function openPackage(raw: Buffer, trusted: TrustedKeys, expect?: { id?: string; version?: string; sha256?: string }): AppPackage {
  if (raw.length > PACKAGE_LIMIT) throw new Error("This app is larger than an app may be.");
  if (expect?.sha256 && sha256(raw) !== expect.sha256) throw new Error("This app is not the one the catalog lists, so it was not added.");
  const p = openSigned(raw, trusted) as AppPackage;
  if (p?.format !== 1 || p.kind !== "app" || !p.files || typeof p.files !== "object") throw new Error("This is not a Talqava app.");
  checkManifest(p.manifest);
  for (const name of Object.keys(p.files)) if (!fileNameOk(name) || typeof p.files[name] !== "string") throw new Error(`The app holds a file Talqava cannot use (${name.slice(0, 80)}).`);
  if (expect?.id && p.manifest.id !== expect.id) throw new Error("This package holds a different app.");
  if (expect?.version && p.manifest.version !== expect.version) throw new Error("This package holds a different version of the app.");
  if (p.manifest.screens === "frame" && !p.files[p.manifest.entry!]) throw new Error("This app has no page to open.");
  return p;
}

/** Opens the signed catalog and checks each entry. */
export function openCatalog(raw: Buffer, trusted: TrustedKeys): Catalog {
  const c = openSigned(raw, trusted) as Catalog;
  if (c?.format !== 1 || c.kind !== "catalog" || !Array.isArray(c.apps)) throw new Error("This is not a Talqava app catalog.");
  for (const e of c.apps) {
    checkManifest(e.manifest);
    if (!e.package || !/^[a-z0-9][a-z0-9.-]{1,60}\.tqapp$/.test(e.package.file) || !/^[0-9a-f]{64}$/.test(e.package.sha256)) throw new Error("The app catalog lists an app it does not say how to fetch.");
  }
  return c;
}

/** The catalog entry for a signed package, ready to list. */
export function catalogEntry(signedPackage: Buffer, trusted: TrustedKeys): CatalogEntry {
  const p = openPackage(signedPackage, trusted);
  return { manifest: p.manifest, package: { file: `${p.manifest.id}-${p.manifest.version}.tqapp`, sha256: sha256(signedPackage), bytes: signedPackage.length } };
}
