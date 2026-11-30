// The backend adapter: the one door between Talqava and the service that runs accounts, off-site backups, support
// messages and the terms record.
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
export class BackendError extends Error {
  kind: "unreachable" | "signed-out" | "refused";
  constructor(kind: BackendError["kind"], message: string) {
    super(message);
    this.kind = kind;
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
