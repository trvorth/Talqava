// What organizations and sync need from the backend: an interface only.
//
// The one backend adapter (src/local/backend.ts) implements it, so nothing here names a provider. Everything that
// crosses this line is either public (keys, roles, who belongs) or opaque bytes encrypted on the device: the backend
// never receives a secret key or a readable record. Methods take the signed-in session first and an optional fetch
// last, like the rest of the adapter.
import type { LockedIdentity, PublicIdentity } from "./crypto.ts";

type Fetch = typeof fetch;

/** The five roles, the same as the app's people (src/local/people.ts). */
export const CLOUD_ROLES = ["owner", "admin", "manager", "member", "auditor"] as const;
export type CloudRole = (typeof CLOUD_ROLES)[number];

/**
 * What each role may do on the backend. The backend enforces these with its own permissions; the app keeps its
 * finer checks on top.
 */
export const ROLE_RULES: Record<CloudRole, { invite: boolean; changeRoles: boolean; remove: boolean; grantKeys: boolean; billing: boolean; push: "all" | "work" | "none"; readLog: boolean }> = {
  owner: { invite: true, changeRoles: true, remove: true, grantKeys: true, billing: true, push: "all", readLog: true },
  admin: { invite: true, changeRoles: true, remove: true, grantKeys: true, billing: false, push: "all", readLog: true },
  manager: { invite: false, changeRoles: false, remove: false, grantKeys: false, billing: false, push: "all", readLog: false },
  member: { invite: false, changeRoles: false, remove: false, grantKeys: false, billing: false, push: "work", readLog: false },
  auditor: { invite: false, changeRoles: false, remove: false, grantKeys: false, billing: false, push: "none", readLog: true },
};

/** Record kinds a member may write ("work"); managers and up may write every kind. Auditors write nothing. */
export const MEMBER_KINDS = new Set(["page", "file", "task", "approval", "memory", "chat", "log"]);

/** Whether a role may push a record of this kind. The activity log takes entries from everyone who may write. */
export function mayPush(role: CloudRole, kind: string): boolean {
  const rule = ROLE_RULES[role].push;
  return rule === "all" || (rule === "work" && MEMBER_KINDS.has(kind));
}

export interface CloudOrg {
  id: string;
  name: string;
  /** The current version of the organization key. New records are encrypted with it. */
  keyVersion: number;
  /** Whether Talqava keeps a sealed recovery copy of the organization key (on unless the owner turned it off). */
  recovery: boolean;
  /** The public half of the owner's printed recovery key. */
  ownerRecovery: PublicIdentity | null;
  plan: "none" | "team" | "business";
  seats: number;
}

export interface CloudMember {
  userId: string;
  email: string;
  name: string;
  role: CloudRole;
  /** False while an invite is waiting to be accepted. */
  joined: boolean;
  /** The person's public keys, once they have set up encryption. */
  identity: PublicIdentity | null;
  /** Public keys the person used before resetting their passphrase, so what they signed then still checks out. */
  previous?: PublicIdentity[];
}

/** Who an envelope is for: a member (their user id), the owner's printed key, or Talqava's recovery key. */
export type Holder = string | "recovery:owner" | "recovery:talqava";

/** A secret key sealed for one holder, signed by the person who granted it. */
export interface Envelope {
  org: string;
  holder: Holder;
  /** Which key: "org" or "area:<id>", and its version. */
  ring: string;
  version: number;
  /** The sealed key (see crypto.seal). */
  sealed: string;
  grantedBy: string;
  /** Ed25519 signature by the granter over envelopeText(). */
  signature: string;
}
export const envelopeText = (e: Omit<Envelope, "signature">) => `talqava-envelope-v1|${e.org}|${e.holder}|${e.ring}|${e.version}|${e.sealed}|${e.grantedBy}`;

/** One encrypted change. Everything a person would recognise is inside `body`. */
export interface Entry {
  org: string;
  /** Given by the backend when it stores the entry: one counter per organization, strictly increasing. */
  seq?: number;
  /** "org", "area:<id>" or "personal:<userId>". */
  scope: string;
  kind: string;
  id: string;
  /** The hybrid logical clock time of the change. */
  clock: string;
  ring: string;
  version: number;
  author: string;
  device: string;
  /** Encrypted JSON of the changed fields, or of nothing for a delete. */
  body: string;
  deleted?: boolean;
}

export interface Lease {
  holder: string;
  until: string;
}

export interface RecoveryRequest {
  id: string;
  org: string;
  requestedBy: string;
  requestedAt: string;
  /** When the waiting period ends and Talqava may act, if nobody stopped it. */
  earliest: string;
  state: "waiting" | "stopped" | "approved" | "done";
}

/** Organizations, keys and sync on the backend. `S` is the adapter's session type. */
export interface CloudBackend<S> {
  // The person's own keys
  /**
   * Stores the person's locked keys. When the public keys change (a reset passphrase), the backend keeps the old public
   * keys in `previous` and deletes the person's envelopes in every organization: they were sealed for a key that is
   * gone, and deleting them puts the person back in line to be let in.
   */
  publishIdentity(session: S, locked: LockedIdentity, get?: Fetch): Promise<void>;
  getIdentity(session: S, get?: Fetch): Promise<LockedIdentity | null>;

  // Organizations and people
  createOrganization(session: S, name: string, setup: { ownerRecovery: PublicIdentity; recovery: boolean }, get?: Fetch): Promise<CloudOrg>;
  listOrganizations(session: S, get?: Fetch): Promise<(CloudOrg & { role: CloudRole })[]>;
  getOrganization(session: S, org: string, get?: Fetch): Promise<CloudOrg>;
  /** Only the owner. Changes the key version (after a rotation) or the recovery setting. */
  updateOrganization(session: S, org: string, patch: Partial<Pick<CloudOrg, "keyVersion" | "recovery" | "ownerRecovery" | "name">>, get?: Fetch): Promise<CloudOrg>;
  /** Owner and admins. Refused past the paid seats. */
  invite(session: S, org: string, email: string, role: Exclude<CloudRole, "owner">, get?: Fetch): Promise<CloudMember>;
  acceptInvite(session: S, token: string, get?: Fetch): Promise<CloudOrg>;
  listMembers(session: S, org: string, get?: Fetch): Promise<CloudMember[]>;
  /** Owner and admins. Nobody sets or changes the owner role this way: see handOver. */
  setRole(session: S, org: string, userId: string, role: Exclude<CloudRole, "owner">, get?: Fetch): Promise<void>;
  /**
   * Owner only, to another joined member, in one step: they become the owner and the caller an administrator.
   * Billing moves with it. The old printed recovery key is retired (ownerRecovery becomes null and its envelopes are
   * deleted), so the new owner's app makes and prints a new one at once (keys.renewRecoveryKit).
   */
  handOver(session: S, org: string, userId: string, get?: Fetch): Promise<void>;
  /** Ends their access at once. The caller then rotates the keys they held. */
  removeMember(session: S, org: string, userId: string, get?: Fetch): Promise<void>;

  // Keys
  /** Owner and admins (and a member for their own envelopes after recovery by code). */
  putEnvelopes(session: S, org: string, envelopes: Envelope[], get?: Fetch): Promise<void>;
  /** Only the envelopes for this person, plus "recovery:owner" ones for the owner. */
  getEnvelopes(session: S, org: string, get?: Fetch): Promise<Envelope[]>;
  /** Who holds which key versions, without the sealed keys: so an admin can see who is waiting. */
  listKeyHolders(session: S, org: string, get?: Fetch): Promise<{ holder: Holder; ring: string; version: number }[]>;
  /** Owner only. Used when Talqava recovery is turned off. */
  deleteEnvelopes(session: S, org: string, holder: Holder, get?: Fetch): Promise<void>;

  // Sync
  /** Checks the author's role may write each kind, stores the entries and gives each the next sequence number. */
  push(session: S, org: string, entries: Entry[], get?: Fetch): Promise<{ seq: number[] }>;
  pull(session: S, org: string, afterSeq: number, limit: number, get?: Fetch): Promise<Entry[]>;
  /** Calls back whenever something new is there to pull. Returns a function that stops it. */
  onChange(session: S, org: string, callback: () => void): () => void;
  putFile(session: S, org: string, encrypted: Uint8Array, get?: Fetch): Promise<string>;
  getFile(session: S, org: string, fileId: string, get?: Fetch): Promise<Uint8Array>;

  // Scheduling: one device runs the organization's routines
  holdLease(session: S, org: string, device: string, seconds: number, get?: Fetch): Promise<Lease>;

  // Talqava recovery
  requestRecovery(session: S, org: string, get?: Fetch): Promise<RecoveryRequest>;
  stopRecovery(session: S, org: string, request: string, get?: Fetch): Promise<void>;
}
