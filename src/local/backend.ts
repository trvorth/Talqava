// The backend adapter: the one door between Talqava and the services that run accounts, cloud storage, off-site
// backups, support messages and the terms record.
//
// The rule (the owner's, 29 November 2026): the rest of the app calls the plain functions below and does not know who
// provides them. Only the adapter file, backend-appwrite.ts, knows. Moving to another provider means writing another
// file that answers the same functions, and changing the last line of this one. test/backend.test.ts keeps the rule.
import { appwrite } from "./backend-appwrite.ts";

export type Fetch = typeof fetch;

/** What proves who is signed in on this computer. Kept in the settings; never shown to the page. */
export interface Session {
  token: string;
  userId?: string;
  sessionId?: string;
}
export interface SignInStarted {
  userId: string;
  /** Words the email shows too, so the owner can tell it is the right one. */
  phrase: string;
  /** When the code stops working, in milliseconds. */
  until: number;
}
export interface Account {
  userId: string;
  email: string;
  name: string;
  since: string;
}
export interface Device {
  device: string;
  since: string;
  lastUsed: string;
  this: boolean;
}
export interface RemoteBackup {
  id: string;
  name: string;
  bytes: number;
  /** Comparable with checksum() of the same bytes. */
  checksum: string;
  receivedAt: string;
}
/** What an account may keep off-site: total bytes, and how many backups. */
export interface Plan {
  name: string;
  cap: number;
  keep: number;
}
export interface TermsAcceptance {
  installId: string;
  termsEffective: string;
  agreedAt: string;
  appVersion: string;
}

/** A refusal, already said as a plain sentence. */
/** Whose cloud space: the signed-in person's own ("me"), or an organization they belong to, by its id. */
export type Space = "me" | string;

/** What kind of data an object holds, for the owner's usage report only; the service never sees content. */
export type StoredKind = "files" | "contacts" | "backup" | "sync";

/** Room in a cloud space, in bytes. */
export interface SpaceUsage {
  cap: number;
  used: number;
  /** Uploads that have been given room but have not arrived yet. */
  pending: number;
}

/** A single-use address for one stored piece: send it with exactly these headers. */
export interface PieceAddress {
  id: string;
  url: string;
  headers: Record<string, string>;
  bytes?: number;
}

export class BackendError extends Error {
  kind: "unreachable" | "signed-out" | "refused";
  /** The service's own status number, when it answered. */
  status?: number;
  constructor(kind: BackendError["kind"], message: string, status?: number) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

export interface Backend {
  /** The service's address, and the one used when no other is set. */
  url(): string;
  homeUrl: string;
  /** Turned off with TALQAVA_ACCOUNT_URL=off. */
  off(): boolean;
  /** The service's name as people see it. */
  label(): string;

  startSignIn(email: string, get?: Fetch): Promise<SignInStarted>;
  signIn(userId: string, code: string, get?: Fetch): Promise<Session>;
  signOut(session: Session, get?: Fetch): Promise<void>;
  nameDevice(session: Session, name: string, get?: Fetch): Promise<void>;
  getAccount(session: Session, get?: Fetch): Promise<Account>;
  getDevices(session: Session, get?: Fetch): Promise<Device[]>;
  /** The account's plan. The service enforces it; this is for showing it and for saying no early. */
  getPlan(session: Session, get?: Fetch): Promise<Plan>;
  renameAccount(session: Session, name: string, get?: Fetch): Promise<void>;
  /** Deletes the signed-in account and everything kept for it, at once. There is no way back. */
  deleteAccount(session: Session, get?: Fetch): Promise<void>;

  checksum(raw: Buffer): string;
  listBackups(session: Session, get?: Fetch): Promise<RemoteBackup[]>;
  uploadBackup(session: Session, name: string, raw: Buffer, get?: Fetch): Promise<void>;
  downloadBackup(session: Session, id: string, get?: Fetch): Promise<Buffer>;
  removeBackup(session: Session, id: string, get?: Fetch): Promise<void>;

  /**
   * Cloud storage: bytes already encrypted on this computer, kept as pieces of at most 64 MB in a space. The service
   * checks who is asking and the plan's room, then gives single-use addresses; the bytes go straight to the store and
   * never through the service. src/local/cloud-store.ts builds files on top of this.
   */
  storageUsage(session: Session, space: Space, get?: Fetch): Promise<SpaceUsage>;
  /** Room for up to 100 pieces at once, all or none. */
  reservePieces(session: Session, space: Space, sizes: number[], kind: StoredKind, get?: Fetch): Promise<PieceAddress[]>;
  sendPiece(address: PieceAddress, data: Buffer, get?: Fetch): Promise<void>;
  /** Says which pieces arrived; only those count as stored. */
  confirmPieces(session: Session, space: Space, ids: string[], get?: Fetch): Promise<string[]>;
  piecesToRead(session: Session, space: Space, ids: string[], get?: Fetch): Promise<PieceAddress[]>;
  readPiece(address: PieceAddress, get?: Fetch): Promise<Buffer>;
  removePieces(session: Session, space: Space, ids: string[], get?: Fetch): Promise<string[]>;

  sendSupportMessage(session: Session, message: { subject: string; message: string; appVersion: string }, get?: Fetch): Promise<void>;
  /** Sends the record to the service at an address, with the session when there is one. Says whether it was kept. */
  recordTermsAcceptance(record: TermsAcceptance, at: string, session?: Session, get?: Fetch): Promise<boolean>;

  /**
   * The app catalog: the signed list of apps that can be added to Office, and each app's signed package, by the file
   * name the catalog gives. Anyone may read them, with no account. What comes back is checked by its signature
   * (src/local/apps.ts), so the service is trusted only to hand the files over.
   */
  getAppCatalog(get?: Fetch): Promise<Buffer>;
  getAppPackage(file: string, get?: Fetch): Promise<Buffer>;
}

/** The provider in use. */
export const backend: Backend = appwrite;
