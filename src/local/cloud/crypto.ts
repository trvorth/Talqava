// The keys that keep an organization's shared data private (see docs/organizations-and-sync.md).
//
// Everything here runs on the person's own device. The backend only ever receives ciphertext, sealed envelopes and
// public keys. Every algorithm is one that browsers also have (X25519, Ed25519, HKDF-SHA256, AES-256-GCM, scrypt), so
// the web app can do exactly the same with WebCrypto.
//
// - An identity is a person's two key pairs: one to receive sealed keys (X25519), one to sign what they grant (Ed25519).
//   Its private half is stored on the backend only locked with the person's passphrase.
// - A secret key (32 random bytes) encrypts records. Each organization has one per version, and so does each
//   restricted area.
// - An envelope is a secret key sealed for one holder's public key, signed by whoever granted it.
// - A recovery key is an identity whose private half is printed (the owner's emergency kit) or split into shares
//   (Talqava's own recovery key, two of three shares needed).
import crypto from "node:crypto";

export const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
export const unb64 = (text: string) => Buffer.from(text, "base64url");

/** The public half of an identity: what others need to seal keys for this person and check what they sign. */
export interface PublicIdentity {
  boxPub: string;
  signPub: string;
}
export interface Identity extends PublicIdentity {
  boxPriv: string;
  signPriv: string;
}
/** An identity locked with a passphrase, safe to store on the backend. */
export interface LockedIdentity {
  v: 1;
  salt: string;
  box: string;
  pub: PublicIdentity;
}

// ---------- raw key handling ----------
const jwkOf = (kind: "x25519" | "ed25519") => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync(kind as "x25519");
  const pub = publicKey.export({ format: "jwk" }) as { x: string };
  const priv = privateKey.export({ format: "jwk" }) as { d: string };
  return { pub: pub.x, priv: priv.d };
};
const crv = (kind: "x25519" | "ed25519") => (kind === "x25519" ? "X25519" : "Ed25519");
const privateKeyOf = (kind: "x25519" | "ed25519", d: string, x: string) => crypto.createPrivateKey({ key: { kty: "OKP", crv: crv(kind), d, x }, format: "jwk" });
const publicKeyOf = (kind: "x25519" | "ed25519", x: string) => crypto.createPublicKey({ key: { kty: "OKP", crv: crv(kind), x }, format: "jwk" });
/** The public half of a raw X25519 private key, so a printed private key is enough to rebuild the pair. */
function x25519PublicFrom(d: string): string {
  const key = crypto.createPrivateKey({ key: { kty: "OKP", crv: "X25519", d, x: b64(Buffer.alloc(32)) }, format: "jwk" });
  return (crypto.createPublicKey(key).export({ format: "jwk" }) as { x: string }).x;
}
function ed25519PublicFrom(d: string): string {
  const key = crypto.createPrivateKey({ key: { kty: "OKP", crv: "Ed25519", d, x: b64(Buffer.alloc(32)) }, format: "jwk" });
  return (crypto.createPublicKey(key).export({ format: "jwk" }) as { x: string }).x;
}

export function newIdentity(): Identity {
  const box = jwkOf("x25519");
  const sign = jwkOf("ed25519");
  return { boxPub: box.pub, boxPriv: box.priv, signPub: sign.pub, signPriv: sign.priv };
}
export const publicOf = (id: PublicIdentity): PublicIdentity => ({ boxPub: id.boxPub, signPub: id.signPub });

/** Rebuilds an identity from its two private halves (32 bytes each). */
export function identityFromPrivate(boxPriv: Uint8Array, signPriv: Uint8Array): Identity {
  const bp = b64(boxPriv);
  const sp = b64(signPriv);
  return { boxPriv: bp, boxPub: x25519PublicFrom(bp), signPriv: sp, signPub: ed25519PublicFrom(sp) };
}

// ---------- symmetric encryption ----------
export const newSecretKey = () => crypto.randomBytes(32);

/** AES-256-GCM. The result is iv (12) + ciphertext + tag (16). `aad` binds it to where it belongs. */
export function encrypt(key: Uint8Array, plain: Uint8Array, aad: string): Buffer {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, body, c.getAuthTag()]);
}
export function decrypt(key: Uint8Array, sealed: Uint8Array, aad: string): Buffer {
  const buf = Buffer.from(sealed);
  if (buf.length < 28) throw new Error("This encrypted item is damaged.");
  const d = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(buf.subarray(buf.length - 16));
  try {
    return Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]);
  } catch {
    throw new Error("This encrypted item does not open with this key, or it was changed.");
  }
}

// ---------- sealing a key for one holder ----------
/**
 * Seals bytes so only the holder of `boxPub` can open them: an ephemeral X25519 key, HKDF-SHA256 over the shared
 * secret, then AES-256-GCM. The result is the ephemeral public key (32) + the encrypted bytes.
 */
export function seal(boxPub: string, plain: Uint8Array, aad: string): Buffer {
  const eph = jwkOf("x25519");
  const shared = crypto.diffieHellman({ privateKey: privateKeyOf("x25519", eph.priv, eph.pub), publicKey: publicKeyOf("x25519", boxPub) });
  const key = Buffer.from(crypto.hkdfSync("sha256", shared, Buffer.concat([unb64(eph.pub), unb64(boxPub)]), "talqava-seal-v1", 32));
  return Buffer.concat([unb64(eph.pub), encrypt(key, plain, aad)]);
}
export function unseal(id: Pick<Identity, "boxPub" | "boxPriv">, sealed: Uint8Array, aad: string): Buffer {
  const buf = Buffer.from(sealed);
  const ephPub = b64(buf.subarray(0, 32));
  const shared = crypto.diffieHellman({ privateKey: privateKeyOf("x25519", id.boxPriv, id.boxPub), publicKey: publicKeyOf("x25519", ephPub) });
  const key = Buffer.from(crypto.hkdfSync("sha256", shared, Buffer.concat([buf.subarray(0, 32), unb64(id.boxPub)]), "talqava-seal-v1", 32));
  return decrypt(key, buf.subarray(32), aad);
}

// ---------- signing ----------
export const sign = (id: Pick<Identity, "signPub" | "signPriv">, text: string) => b64(crypto.sign(null, Buffer.from(text), privateKeyOf("ed25519", id.signPriv, id.signPub)));
export function verify(signPub: string, text: string, signature: string): boolean {
  try {
    return crypto.verify(null, Buffer.from(text), publicKeyOf("ed25519", signPub), unb64(signature));
  } catch {
    return false;
  }
}

/**
 * A short code two people compare on their screens to be sure the backend handed over the right public key: twelve
 * digits from a hash of both public keys.
 */
export function verificationCode(pub: PublicIdentity): string {
  const h = crypto.createHash("sha256").update(`talqava-verify-v1|${pub.boxPub}|${pub.signPub}`).digest();
  const n = h.readBigUInt64BE(0) % 1_000_000_000_000n;
  return n.toString().padStart(12, "0").replace(/(\d{4})(?=\d)/g, "$1 ");
}

// ---------- locking an identity with a passphrase ----------
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const stretch = (passphrase: string, salt: Uint8Array) => crypto.scryptSync(passphrase.normalize("NFKC"), salt, 32, SCRYPT);
export const MIN_PASSPHRASE = 12;

export function lockIdentity(id: Identity, passphrase: string): LockedIdentity {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Choose a passphrase of at least ${MIN_PASSPHRASE} characters.`);
  const salt = crypto.randomBytes(16);
  const sealed = encrypt(stretch(passphrase, salt), Buffer.from(JSON.stringify({ boxPriv: id.boxPriv, signPriv: id.signPriv })), "talqava-identity-v1");
  return { v: 1, salt: b64(salt), box: b64(sealed), pub: publicOf(id) };
}
export function unlockIdentity(locked: LockedIdentity, passphrase: string): Identity {
  let inner: { boxPriv: string; signPriv: string };
  try {
    inner = JSON.parse(decrypt(stretch(passphrase, unb64(locked.salt)), unb64(locked.box), "talqava-identity-v1").toString());
  } catch {
    throw new Error("That passphrase does not unlock your Talqava keys.");
  }
  return { ...locked.pub, ...inner };
}

// ---------- printed recovery codes ----------
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford's base 32: no I, L, O or U to misread
function toBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}
function fromBase32(text: string, length: number): Buffer {
  const clean = text.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error(`"${ch}" is not part of a recovery code. Check it against the printed kit.`);
    value = ((value << 5) | i) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  if (out.length < length) throw new Error("This recovery code is too short. Check it against the printed kit.");
  return Buffer.from(out.slice(0, length));
}

/** Writes 64 private bytes (box + sign) and a 2-byte check as groups of four characters. */
export function recoveryCodeOf(id: Identity): string {
  const raw = Buffer.concat([unb64(id.boxPriv), unb64(id.signPriv)]);
  const check = crypto.createHash("sha256").update(raw).digest().subarray(0, 2);
  return toBase32(Buffer.concat([raw, check])).match(/.{1,4}/g)!.join("-");
}
export function identityFromRecoveryCode(code: string): Identity {
  const all = fromBase32(code, 66);
  const raw = all.subarray(0, 64);
  if (!crypto.createHash("sha256").update(raw).digest().subarray(0, 2).equals(all.subarray(64, 66))) throw new Error("This recovery code has a mistake in it. Check each group against the printed kit.");
  return identityFromPrivate(raw.subarray(0, 32), raw.subarray(32, 64));
}

// ---------- splitting a secret into shares (Shamir, over GF(256)) ----------
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0); // multiply by 3
    x &= 255;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);
const div = (a: number, b: number) => (a === 0 ? 0 : EXP[LOG[a] + 255 - LOG[b]]);

/** Splits a secret into `n` shares, any `k` of which rebuild it; fewer than `k` say nothing about it. */
export function splitSecret(secret: Uint8Array, n = 3, k = 2): string[] {
  if (k < 2 || n < k || n > 255) throw new Error("A secret is split into at least two needed shares, and no more than 255.");
  const shares = Array.from({ length: n }, () => Buffer.alloc(secret.length));
  for (let b = 0; b < secret.length; b++) {
    const coeffs = [secret[b], ...crypto.randomBytes(k - 1)];
    for (let s = 0; s < n; s++) {
      const x = s + 1;
      let y = 0;
      for (let c = coeffs.length - 1; c >= 0; c--) y = mul(y, x) ^ coeffs[c];
      shares[s][b] = y;
    }
  }
  return shares.map((share, s) => `TQS1-${k}-${s + 1}-${toBase32(share)}`);
}
export function combineShares(shares: string[], length: number): Buffer {
  const parsed = shares.map((text) => {
    const m = /^TQS1-(\d+)-(\d+)-([0-9A-Z]+)$/.exec(text.trim().toUpperCase());
    if (!m) throw new Error("That is not a Talqava recovery share.");
    return { k: Number(m[1]), x: Number(m[2]), y: fromBase32(m[3], length) };
  });
  const k = parsed[0]?.k ?? 2;
  const distinct = [...new Map(parsed.map((p) => [p.x, p])).values()];
  if (distinct.length < k) throw new Error(`${k} different shares are needed; ${distinct.length} given.`);
  const use = distinct.slice(0, k);
  const out = Buffer.alloc(length);
  for (let b = 0; b < length; b++) {
    let value = 0;
    for (let i = 0; i < use.length; i++) {
      let basis = 1;
      for (let j = 0; j < use.length; j++) if (i !== j) basis = mul(basis, div(use[j].x, use[j].x ^ use[i].x));
      value ^= mul(use[i].y[b], basis);
    }
    out[b] = value;
  }
  return out;
}

/** Talqava's own recovery identity split into shares; only the public half goes into the app. */
export function splitIdentity(id: Identity, n = 3, k = 2): string[] {
  return splitSecret(Buffer.concat([unb64(id.boxPriv), unb64(id.signPriv)]), n, k);
}
export function identityFromShares(shares: string[]): Identity {
  const raw = combineShares(shares, 64);
  return identityFromPrivate(raw.subarray(0, 32), raw.subarray(32, 64));
}
