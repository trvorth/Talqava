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
process.env.TALQAVA_TEAMS = "on";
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

  // The library folder: documents go up encrypted, with no names the backend can read.
  const F = await import("../../src/local/cloud/library-sync.ts");
  const lib = (await import("../../src/local/library.ts")).libraryFolder(local.id);
  const put = (root: string, rel: string, text: string) => (fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }), fs.writeFileSync(path.join(root, rel), text));
  const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
  put(lib, "Everyone/plan.txt", "v1");
  assert.equal((await L.syncOrganization(local.id)).files.sent, 1);
  assert.equal(JSON.stringify(world.orgs.get(shared.cloud)!.entries).includes("plan"), false, "no file name on the backend");
  const samRoot = path.join(dir, "sam-library");
  const samKnown: import("../../src/local/cloud/library-sync.ts").KnownFiles = {};
  const samRound = async (between?: () => void) => {
    await samDevice.sync();
    await F.receiveFiles(samDevice, samRoot, samKnown, F.emptyRound());
    if (!between) return;
    between();
    await F.sendFiles(samDevice, samRing, samRoot, samKnown, F.emptyRound());
    await samDevice.sync();
  };
  await samRound(() => put(samRoot, "Everyone/plan.txt", "v2 from Sam"));
  assert.equal(read(samRoot, "Everyone/plan.txt"), "v2 from Sam");

  // Ricky changed it too before syncing: both versions are kept.
  put(lib, "Everyone/plan.txt", "v2 from Ricky");
  const both = await L.syncOrganization(local.id);
  assert.deepEqual(both.files.copies, ["Everyone/plan (copy from this computer).txt"]);
  assert.equal(read(lib, "Everyone/plan.txt"), "v2 from Sam");
  assert.equal(read(lib, "Everyone/plan (copy from this computer).txt"), "v2 from Ricky");

  // Sam removes it: on Ricky's computer it is moved aside, not deleted.
  await samRound(() => fs.rmSync(path.join(samRoot, "Everyone/plan.txt")));
  assert.equal(read(samRoot, "Everyone/plan (copy from this computer).txt"), "v2 from Ricky", "Sam received Ricky's copy");
  await L.syncOrganization(local.id);
  assert.equal(fs.existsSync(path.join(lib, "Everyone/plan.txt")), false);
  assert.equal(read(lib, ".Removed/Everyone/plan.txt"), "v2 from Sam");

  // A record that points outside the library is refused.
  samDevice.change("file", "evil", { path: "../outside.txt", hash: "x", size: 1, ref: { file: "f", key: "k" } });
  await samDevice.sync();
  const evil = await L.syncOrganization(local.id);
  assert.equal(evil.files.problems.length, 1);
  assert.equal(fs.existsSync(path.join(lib, "..", "outside.txt")), false);

  // Pages and memory travel; a private page and each person's pins do not.
  const W = (await import("../../src/local/workspace.ts")).workspace;
  const M = (await import("../../src/local/orgmemory.ts")).orgMemory;
  const orgNow = () => O.orgs.list().orgs.find((o) => o.id === local.id)!;
  const plan = W.create(orgNow(), null, { title: "Spring plan", markdown: "# Goals\nOpen a second shop." });
  const secret = W.create(orgNow(), null, { title: "Salaries", markdown: "Private numbers." });
  W.update(orgNow(), secret.id, { access: { everyone: false, private: true, departments: [], agents: [] } });
  W.update(orgNow(), plan.id, { pinned: true });
  const fact = M.add({ org: local.id, shelf: "org", text: "We close on Sundays.", by: "You" });
  await L.syncOrganization(local.id);
  await samDevice.sync();
  assert.equal(samDevice.get("page", plan.id)?.markdown, "# Goals\nOpen a second shop.");
  assert.equal("pinned" in (samDevice.get("page", plan.id) ?? {}), false, "pins stay with each person");
  assert.equal(samDevice.get("page", secret.id), undefined, "a private page never leaves");
  assert.equal(samDevice.get("memory", fact.id)?.text, "We close on Sundays.");
  assert.equal(JSON.stringify(world.orgs.get(shared.cloud)!.entries).includes("Sundays"), false);

  // Sam edits the page and the memory, and adds an entry: they arrive in Ricky's database, history and search.
  samDevice.change("page", plan.id, { markdown: "# Goals\nOpen a second shop in Leeds.", updated_by: "Sam" });
  samDevice.change("memory", fact.id, { text: "We close on Sundays and Mondays." });
  samDevice.change("memory", "sam-note", { shelf: "org", key: "", text: "Suppliers are paid on Fridays.", by: "Sam", kind: "note", created_at: new Date().toISOString(), updated_at: null });
  await samDevice.sync();
  const fourth = await L.syncOrganization(local.id);
  assert.deepEqual(fourth.database.problems, []);
  assert.equal(W.get(orgNow(), plan.id).markdown, "# Goals\nOpen a second shop in Leeds.");
  assert.ok(W.revisions(orgNow(), plan.id).some((r) => r.author === "Sam"), "Sam's edit is in the history");
  assert.ok(W.search(orgNow(), null, "Leeds").some((h) => h.page === plan.id), "and in search");
  assert.equal(W.get(orgNow(), plan.id).pinned, true, "Ricky's pin stays");
  assert.deepEqual(M.list(local.id).map((e) => e.text).sort(), ["Suppliers are paid on Fridays.", "We close on Sundays and Mondays."]);

  // Deletes go both ways; a page deleted elsewhere goes to Deleted here.
  M.remove(local.id, "sam-note");
  await L.syncOrganization(local.id);
  await samDevice.sync();
  assert.equal(samDevice.get("memory", "sam-note"), undefined);
  samDevice.remove("page", plan.id);
  await samDevice.sync();
  await L.syncOrganization(local.id);
  assert.ok(W.deleted(orgNow()).some((p) => p.id === plan.id));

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
  // Switched off unless TALQAVA_TEAMS=on, even with a backend handed over.
  process.env.TALQAVA_TEAMS = "";
  L.useCloud({ backend: world.backend(), signedIn: () => null, keys: L.fileKeyStore(path.join(dir, "keychain-off")), device: "off" });
  assert.equal((await L.sharingState()).available, false);
  process.env.TALQAVA_TEAMS = "on";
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
