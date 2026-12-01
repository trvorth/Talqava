// An organization's keys: creating them, letting members in, rotating when someone leaves, and every way back in.
//
// Each organization has a key ring "org" (and one per restricted area, "area:<id>"), each with numbered versions.
// A member holds every version as an envelope sealed for them. New records use the newest version; old records stay
// readable with the older ones. Nothing here talks to a provider: it calls the CloudBackend interface.
import type { CloudBackend, CloudMember, CloudOrg, Envelope, Holder } from "./backend.ts";
import { ROLE_RULES, envelopeText } from "./backend.ts";
import type { Identity, PublicIdentity } from "./crypto.ts";
import { b64, identityFromRecoveryCode, newIdentity, newSecretKey, recoveryCodeOf, seal, sign, unb64, unseal, verify } from "./crypto.ts";
import { talqavaRecovery } from "./recovery.ts";

/** Keys this device holds, by ring and version. Kept in memory and in the device's keychain, never on the backend. */
export type KeyRing = Map<string, Map<number, Buffer>>;

const aadOf = (org: string, holder: Holder, ring: string, version: number) => `talqava-key-v1|${org}|${holder}|${ring}|${version}`;

export function makeEnvelope(granter: Identity & { userId: string }, org: string, holder: Holder, holderKey: PublicIdentity, ring: string, version: number, key: Uint8Array): Envelope {
  const body = { org, holder, ring, version, sealed: b64(seal(holderKey.boxPub, key, aadOf(org, holder, ring, version))), grantedBy: granter.userId };
  return { ...body, signature: sign(granter, envelopeText(body)) };
}

/**
 * Opens the envelopes for one holder. An envelope counts only if it was signed by someone allowed to grant keys at
 * the time (an owner or admin among `members`), by the holder themselves after a recovery, or by Talqava's
 * recovery key, so a backend cannot slip in a key of its own.
 */
export function openEnvelopes(envelopes: Envelope[], holder: Holder, own: Identity, members: CloudMember[], opts: { ring?: KeyRing; checkSigners?: boolean } = {}): KeyRing {
  const out: KeyRing = opts.ring ?? new Map();
  const signers = new Map<string, string[]>();
  const add = (who: string, key: string) => signers.set(who, [...(signers.get(who) ?? []), key]);
  for (const m of members) {
    if (!ROLE_RULES[m.role].grantKeys) continue;
    for (const id of [m.identity, ...(m.previous ?? [])]) if (id) add(m.userId, id.signPub);
  }
  if (!holder.startsWith("recovery:")) add(holder, own.signPub);
  const talqava = talqavaRecovery();
  if (talqava) add("talqava", talqava.signPub);
  for (const e of envelopes) {
    if (e.holder !== holder) continue;
    if (opts.checkSigners !== false && !(signers.get(e.grantedBy) ?? []).some((k) => verify(k, envelopeText(e), e.signature))) continue;
    let key: Buffer;
    try {
      key = unseal(own, unb64(e.sealed), aadOf(e.org, holder, e.ring, e.version));
    } catch {
      continue;
    }
    if (!out.has(e.ring)) out.set(e.ring, new Map());
    out.get(e.ring)!.set(e.version, key);
  }
  return out;
}

export const newestVersion = (ring: KeyRing, name = "org") => Math.max(0, ...(ring.get(name)?.keys() ?? []));

/** Seals every key in `ring` for one holder. */
function sealAll(granter: Identity & { userId: string }, org: string, holder: Holder, key: PublicIdentity, ring: KeyRing, only?: string): Envelope[] {
  const out: Envelope[] = [];
  for (const [name, versions] of ring) {
    if (only && name !== only) continue;
    for (const [version, k] of versions) out.push(makeEnvelope(granter, org, holder, key, name, version, k));
  }
  return out;
}

export interface Me<S> {
  backend: CloudBackend<S>;
  session: S;
  userId: string;
  identity: Identity;
}
const granter = <S>(me: Me<S>) => ({ ...me.identity, userId: me.userId });

/**
 * Creates an organization with its first key. Returns the owner's recovery code, which is shown once to be printed
 * and is never stored anywhere.
 */
export async function createOrganization<S>(me: Me<S>, name: string, opts: { recovery?: boolean } = {}): Promise<{ org: CloudOrg; recoveryCode: string; ring: KeyRing }> {
  const ownerRecovery = newIdentity();
  const recovery = opts.recovery !== false;
  const org = await me.backend.createOrganization(me.session, name, { ownerRecovery: { boxPub: ownerRecovery.boxPub, signPub: ownerRecovery.signPub }, recovery });
  const key = newSecretKey();
  const ring: KeyRing = new Map([["org", new Map([[1, key]])]]);
  const envelopes = [makeEnvelope(granter(me), org.id, me.userId, me.identity, "org", 1, key), makeEnvelope(granter(me), org.id, "recovery:owner", ownerRecovery, "org", 1, key)];
  const talqava = talqavaRecovery();
  if (recovery && talqava) envelopes.push(makeEnvelope(granter(me), org.id, "recovery:talqava", talqava, "org", 1, key));
  await me.backend.putEnvelopes(me.session, org.id, envelopes);
  const ready = org.keyVersion === 1 ? org : await me.backend.updateOrganization(me.session, org.id, { keyVersion: 1 });
  return { org: ready, recoveryCode: recoveryCodeOf(ownerRecovery), ring };
}

/** The keys this person holds for an organization. */
export async function loadRing<S>(me: Me<S>, org: string): Promise<KeyRing> {
  const [envelopes, members] = await Promise.all([me.backend.getEnvelopes(me.session, org), me.backend.listMembers(me.session, org)]);
  return openEnvelopes(envelopes, me.userId, me.identity, members);
}

/** Members who joined and set up their keys but do not hold the current organization key yet. */
export async function waitingMembers<S>(me: Me<S>, org: string): Promise<CloudMember[]> {
  const [info, members, holders] = await Promise.all([me.backend.getOrganization(me.session, org), me.backend.listMembers(me.session, org), me.backend.listKeyHolders(me.session, org)]);
  const has = new Set(holders.filter((h) => h.ring === "org" && h.version === info.keyVersion).map((h) => h.holder));
  return members.filter((m) => m.joined && m.identity && !has.has(m.userId));
}

/**
 * Lets waiting members in: seals every organization key version for them. Run by an owner's or admin's device
 * whenever it is open. Also seals for Talqava's recovery key when recovery is on and that copy is missing.
 */
export async function admitWaiting<S>(me: Me<S>, org: string, ring?: KeyRing): Promise<string[]> {
  const keys = ring ?? (await loadRing(me, org));
  const [info, waiting, holders] = await Promise.all([me.backend.getOrganization(me.session, org), waitingMembers(me, org), me.backend.listKeyHolders(me.session, org)]);
  if (newestVersion(keys) < info.keyVersion) throw new Error("This device does not hold the newest organization key yet. Open Talqava on another administrator's device first.");
  const envelopes: Envelope[] = [];
  for (const m of waiting) envelopes.push(...sealAll(granter(me), org, m.userId, m.identity!, keys, "org"));
  const talqava = talqavaRecovery();
  if (info.recovery && talqava && !holders.some((h) => h.holder === "recovery:talqava" && h.ring === "org" && h.version === info.keyVersion)) envelopes.push(...sealAll(granter(me), org, "recovery:talqava", talqava, keys, "org"));
  if (envelopes.length) await me.backend.putEnvelopes(me.session, org, envelopes);
  return waiting.map((m) => m.userId);
}

/**
 * Makes a new version of the organization key and seals it for everyone who should hold it: every joined member,
 * the owner's printed key, and Talqava's recovery key while recovery is on. New writes use it from then on. Old
 * versions are sealed for nobody new, except members let in later (admitWaiting gives them the whole ring).
 */
export async function rotate<S>(me: Me<S>, org: string, ring?: KeyRing): Promise<KeyRing> {
  const keys = ring ?? (await loadRing(me, org));
  const [info, members] = await Promise.all([me.backend.getOrganization(me.session, org), me.backend.listMembers(me.session, org)]);
  const version = Math.max(info.keyVersion, newestVersion(keys)) + 1;
  const key = newSecretKey();
  const g = granter(me);
  const envelopes: Envelope[] = [];
  for (const m of members) if (m.joined && m.identity) envelopes.push(makeEnvelope(g, org, m.userId, m.identity, "org", version, key));
  if (info.ownerRecovery) envelopes.push(makeEnvelope(g, org, "recovery:owner", info.ownerRecovery, "org", version, key));
  const talqava = talqavaRecovery();
  if (info.recovery && talqava) envelopes.push(makeEnvelope(g, org, "recovery:talqava", talqava, "org", version, key));
  await me.backend.putEnvelopes(me.session, org, envelopes);
  await me.backend.updateOrganization(me.session, org, { keyVersion: version });
  if (!keys.has("org")) keys.set("org", new Map());
  keys.get("org")!.set(version, key);
  return keys;
}

/** Removes someone: their access ends at once, then the keys they held are replaced. */
export async function removeMember<S>(me: Me<S>, org: string, userId: string): Promise<void> {
  if (userId === me.userId) throw new Error("Hand the organization to someone else before leaving it.");
  const ring = await loadRing(me, org);
  await me.backend.removeMember(me.session, org, userId);
  await rotate(me, org, ring);
}

/**
 * The owner's way back in when every administrator is locked out: the printed recovery code opens the envelopes
 * kept for it, and they are sealed again for the owner's (new) personal key. Then a fresh kit is printed.
 */
export async function recoverWithCode<S>(me: Me<S>, org: string, code: string): Promise<{ ring: KeyRing; recoveryCode: string }> {
  const printed = identityFromRecoveryCode(code);
  const info = await me.backend.getOrganization(me.session, org);
  if (!info.ownerRecovery || info.ownerRecovery.boxPub !== printed.boxPub) throw new Error("This recovery code is not the one printed for this organization.");
  const envelopes = await me.backend.getEnvelopes(me.session, org);
  const members = await me.backend.listMembers(me.session, org);
  const ring = openEnvelopes(envelopes, "recovery:owner", printed, members);
  if (!ring.size) throw new Error("No keys are kept for this recovery code.");
  const g = granter(me);
  const fresh = newIdentity();
  const out = [...sealAll(g, org, me.userId, me.identity, ring), ...sealAll(g, org, "recovery:owner", fresh, ring)];
  await me.backend.deleteEnvelopes(me.session, org, "recovery:owner");
  await me.backend.putEnvelopes(me.session, org, out);
  await me.backend.updateOrganization(me.session, org, { ownerRecovery: { boxPub: fresh.boxPub, signPub: fresh.signPub } });
  return { ring: await rotate(me, org, ring), recoveryCode: recoveryCodeOf(fresh) };
}

/**
 * Hands the organization to another member. The old printed code is retired at once; the new owner's device must
 * call renewRecoveryKit straight away and have them print it, because until then there is no printed way back in.
 */
export async function handOver<S>(me: Me<S>, org: string, toUserId: string): Promise<void> {
  if (toUserId === me.userId) throw new Error("You already own this organization.");
  const members = await me.backend.listMembers(me.session, org);
  const to = members.find((m) => m.userId === toUserId);
  if (!to?.joined || !to.identity) throw new Error("Hand the organization to someone who has joined and set up their Talqava keys.");
  await me.backend.handOver(me.session, org, toUserId);
}

/**
 * Makes a new printed recovery key (owner only): seals every organization key version for it, then deletes what was
 * sealed for the old one, so the old printed code opens nothing. Returns the new code, to print once.
 */
export async function renewRecoveryKit<S>(me: Me<S>, org: string): Promise<string> {
  const ring = await loadRing(me, org);
  if (!ring.size) throw new Error("This device does not hold the organization's keys yet.");
  const fresh = newIdentity();
  await me.backend.deleteEnvelopes(me.session, org, "recovery:owner");
  await me.backend.putEnvelopes(me.session, org, sealAll(granter(me), org, "recovery:owner", fresh, ring, "org"));
  await me.backend.updateOrganization(me.session, org, { ownerRecovery: { boxPub: fresh.boxPub, signPub: fresh.signPub } });
  return recoveryCodeOf(fresh);
}

/**
 * Turns Talqava recovery on or off (owner only). Off deletes Talqava's copies and rotates, so the copy Talqava once
 * held opens nothing written afterwards.
 */
export async function setRecovery<S>(me: Me<S>, org: string, on: boolean): Promise<void> {
  const ring = await loadRing(me, org);
  await me.backend.updateOrganization(me.session, org, { recovery: on });
  if (on) {
    const talqava = talqavaRecovery();
    if (talqava) await me.backend.putEnvelopes(me.session, org, sealAll(granter(me), org, "recovery:talqava", talqava, ring, "org"));
    return;
  }
  await me.backend.deleteEnvelopes(me.session, org, "recovery:talqava");
  await rotate(me, org, ring);
}

/**
 * Talqava's side of a recovery, run on the offline laptop after the checks and the waiting period: two shares
 * rebuild Talqava's recovery key, which opens the organization's escrowed envelopes and seals them for the verified
 * new owner. It never decrypts a record. Returns the new envelopes to upload.
 */
export function escrowRelease(talqava: Identity, org: string, envelopes: Envelope[], newOwner: { userId: string; identity: PublicIdentity }): Envelope[] {
  // Talqava opens what was sealed for its key; who sealed it is checked by the people doing the recovery.
  const ring = openEnvelopes(envelopes, "recovery:talqava", talqava, [], { checkSigners: false });
  const signer = { ...talqava, userId: "talqava" };
  const out: Envelope[] = [];
  for (const [name, versions] of ring) for (const [version, key] of versions) out.push(makeEnvelope(signer, org, newOwner.userId, newOwner.identity, name, version, key));
  return out;
}
