// An in-memory backend for organizations and sync, for tests only. The session is simply the user id. It enforces the
// same rules the real backend must: roles, seats, who may read which envelopes, and one sequence per organization.
import crypto from "node:crypto";
import type { CloudBackend, CloudMember, CloudOrg, CloudRole, Entry, Envelope, Lease, RecoveryRequest } from "../../src/local/cloud/backend.ts";
import { ROLE_RULES, mayPush } from "../../src/local/cloud/backend.ts";
import type { LockedIdentity, PublicIdentity } from "../../src/local/cloud/crypto.ts";

interface User {
  id: string;
  email: string;
  name: string;
  locked: LockedIdentity | null;
  previous: PublicIdentity[];
}
interface OrgRow extends CloudOrg {
  members: { userId: string; role: CloudRole; joined: boolean; email: string; token?: string }[];
  envelopes: Envelope[];
  entries: Entry[];
  files: Map<string, Uint8Array>;
  lease: Lease | null;
  listeners: Set<() => void>;
  requests: RecoveryRequest[];
}

export class MemoryCloud {
  users = new Map<string, User>();
  orgs = new Map<string, OrgRow>();
  now = () => Date.now();

  addUser(email: string, name = email.split("@")[0]): string {
    const id = `u_${email}`;
    this.users.set(id, { id, email, name, locked: null, previous: [] });
    return id;
  }
  /** What a Stripe payment would do: sets the plan and its seats. */
  pay(org: string, seats: number, plan: CloudOrg["plan"] = "team") {
    Object.assign(this.org(org), { plan, seats });
  }
  /** The invite token sent by email, as the invited person would receive it. */
  inviteToken(org: string, email: string) {
    return this.orgs.get(org)!.members.find((m) => m.email === email)?.token ?? "";
  }

  private org(id: string) {
    const o = this.orgs.get(id);
    if (!o) throw new Error("No such organization.");
    return o;
  }
  private roleOf(o: OrgRow, user: string): CloudRole {
    const m = o.members.find((x) => x.userId === user && x.joined);
    if (!m) throw new Error("refused: not a member");
    return m.role;
  }
  private member(o: OrgRow, m: OrgRow["members"][number]): CloudMember {
    const u = this.users.get(m.userId);
    return { userId: m.userId, email: m.email, name: u?.name ?? m.email, role: m.role, joined: m.joined, identity: u?.locked?.pub ?? null, previous: u?.previous ?? [] };
  }
  private view(o: OrgRow): CloudOrg {
    return { id: o.id, name: o.name, keyVersion: o.keyVersion, recovery: o.recovery, ownerRecovery: o.ownerRecovery, plan: o.plan, seats: o.seats };
  }

  backend(): CloudBackend<string> {
    const w = this;
    return {
      async publishIdentity(me, locked) {
        const u = w.users.get(me)!;
        if (u.locked && u.locked.pub.signPub !== locked.pub.signPub) {
          u.previous.push(u.locked.pub);
          for (const o of w.orgs.values()) o.envelopes = o.envelopes.filter((e) => e.holder !== me);
        }
        u.locked = locked;
      },
      async getIdentity(me) {
        return w.users.get(me)?.locked ?? null;
      },
      async createOrganization(me, name, setup) {
        const id = `org_${crypto.randomBytes(4).toString("hex")}`;
        const u = w.users.get(me)!;
        w.orgs.set(id, { id, name, keyVersion: 0, recovery: setup.recovery, ownerRecovery: setup.ownerRecovery, plan: "none", seats: 1, members: [{ userId: me, role: "owner", joined: true, email: u.email }], envelopes: [], entries: [], files: new Map(), lease: null, listeners: new Set(), requests: [] });
        return w.view(w.org(id));
      },
      async listOrganizations(me) {
        return [...w.orgs.values()].filter((o) => o.members.some((m) => m.userId === me && m.joined)).map((o) => ({ ...w.view(o), role: w.roleOf(o, me) }));
      },
      async getOrganization(me, org) {
        const o = w.org(org);
        w.roleOf(o, me);
        return w.view(o);
      },
      async updateOrganization(me, org, patch) {
        const o = w.org(org);
        const role = w.roleOf(o, me);
        if ((patch.recovery !== undefined || patch.name !== undefined) && role !== "owner") throw new Error("refused: owner only");
        if ((patch.keyVersion !== undefined || patch.ownerRecovery !== undefined) && !ROLE_RULES[role].grantKeys) throw new Error("refused: admins only");
        if (patch.ownerRecovery !== undefined && role !== "owner") throw new Error("refused: owner only");
        if (patch.keyVersion !== undefined && patch.keyVersion < o.keyVersion) throw new Error("refused: the key version never goes backwards");
        Object.assign(o, patch);
        return w.view(o);
      },
      async invite(me, org, email, role) {
        const o = w.org(org);
        if (!ROLE_RULES[w.roleOf(o, me)].invite) throw new Error("refused: only owners and administrators invite");
        if (o.members.filter((m) => m.joined).length >= o.seats) throw new Error("refused: every paid seat is taken");
        const existing = w.users.get(`u_${email}`);
        const userId = existing?.id ?? w.addUser(email);
        const row = { userId, role, joined: false, email, token: crypto.randomBytes(8).toString("hex") };
        o.members.push(row);
        return w.member(o, row);
      },
      async acceptInvite(me, token) {
        for (const o of w.orgs.values()) {
          const m = o.members.find((x) => x.token === token && x.userId === me);
          if (m) {
            if (o.members.filter((x) => x.joined).length >= o.seats) throw new Error("refused: every paid seat is taken");
            m.joined = true;
            delete m.token;
            return w.view(o);
          }
        }
        throw new Error("refused: no such invite");
      },
      async listMembers(me, org) {
        const o = w.org(org);
        w.roleOf(o, me);
        return o.members.map((m) => w.member(o, m));
      },
      async setRole(me, org, userId, role) {
        const o = w.org(org);
        if (!ROLE_RULES[w.roleOf(o, me)].changeRoles) throw new Error("refused");
        const m = o.members.find((x) => x.userId === userId)!;
        if ((role as CloudRole) === "owner" || m.role === "owner") throw new Error("refused: nobody can set or change the owner role");
        m.role = role;
      },
      async handOver(me, org, toUserId) {
        const o = w.org(org);
        if (w.roleOf(o, me) !== "owner") throw new Error("refused: owner only");
        const to = o.members.find((m) => m.userId === toUserId && m.joined);
        if (!to || !w.users.get(toUserId)?.locked) throw new Error("refused: hand it to a member who joined and set up their keys");
        o.members.find((m) => m.userId === me)!.role = "admin";
        to.role = "owner";
        o.ownerRecovery = null;
        o.envelopes = o.envelopes.filter((e) => e.holder !== "recovery:owner");
      },
      async removeMember(me, org, userId) {
        const o = w.org(org);
        if (!ROLE_RULES[w.roleOf(o, me)].remove) throw new Error("refused");
        if (o.members.find((m) => m.userId === userId)?.role === "owner") throw new Error("refused: the owner cannot be removed");
        o.members = o.members.filter((m) => m.userId !== userId);
        o.envelopes = o.envelopes.filter((e) => e.holder !== userId);
      },
      async putEnvelopes(me, org, envelopes) {
        const o = w.org(org);
        const role = w.roleOf(o, me);
        for (const e of envelopes) {
          if (!ROLE_RULES[role].grantKeys && e.holder !== me) throw new Error("refused: only administrators grant keys");
          if (!e.holder.startsWith("recovery:") && !o.members.some((m) => m.userId === e.holder && m.joined)) throw new Error("refused: envelopes are only for members who joined");
          // Talqava's release after a verified recovery is signed by Talqava and uploaded by the new owner.
          if (e.grantedBy !== me && !(e.grantedBy === "talqava" && e.holder === me)) throw new Error("refused: an envelope must be granted by whoever uploads it");
        }
        for (const e of envelopes) {
          o.envelopes = o.envelopes.filter((x) => !(x.holder === e.holder && x.ring === e.ring && x.version === e.version));
          o.envelopes.push(e);
        }
      },
      async getEnvelopes(me, org) {
        const o = w.org(org);
        const role = w.roleOf(o, me);
        return o.envelopes.filter((e) => e.holder === me || (role === "owner" && e.holder === "recovery:owner"));
      },
      async listKeyHolders(me, org) {
        const o = w.org(org);
        w.roleOf(o, me);
        return o.envelopes.map((e) => ({ holder: e.holder, ring: e.ring, version: e.version }));
      },
      async deleteEnvelopes(me, org, holder) {
        const o = w.org(org);
        if (w.roleOf(o, me) !== "owner") throw new Error("refused: owner only");
        o.envelopes = o.envelopes.filter((e) => e.holder !== holder);
      },
      async push(me, org, entries) {
        const o = w.org(org);
        const role = w.roleOf(o, me);
        for (const e of entries) {
          if (!mayPush(role, e.kind) || e.author !== me) throw new Error(`refused: a ${role} may not write ${e.kind}`);
          if (e.scope.startsWith("personal:") && e.scope !== `personal:${me}`) throw new Error("refused: someone else's personal records");
        }
        if (entries.length > 50) throw new Error("refused: at most 50 entries at a time");
        const seq = entries.map((e) => {
          const n = o.entries.length + 1;
          o.entries.push({ ...e, seq: n });
          return n;
        });
        for (const l of o.listeners) l();
        return { seq };
      },
      async pull(me, org, afterSeq, limit) {
        const o = w.org(org);
        w.roleOf(o, me);
        return o.entries.filter((e) => (e.seq ?? 0) > afterSeq).slice(0, limit).map((e) => ({ ...e }));
      },
      onChange(me, org, callback) {
        const o = w.org(org);
        w.roleOf(o, me);
        o.listeners.add(callback);
        return () => o.listeners.delete(callback);
      },
      async putFile(me, org, bytes) {
        const o = w.org(org);
        if (w.roleOf(o, me) === "auditor") throw new Error("refused: auditors change nothing");
        const id = crypto.randomBytes(6).toString("hex");
        o.files.set(id, Buffer.from(bytes));
        return id;
      },
      async getFile(me, org, id) {
        const o = w.org(org);
        w.roleOf(o, me);
        return o.files.get(id)!;
      },
      async holdLease(me, org, device, seconds) {
        const o = w.org(org);
        if (w.roleOf(o, me) === "auditor") throw new Error("refused: auditors change nothing");
        const now = w.now();
        if (!o.lease || o.lease.holder === device || Date.parse(o.lease.until) < now) o.lease = { holder: device, until: new Date(now + seconds * 1000).toISOString() };
        return o.lease;
      },
      async requestRecovery(me, org) {
        const o = w.org(org);
        if (!o.members.some((m) => m.userId === me && m.role === "owner")) throw new Error("refused: only the owner's account asks for a recovery");
        const r: RecoveryRequest = { id: crypto.randomBytes(4).toString("hex"), org, requestedBy: me, requestedAt: new Date(w.now()).toISOString(), earliest: new Date(w.now() + 7 * 86_400_000).toISOString(), state: "waiting" };
        o.requests.push(r);
        return r;
      },
      async stopRecovery(me, org, request) {
        const o = w.org(org);
        w.roleOf(o, me);
        o.requests.find((r) => r.id === request)!.state = "stopped";
      },
    };
  }
}
