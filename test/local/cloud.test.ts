// Organizations, shared encryption and sync, against an in-memory backend that enforces the same rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryCloud } from "./cloud-memory.ts";
import * as C from "../../src/local/cloud/crypto.ts";
import * as K from "../../src/local/cloud/keys.ts";
import { SyncEngine, memoryStore, tick } from "../../src/local/cloud/sync.ts";
import { useRecoveryKey } from "../../src/local/cloud/recovery.ts";
import type { Me } from "../../src/local/cloud/keys.ts";

function person(world: MemoryCloud, email: string, passphrase = "correct horse battery staple"): Me<string> & { passphrase: string } {
  const userId = world.users.has(`u_${email}`) ? `u_${email}` : world.addUser(email);
  return { backend: world.backend(), session: userId, userId, identity: C.newIdentity(), passphrase };
}
async function setUp(me: Me<string> & { passphrase: string }) {
  await me.backend.publishIdentity(me.session, C.lockIdentity(me.identity, me.passphrase));
}
const engine = (me: Me<string>, org: string, device: string, ring: () => K.KeyRing, now?: () => number) =>
  new SyncEngine({ backend: me.backend, session: me.session, org, userId: me.userId, device, ring, store: memoryStore(), textFields: { page: ["body"] }, now });

test("crypto: sealing, signing, locking with a passphrase and printed codes all round-trip, and refuse the wrong key", () => {
  const a = C.newIdentity();
  const b = C.newIdentity();
  const key = C.newSecretKey();
  const sealed = C.seal(a.boxPub, key, "aad");
  assert.deepEqual(C.unseal(a, sealed, "aad"), key);
  assert.throws(() => C.unseal(b, sealed, "aad"));
  assert.throws(() => C.unseal(a, sealed, "other place"));
  const sig = C.sign(a, "hello");
  assert.ok(C.verify(a.signPub, "hello", sig));
  assert.equal(C.verify(b.signPub, "hello", sig), false);
  const locked = C.lockIdentity(a, "a long enough passphrase");
  assert.equal(JSON.stringify(locked).includes(a.boxPriv), false, "the private key is never stored in plain form");
  assert.deepEqual(C.unlockIdentity(locked, "a long enough passphrase"), a);
  assert.throws(() => C.unlockIdentity(locked, "the wrong passphrase"), /does not unlock/);
  assert.throws(() => C.lockIdentity(a, "short"), /at least 12/);
  const code = C.recoveryCodeOf(a);
  assert.match(code, /^[0-9A-Z]{4}(-[0-9A-Z]{1,4})+$/);
  assert.deepEqual(C.identityFromRecoveryCode(code.toLowerCase()), a);
  const typo = code.slice(0, 5) + (code[5] === "A" ? "B" : "A") + code.slice(6);
  assert.throws(() => C.identityFromRecoveryCode(typo), /mistake/);
  assert.match(C.verificationCode(a), /^\d{4} \d{4} \d{4}$/);
});

test("crypto: any two of three shares rebuild a key; one share alone does not", () => {
  const id = C.newIdentity();
  const shares = C.splitIdentity(id);
  assert.equal(shares.length, 3);
  for (const pair of [[0, 1], [0, 2], [1, 2], [2, 0]]) assert.deepEqual(C.identityFromShares(pair.map((i) => shares[i])), id);
  assert.throws(() => C.identityFromShares([shares[1]]), /2 different shares/);
  assert.throws(() => C.identityFromShares([shares[1], shares[1]]), /2 different shares/);
});

test("an organization: the owner invites, an administrator lets the member in, and they read each other's work; the backend sees no plaintext", async () => {
  const world = new MemoryCloud();
  const owner = person(world, "ricky@example.com");
  await setUp(owner);
  const made = await K.createOrganization(owner, "GR Investments");
  world.pay(made.org.id, 5);
  assert.match(made.recoveryCode, /-/);
  const org = made.org.id;
  assert.equal(made.org.keyVersion, 1);

  const sam = person(world, "sam@example.com");
  await owner.backend.invite(owner.session, org, "sam@example.com", "member");
  await sam.backend.acceptInvite(sam.session, world.inviteToken(org, "sam@example.com"));
  await setUp(sam);
  assert.equal((await K.loadRing(sam, org)).size, 0, "a new member holds no key until an administrator lets them in");
  assert.deepEqual((await K.waitingMembers(owner, org)).map((m) => m.userId), [sam.userId]);
  assert.deepEqual(await K.admitWaiting(owner, org), [sam.userId]);
  assert.deepEqual(await K.waitingMembers(owner, org), []);

  let ownerRing = await K.loadRing(owner, org);
  let samRing = await K.loadRing(sam, org);
  const mac = engine(owner, org, "ricky-mac", () => ownerRing);
  const laptop = engine(sam, org, "sam-laptop", () => samRing);
  mac.change("agent", "researcher", { title: "Head of Research", department: "Research" });
  mac.change("page", "plan", { body: "Q1 plan: open the second store." });
  await mac.sync();
  await laptop.sync();
  assert.equal(laptop.get("agent", "researcher")?.title, "Head of Research");
  assert.equal(laptop.get("page", "plan")?.body, "Q1 plan: open the second store.");
  const raw = JSON.stringify(world.orgs.get(org)!.entries);
  assert.equal(raw.includes("second store") || raw.includes("Head of Research"), false, "the backend holds only ciphertext");

  // A member may not change the chart's agents, but may write pages; an auditor writes nothing.
  laptop.change("agent", "researcher", { title: "Boss" });
  await assert.rejects(laptop.push(), /may not write agent/);
});

test("sync: different fields merge, overlapping page edits keep the loser as a conflict, and deletes reach everyone", async () => {
  const world = new MemoryCloud();
  const owner = person(world, "ricky@example.com");
  await setUp(owner);
  const { org } = { org: (await K.createOrganization(owner, "Shop")).org.id };
  world.pay(org, 5);
  const ally = person(world, "ally@example.com");
  await owner.backend.invite(owner.session, org, "ally@example.com", "manager");
  await ally.backend.acceptInvite(ally.session, world.inviteToken(org, "ally@example.com"));
  await setUp(ally);
  await K.admitWaiting(owner, org);
  const r1 = await K.loadRing(owner, org);
  const r2 = await K.loadRing(ally, org);
  let t = 1_000_000;
  const a = engine(owner, org, "a", () => r1, () => t);
  const b = engine(ally, org, "b", () => r2, () => t);

  a.change("task", "t1", { title: "Order stock", status: "open" });
  await a.sync();
  await b.sync();
  // Offline at the same time: a changes the status, b the title. Both survive.
  t += 10;
  a.change("task", "t1", { status: "done" });
  b.change("task", "t1", { title: "Order winter stock" });
  await a.sync();
  await b.sync();
  await a.sync();
  assert.deepEqual(a.get("task", "t1"), { title: "Order winter stock", status: "done" });
  assert.deepEqual(b.get("task", "t1"), a.get("task", "t1"));

  // Both edit the same page body without seeing each other's change: the later wins, the other is a conflict.
  a.change("page", "p", { body: "v1" });
  await a.sync();
  await b.sync();
  t += 10;
  a.change("page", "p", { body: "from a" });
  t += 5;
  b.change("page", "p", { body: "from b" });
  await a.sync();
  await b.sync();
  await a.sync();
  assert.equal(a.get("page", "p")?.body, "from b");
  assert.equal(b.get("page", "p")?.body, "from b");
  assert.deepEqual(a.conflicts.map((c) => c.value), ["from a"]);
  assert.deepEqual(b.conflicts.map((c) => c.value), ["from a"]);

  // A later edit by someone who had seen the page is not a conflict.
  t += 10;
  a.change("page", "p", { body: "from a, after reading b" });
  await a.sync();
  await b.sync();
  assert.equal(b.get("page", "p")?.body, "from a, after reading b");
  assert.equal(b.conflicts.length, 1);

  b.remove("task", "t1");
  await b.sync();
  await a.sync();
  assert.equal(a.get("task", "t1"), undefined);
  t += 31 * 86_400_000;
  a.purgeTombstones();
  assert.equal(a.list("task").length, 0);

  // Files are encrypted with a key of their own; the record carries the key.
  const ref = await a.putFile(Buffer.from("invoice #12"));
  assert.equal(Buffer.from([...world.orgs.get(org)!.files.values()][0]).includes("invoice"), false);
  a.change("file", "f1", { name: "invoice.pdf", ...ref });
  await a.sync();
  await b.sync();
  const back = b.get("file", "f1") as { file: string; key: string };
  assert.equal((await b.getFile(back)).toString(), "invoice #12");

  // Routines run on one device: the lease passes on only once its holder goes quiet.
  assert.equal(await a.runsRoutines(300), true);
  assert.equal(await b.runsRoutines(300), false);
  world.now = () => Date.now() + 301_000;
  assert.equal(await b.runsRoutines(300), true);
});

test("removing someone cuts them off and rotates the key; members admitted later can still read history", async () => {
  const world = new MemoryCloud();
  const owner = person(world, "ricky@example.com");
  await setUp(owner);
  const org = (await K.createOrganization(owner, "Shop")).org.id;
  world.pay(org, 5);
  for (const email of ["dana@example.com"]) await owner.backend.invite(owner.session, org, email, "member");
  const dana = person(world, "dana@example.com");
  await dana.backend.acceptInvite(dana.session, world.inviteToken(org, "dana@example.com"));
  await setUp(dana);
  await K.admitWaiting(owner, org);
  const danaRing = await K.loadRing(dana, org);
  assert.equal(K.newestVersion(danaRing), 1);

  await K.removeMember(owner, org, dana.userId);
  assert.equal((await owner.backend.getOrganization(owner.session, org)).keyVersion, 2);
  await assert.rejects(dana.backend.pull(dana.session, org, 0, 10), /not a member/);
  const ring = await K.loadRing(owner, org);
  assert.deepEqual([...ring.get("org")!.keys()].sort(), [1, 2]);

  const mac = engine(owner, org, "mac", () => ring);
  mac.change("page", "secret", { body: "written after Dana left" });
  await mac.push();
  const entry = world.orgs.get(org)!.entries.at(-1)!;
  assert.equal(entry.version, 2);
  assert.throws(() => C.decrypt(danaRing.get("org")!.get(1)!, C.unb64(entry.body), "x"), "Dana's old key opens nothing new");

  const lee = person(world, "lee@example.com");
  await owner.backend.invite(owner.session, org, "lee@example.com", "member");
  await lee.backend.acceptInvite(lee.session, world.inviteToken(org, "lee@example.com"));
  await setUp(lee);
  await K.admitWaiting(owner, org);
  assert.deepEqual([...(await K.loadRing(lee, org)).get("org")!.keys()].sort(), [1, 2]);
});

test("a backend cannot slip in a key of its own: envelopes not signed by an administrator are ignored", async () => {
  const world = new MemoryCloud();
  const owner = person(world, "ricky@example.com");
  await setUp(owner);
  const org = (await K.createOrganization(owner, "Shop")).org.id;
  world.pay(org, 5);
  const fake = C.newIdentity();
  const forged = K.makeEnvelope({ ...fake, userId: owner.userId }, org, owner.userId, owner.identity, "org", 9, C.newSecretKey());
  world.orgs.get(org)!.envelopes.push(forged);
  const ring = await K.loadRing(owner, org);
  assert.equal(ring.get("org")!.has(9), false);
  assert.equal(ring.get("org")!.has(1), true);
});

test("a locked-out member is re-admitted; the owner gets back in with the printed code when every administrator is locked out", async () => {
  const world = new MemoryCloud();
  const owner = person(world, "ricky@example.com");
  await setUp(owner);
  const made = await K.createOrganization(owner, "Shop");
  world.pay(made.org.id, 5);
  const org = made.org.id;
  const ownerMac = engine(owner, org, "mac", () => made.ring);
  ownerMac.change("page", "p", { body: "the recipe" });
  await ownerMac.sync();

  // The owner forgets their passphrase: a new identity, nothing opens, then the printed code brings it all back.
  const again: Me<string> = { ...owner, identity: C.newIdentity() };
  await again.backend.publishIdentity(again.session, C.lockIdentity(again.identity, "a brand new passphrase"));
  assert.equal((await K.loadRing(again, org)).size, 0);
  await assert.rejects(K.recoverWithCode(again, org, C.recoveryCodeOf(C.newIdentity())), /not the one printed/);
  const back = await K.recoverWithCode(again, org, made.recoveryCode);
  assert.notEqual(back.recoveryCode, made.recoveryCode, "a fresh kit is printed");
  const ring = await K.loadRing(again, org);
  const newMac = engine(again, org, "mac-2", () => ring);
  await newMac.sync();
  assert.equal(newMac.get("page", "p")?.body, "the recipe");
  await assert.rejects(K.recoverWithCode(again, org, made.recoveryCode), /not the one printed/, "the old code is retired");

  // A member who forgets their passphrase sets up new keys and is let in again, with all the history.
  const kim = person(world, "kim@example.com");
  await again.backend.invite(again.session, org, "kim@example.com", "member");
  await kim.backend.acceptInvite(kim.session, world.inviteToken(org, "kim@example.com"));
  await setUp(kim);
  await K.admitWaiting(again, org);
  const kimAgain = { ...kim, identity: C.newIdentity(), passphrase: "another long passphrase" };
  await setUp(kimAgain);
  assert.equal((await K.loadRing(kimAgain, org)).size, 0);
  assert.deepEqual((await K.waitingMembers(again, org)).map((m) => m.userId), [kim.userId], "new keys put her back in line");
  await K.admitWaiting(again, org);
  const kimRing = await K.loadRing(kimAgain, org);
  const kimMac = engine(kimAgain, org, "kim", () => kimRing);
  await kimMac.sync();
  assert.equal(kimMac.get("page", "p")?.body, "the recipe");
});

test("Talqava recovery: on by default, two of three shares let Talqava seal the keys for a verified new owner, and turning it off retires the copy", async () => {
  const talqava = C.newIdentity();
  const shares = C.splitIdentity(talqava);
  useRecoveryKey(C.publicOf(talqava));
  try {
    const world = new MemoryCloud();
    const owner = person(world, "ricky@example.com");
    await setUp(owner);
    const made = await K.createOrganization(owner, "Shop");
    const org = made.org.id;
    assert.equal(made.org.recovery, true);
    const mac = engine(owner, org, "mac", () => made.ring);
    mac.change("page", "p", { body: "the books" });
    await mac.sync();

    // Everything is lost. After the checks and the 7-day wait, Talqava releases the keys to the verified owner.
    const req = await owner.backend.requestRecovery(owner.session, org);
    assert.ok(Date.parse(req.earliest) - Date.parse(req.requestedAt) >= 7 * 86_400_000);
    const fresh: Me<string> = { ...owner, identity: C.newIdentity() };
    await fresh.backend.publishIdentity(fresh.session, C.lockIdentity(fresh.identity, "a brand new passphrase"));
    const escrowed = world.orgs.get(org)!.envelopes.filter((e) => e.holder === "recovery:talqava");
    assert.equal(escrowed.length, 1);
    const released = K.escrowRelease(C.identityFromShares([shares[0], shares[2]]), org, escrowed, { userId: fresh.userId, identity: C.publicOf(fresh.identity) });
    await fresh.backend.putEnvelopes(fresh.session, org, released);
    const ring = await K.loadRing(fresh, org);
    const again = engine(fresh, org, "mac-2", () => ring);
    await again.sync();
    assert.equal(again.get("page", "p")?.body, "the books");

    // The owner turns recovery off: Talqava's copies are deleted and the key rotates past them.
    await K.setRecovery(fresh, org, false);
    const info = await fresh.backend.getOrganization(fresh.session, org);
    assert.equal(info.recovery, false);
    assert.equal(world.orgs.get(org)!.envelopes.some((e) => e.holder === "recovery:talqava"), false);
    assert.equal(info.keyVersion, 2);

    // And with recovery off from the start, Talqava never gets a copy.
    const other = await K.createOrganization(owner, "Private", { recovery: false });
    assert.equal(world.orgs.get(other.org.id)!.envelopes.some((e) => e.holder === "recovery:talqava"), false);
  } finally {
    useRecoveryKey(null);
  }
});

test("seats and roles: invites stop at the paid seats, and only owners and administrators invite", async () => {
  const world = new MemoryCloud();
  const owner = person(world, "ricky@example.com");
  await setUp(owner);
  const org = (await K.createOrganization(owner, "Shop")).org.id;
  world.pay(org, 3);
  const m = person(world, "m@example.com");
  await owner.backend.invite(owner.session, org, "m@example.com", "member");
  await m.backend.acceptInvite(m.session, world.inviteToken(org, "m@example.com"));
  await assert.rejects(m.backend.invite(m.session, org, "x@example.com", "member"), /only owners and administrators/);
  const n = person(world, "n@example.com");
  await owner.backend.invite(owner.session, org, "n@example.com", "auditor");
  await n.backend.acceptInvite(n.session, world.inviteToken(org, "n@example.com"));
  await assert.rejects(owner.backend.invite(owner.session, org, "y@example.com", "member"), /seat/);
});

test("clock: never goes backwards, even when the computer's clock does", () => {
  const a = tick("", "d", 5000);
  const b = tick(a, "d", 4000);
  const c = tick(b, "d", 6000);
  assert.ok(a < b && b < c);
});

test("a long outbox goes in batches the backend accepts, and arrives whole", async () => {
  const world = new MemoryCloud();
  const owner = person(world, "ricky@example.com");
  await setUp(owner);
  const made = await K.createOrganization(owner, "Shop");
  const a = engine(owner, made.org.id, "a", () => made.ring);
  for (let i = 0; i < 120; i++) a.change("task", `t${i}`, { title: `Task ${i}` });
  assert.equal(await a.push(), 120);
  assert.equal(a.pending, 0);
  assert.equal(world.orgs.get(made.org.id)!.entries.length, 120);
});

test("handing over ownership: the new owner prints a fresh kit and the old code stops working", async () => {
  const world = new MemoryCloud();
  const ricky = person(world, "ricky@example.com");
  await setUp(ricky);
  const made = await K.createOrganization(ricky, "Shop");
  const org = made.org.id;
  world.pay(org, 5);
  const jo = person(world, "jo@example.com");
  await ricky.backend.invite(ricky.session, org, "jo@example.com", "admin");
  await assert.rejects(K.handOver(ricky, org, jo.userId), /joined and set up/);
  await jo.backend.acceptInvite(jo.session, world.inviteToken(org, "jo@example.com"));
  await setUp(jo);
  await K.admitWaiting(ricky, org);
  await assert.rejects(ricky.backend.setRole(ricky.session, org, jo.userId, "owner" as "admin"), /owner role/);
  await K.handOver(ricky, org, jo.userId);
  const roles = Object.fromEntries((await jo.backend.listMembers(jo.session, org)).map((m) => [m.email, m.role]));
  assert.deepEqual(roles, { "ricky@example.com": "admin", "jo@example.com": "owner" });
  await assert.rejects(K.recoverWithCode(jo, org, made.recoveryCode), /not the one printed/, "the old code is retired at once");
  const code = await K.renewRecoveryKit(jo, org);
  assert.notEqual(code, made.recoveryCode);
  const lost: Me<string> = { ...jo, identity: C.newIdentity() };
  await lost.backend.publishIdentity(lost.session, C.lockIdentity(lost.identity, "jo forgot the old one"));
  await K.recoverWithCode(lost, org, code);
  assert.equal(K.newestVersion(await K.loadRing(lost, org)) >= 1, true, "the new kit works");
  await assert.rejects(K.renewRecoveryKit(ricky, org), /owner only/);
});
