// Linking the app's own organizations to shared ones: keys on this computer, sharing, and the org chart travelling
// both ways between this computer's files and another person's device.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MemoryCloud } from "./cloud-memory.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talqava-cloud-link-"));
process.env.TALQAVA_DATA_DIR = path.join(dir, "data");
let L: typeof import("../../src/local/cloud/link.ts");
let O: typeof import("../../src/local/orgs.ts");
let K: typeof import("../../src/local/cloud/keys.ts");
let C: typeof import("../../src/local/cloud/crypto.ts");
let S: typeof import("../../src/local/cloud/sync.ts");

before(async () => {
  const store = await import("../../src/local/store.ts");
  store.initStore();
  O = await import("../../src/local/orgs.ts");
  L = await import("../../src/local/cloud/link.ts");
  K = await import("../../src/local/cloud/keys.ts");
  C = await import("../../src/local/cloud/crypto.ts");
  S = await import("../../src/local/cloud/sync.ts");
});

test("keys, sharing, and the chart going both ways", async () => {
  const world = new MemoryCloud();
  const ricky = world.addUser("ricky@example.com");
  let signedIn: string | null = null;
  L.useCloud({ backend: world.backend(), signedIn: () => (signedIn ? { session: signedIn, userId: signedIn } : null), keys: L.fileKeyStore(path.join(dir, "keychain")), device: "ricky-mac" });

  const local = O.orgs.active();
  await assert.rejects(L.shareOrganization(local.id), /Sign in/);
  signedIn = ricky;
  await assert.rejects(L.shareOrganization(local.id), /Set up or unlock your Talqava keys/);
  const { code } = await L.setUpKeys("ricky's long passphrase");
  assert.match(code, /^\d{4} \d{4} \d{4}$/);
  await assert.rejects(L.setUpKeys("another passphrase!"), /already set up/);
  assert.deepEqual(await L.keyStatus(), { onAccount: true, onThisComputer: true, code });

  const bots = (await import("../../src/local/crew.ts")).loadCrew().bots.map((b) => b.id);
  O.orgs.update(local.id, { name: "GR Investments", mission: "Help small shops grow." });
  O.orgs.setMember(local.id, { bot: bots[0], title: "Head of Research", department: "Research" });
  const shared = await L.shareOrganization(local.id);
  assert.match(shared.recoveryCode, /-/);
  assert.equal(L.linkOf(local.id)?.cloud, shared.cloud);
  await assert.rejects(L.shareOrganization(local.id), /already shared/);
  assert.equal(JSON.stringify(world.orgs.get(shared.cloud)!.entries).includes("Head of Research"), false);

  // Another person, on their own device, joins as a manager.
  world.pay(shared.cloud, 5);
  await world.backend().invite(ricky, shared.cloud, "sam@example.com", "manager");
  const sam = "u_sam@example.com";
  await world.backend().acceptInvite(sam, world.inviteToken(shared.cloud, "sam@example.com"));
  const samKeys = C.newIdentity();
  await world.backend().publishIdentity(sam, C.lockIdentity(samKeys, "sam's long passphrase"));
  const first = await L.syncOrganization(local.id);
  assert.deepEqual(first.admitted, [sam], "Ricky's computer lets Sam in");

  const samMe = { backend: world.backend(), session: sam, userId: sam, identity: samKeys };
  const samRing = await K.loadRing(samMe, shared.cloud);
  const samDevice = new S.SyncEngine({ backend: world.backend(), session: sam, org: shared.cloud, userId: sam, device: "sam-laptop", ring: () => samRing, store: S.memoryStore() });
  await samDevice.sync();
  assert.equal(samDevice.get("org", "settings")?.mission, "Help small shops grow.");
  assert.equal(samDevice.get("position", bots[0])?.title, "Head of Research");

  // Sam renames the position and adds one for an agent Ricky's computer does not have.
  samDevice.change("position", bots[0], { title: "Chief Researcher" });
  samDevice.change("position", "not-on-this-computer", { title: "Ghost", department: "Research", manager: null, also: null, responsibilities: null });
  await samDevice.sync();
  const second = await L.syncOrganization(local.id);
  assert.deepEqual(second.missingAgents, ["not-on-this-computer"]);
  const after = O.orgs.list().orgs.find((o) => o.id === local.id)!;
  assert.equal(after.members.find((m) => m.bot === bots[0])?.title, "Chief Researcher");

  // Ricky's local change goes the other way.
  O.orgs.update(local.id, { mission: "Help small shops grow, profitably." });
  await L.syncOrganization(local.id);
  await samDevice.sync();
  assert.equal(samDevice.get("org", "settings")?.mission, "Help small shops grow, profitably.");
  assert.equal(samDevice.get("position", "not-on-this-computer")?.title, "Ghost", "a computer without that agent does not delete its position");

  // Agents travel with the chart, without what they may do on each computer.
  const crew = await import("../../src/local/crew.ts");
  const starter = crew.loadCrew().bots.find((b) => b.id === bots[0])!;
  crew.saveBot("ricky-helper", { ...starter, name: "Helper", monthly: starter.monthly, powers: starter.powers, approvals: "run-everything", model: "anthropic/some-model" });
  O.orgs.setMember(local.id, { bot: "ricky-helper", title: "Assistant", department: "Research" });
  await L.syncOrganization(local.id);
  await samDevice.sync();
  const helper = samDevice.get("agent", "ricky-helper")!;
  assert.equal(helper.name, "Helper");
  assert.equal(helper.instructions, starter.instructions);
  assert.equal("powers" in helper || "approvals" in helper || "model" in helper, false, "abilities, approvals and model stay on Ricky's computer");

  // An agent Sam made arrives on Ricky's computer with nothing switched on, even if the record claims otherwise.
  samDevice.change("agent", "sams-scout", { ...helper, name: "Sam's Scout", instructions: "Find shops.", powers: ["files"], approvals: "run-everything" });
  samDevice.change("position", "sams-scout", { title: "Scout", department: "Research", manager: null, also: null, responsibilities: null });
  await samDevice.sync();
  const third = await L.syncOrganization(local.id);
  assert.deepEqual(third.newAgents, ["sams-scout"]);
  const scout = crew.loadCrew().bots.find((b) => b.id === "sams-scout")!;
  assert.equal(scout.name, "Sam's Scout");
  assert.deepEqual([scout.powers, scout.approvals], [[], "ask"]);
  assert.ok(O.orgs.list().orgs.find((o) => o.id === local.id)!.members.some((m) => m.bot === "sams-scout"), "its position is filled");

  // Sam retitles the helper: Ricky's computer keeps its abilities, approvals and model.
  samDevice.change("agent", "ricky-helper", { title: "Research Assistant" });
  await samDevice.sync();
  await L.syncOrganization(local.id);
  let mine = crew.loadCrew().bots.find((b) => b.id === "ricky-helper")!;
  assert.deepEqual([mine.title, mine.approvals, mine.model, mine.powers], ["Research Assistant", "auto", "anthropic/some-model", starter.powers]);
  // New instructions from someone else: it asks before changes again on Ricky's computer.
  samDevice.change("agent", "ricky-helper", { instructions: "Help, briefly." });
  await samDevice.sync();
  assert.deepEqual((await L.syncOrganization(local.id)).askAgain, ["ricky-helper"]);
  mine = crew.loadCrew().bots.find((b) => b.id === "ricky-helper")!;
  assert.deepEqual([mine.instructions, mine.approvals, mine.powers], ["Help, briefly.", "ask", starter.powers]);

  // Unlinking keeps the local organization and forgets the link.
  L.unlink(local.id);
  assert.equal(L.linkOf(local.id), null);
  assert.ok(O.orgs.list().orgs.some((o) => o.id === local.id));
  L.useCloud(null);
});

test("what Settings shows: not available, signed out, keys, then the shared organization and its people", async () => {
  L.useCloud(null);
  assert.equal((await L.sharingState()).available, false);
  const world = new MemoryCloud();
  const ann = world.addUser("ann@example.com");
  let signedIn: string | null = null;
  L.useCloud({ backend: world.backend(), signedIn: () => (signedIn ? { session: signedIn, userId: signedIn } : null), keys: L.fileKeyStore(path.join(dir, "keychain-ann")), device: "ann-mac" });
  assert.deepEqual(await L.sharingState().then((s) => [s.available, s.signedIn]), [true, false]);
  signedIn = ann;
  assert.equal((await L.sharingState()).keys?.onAccount, false);
  await L.setUpKeys("ann's long passphrase");
  const local = O.orgs.create("Ann's shop");
  O.orgs.setActive(local.id);
  await L.shareOrganization(local.id);
  world.pay(L.linkOf(local.id)!.cloud, 3);
  await assert.rejects(L.invitePerson(local.id, "not an email", "member"), /email address/);
  await assert.rejects(L.invitePerson(local.id, "bo@example.com", "owner"), /Choose a role/);
  await L.invitePerson(local.id, "bo@example.com", "member");
  const s = await L.sharingState();
  assert.equal(s.cloud?.role, "owner");
  assert.equal(s.cloud?.recovery, true);
  assert.deepEqual(s.cloud?.people.map((p) => [p.email, p.role, p.joined, p.you]), [["ann@example.com", "owner", true, true], ["bo@example.com", "member", false, false]]);
  L.useCloud(null);
});
