// Cloud copies of files, for Files, Contacts, backups and sync: sealed on this computer, then sent in pieces to the
// signed-in person's or their organization's cloud space through the backend adapter (backend.ts).
//
// Nothing leaves here readable. Each piece is sealed with AES-256-GCM under the caller's key (a person's own key, or
// the organization's), bound to its file and its place in it, so pieces cannot be swapped or reordered unnoticed. The
// service stores pieces by number only: no names, no sizes beyond each piece's own, no content. What ties the pieces
// back into a file (the receipt below) stays on this computer, in the app's own records.
import crypto from "node:crypto";
import { backend, BackendError, type Fetch, type Session, type Space, type StoredKind } from "./backend.ts";

/** Plain bytes per piece. Sealed, each is 29 bytes larger. The service takes up to 64 MB a piece. */
export const PIECE = 32 * 1024 * 1024;
/** Pieces asked for in one call to the service (its limit is 100). */
const BATCH = 100;
const VERSION = 1;
const OVERHEAD = 1 + 12 + 16;

/** What this computer keeps to read a stored file back. Not secret on its own, but kept with the app's records. */
export interface CloudReceipt {
  v: 1;
  space: Space;
  kind: StoredKind;
  /** Random, binds the pieces to this one file. */
  tag: string;
  bytes: number;
  sha256: string;
  pieces: string[];
}

const aad = (tag: string, i: number, count: number) => Buffer.from(`talqava-piece:${tag}:${i}:${count}`);

export function sealPiece(key: Buffer, plain: Buffer, tag: string, i: number, count: number): Buffer {
  if (key.length !== 32) throw new Error("A cloud key is 32 bytes");
  const nonce = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, nonce);
  c.setAAD(aad(tag, i, count));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([Buffer.from([VERSION]), nonce, body, c.getAuthTag()]);
}

export function openPiece(key: Buffer, sealed: Buffer, tag: string, i: number, count: number): Buffer {
  if (sealed.length < OVERHEAD || sealed[0] !== VERSION) throw new BackendError("refused", "A stored piece is damaged or from a newer Talqava.");
  const d = crypto.createDecipheriv("aes-256-gcm", key, sealed.subarray(1, 13));
  d.setAAD(aad(tag, i, count));
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  try {
    return Buffer.concat([d.update(sealed.subarray(13, sealed.length - 16)), d.final()]);
  } catch {
    throw new BackendError("refused", "A stored piece could not be opened: it was changed, or it belongs to another key.");
  }
}

const hash = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");

/** Seals and stores one file. Pieces that were given room but not sent are removed again on failure. */
export async function putFile(session: Session, space: Space, kind: StoredKind, key: Buffer, data: Buffer, get?: Fetch, piece = PIECE): Promise<CloudReceipt> {
  const tag = crypto.randomBytes(16).toString("hex");
  const count = Math.max(1, Math.ceil(data.length / piece));
  const ids: string[] = [];
  try {
    for (let first = 0; first < count; first += BATCH) {
      const sealed = Array.from({ length: Math.min(BATCH, count - first) }, (_, j) => {
        const i = first + j;
        return sealPiece(key, data.subarray(i * piece, Math.min(data.length, (i + 1) * piece)), tag, i, count);
      });
      const addresses = await backend.reservePieces(session, space, sealed.map((s) => s.length), kind, get);
      ids.push(...addresses.map((a) => a.id));
      for (let j = 0; j < addresses.length; j++) await backend.sendPiece(addresses[j], sealed[j], get);
      const stored = new Set(await backend.confirmPieces(session, space, addresses.map((a) => a.id), get));
      if (addresses.some((a) => !stored.has(a.id))) throw new BackendError("refused", "Cloud storage did not keep every piece. Try again.");
    }
  } catch (err) {
    if (ids.length) await backend.removePieces(session, space, ids, get).catch(() => {});
    throw err;
  }
  return { v: 1, space, kind, tag, bytes: data.length, sha256: hash(data), pieces: ids };
}

/** Reads a stored file back and checks it is exactly what was stored. */
export async function getFile(session: Session, key: Buffer, receipt: CloudReceipt, get?: Fetch): Promise<Buffer> {
  const parts: Buffer[] = [];
  const count = receipt.pieces.length;
  for (let first = 0; first < count; first += BATCH) {
    const want = receipt.pieces.slice(first, first + BATCH);
    const addresses = new Map((await backend.piecesToRead(session, receipt.space, want, get)).map((a) => [a.id, a]));
    for (let j = 0; j < want.length; j++) {
      const a = addresses.get(want[j]);
      if (!a) throw new BackendError("refused", "Part of that file is not in the cloud any more.");
      parts.push(openPiece(key, await backend.readPiece(a, get), receipt.tag, first + j, count));
    }
  }
  const data = Buffer.concat(parts);
  if (data.length !== receipt.bytes || hash(data) !== receipt.sha256) throw new BackendError("refused", "The file that came back is not the one that was stored.");
  return data;
}

export async function removeFile(session: Session, receipt: CloudReceipt, get?: Fetch): Promise<void> {
  for (let first = 0; first < receipt.pieces.length; first += BATCH) await backend.removePieces(session, receipt.space, receipt.pieces.slice(first, first + BATCH), get);
}

export const usage = (session: Session, space: Space, get?: Fetch) => backend.storageUsage(session, space, get);
