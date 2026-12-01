// Talqava's recovery key: the last way back in for an organization that lost every key.
//
// Only the public half lives here. The private half is split into three shares, any two of which rebuild it, kept
// offline by different people (see scripts/recovery-key.ts and docs/organizations-and-sync.md). While this is null no
// organization gets an escrowed copy; organizations with recovery on get one from an administrator's device as soon
// as a release of the app carries the key.
import type { PublicIdentity } from "./crypto.ts";

const BUILT_IN: PublicIdentity | null = null;
let current: PublicIdentity | null = BUILT_IN;
export const talqavaRecovery = () => current;
/** For tests, and for a company running its own Talqava service with its own recovery key. */
export function useRecoveryKey(key: PublicIdentity | null) {
  current = key;
}

/** How long every member is told about a recovery request before Talqava may act on it. */
export const RECOVERY_WAIT_DAYS = 7;

/** What the owner is told when turning recovery off, and what the settings say while it is on. */
export const RECOVERY_WORDS = {
  on: "Talqava keeps a sealed recovery copy of this organization's key, offline. It can be used only if you lose your printed recovery code and every administrator is locked out, after identity checks, a 7-day notice to everyone in the organization and approval by two people at Talqava.",
  off: "Nobody can recover this organization if you lose your printed recovery code and every administrator is locked out. Not even Talqava.",
};
