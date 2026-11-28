// Contacts: people and companies, the first shared records.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talqava-contacts-"));
process.env.TALQAVA_DATA_DIR = path.join(dir, "data");
let C: typeof import("../../src/local/contacts.ts");
let orgs: typeof import("../../src/local/orgs.ts").orgs;

before(async () => {
  const store = await import("../../src/local/store.ts");
  store.initStore?.();
  store.getConfig();
  orgs = (await import("../../src/local/orgs.ts")).orgs;
  C = await import("../../src/local/contacts.ts");
});

test("a person is added once: a name is needed, a company is made by naming it, and the same email is the same person", () => {
  const org = orgs.active();
  assert.throws(() => C.contacts.addPerson(org, { name: "  " }), /name/);
  assert.throws(() => C.contacts.addPerson(org, { name: "Dana", email: "not an address" }), /does not look right/);
  const dana = C.contacts.addPerson(org, { name: "Dana Reyes", email: "Dana@Bakery.example", phone: "555 0100", role: "Owner", company: "Reyes Bakery" });
  assert.equal(dana.email, "dana@bakery.example");
  assert.equal(dana.companyName, "Reyes Bakery");
  assert.throws(() => C.contacts.addPerson(org, { name: "D. Reyes", email: "dana@bakery.example" }), /already in Contacts/);
  // A second person at the same company joins it; the company is not made twice.
  C.contacts.addPerson(org, { name: "Sam Ortiz", company: "reyes bakery" });
  const companies = C.contacts.companies(org);
  assert.equal(companies.length, 1);
  assert.equal(companies[0].people, 2);
  assert.deepEqual(C.contacts.people(org, "bakery owner").map((p) => p.name), ["Dana Reyes"]);
});

test("notes are signed and dated, and say who has gone quiet", () => {
  const org = orgs.active();
  const [dana, sam] = ["Dana Reyes", "Sam Ortiz"].map((n) => C.contacts.people(org, n)[0]);
  assert.throws(() => C.contacts.addNote(org, dana.id, " "), /Write the note/);
  C.contacts.addNote(org, dana.id, "Asked for the spring price list.", { id: "tally", name: "Finance Analyst" });
  const page = C.contacts.person(org, dana.id);
  assert.equal(page.person.notes, 1);
  assert.equal(page.notes[0].byName, "Finance Analyst");
  // Nobody is quiet yet: both were added a moment ago. With no days allowed, the one without a note comes first.
  assert.equal(C.contacts.quiet(org, 30).length, 0);
  assert.ok(C.contacts.person(org, sam.id).person.lastTouch <= page.person.lastTouch);
});

test("a list from a file is brought in, leaving out lines with no name or an email already known", () => {
  const org = orgs.active();
  const r = C.contacts.importCsv(org, "Name,Email,Company,Phone\nAva Lin,ava@mill.example,Lin Mill,555 0101\n,nobody@x.example,,\nDana Again,dana@bakery.example,,\n");
  assert.deepEqual(r, { added: 1, skipped: 2 });
  assert.equal(C.contacts.companies(org).length, 2);
  assert.throws(() => C.contacts.importCsv(org, "Email\nx@y.example\n"), /no column called name/);
});

test("removing a company keeps its people, and removing a person removes their notes", () => {
  const org = orgs.active();
  const bakery = C.contacts.companies(org).find((c) => c.name === "Reyes Bakery")!;
  C.contacts.removeCompany(org, bakery.id);
  const dana = C.contacts.people(org, "Dana")[0];
  assert.equal(dana.company, null);
  C.contacts.removePerson(org, dana.id);
  assert.throws(() => C.contacts.person(org, dana.id), /no such person/);
});

test("an agent may look without asking, and must ask before it adds, changes or writes a note", async () => {
  const tool = C.contactsTool(() => ({ id: "tally", name: "Finance Analyst" }));
  for (const action of ["find", "read", "quiet"]) assert.equal(tool.needsApproval({ action }), false, action);
  for (const action of ["add", "update", "note"]) assert.equal(tool.needsApproval({ action }), true, action);
  const run = (input: Record<string, unknown>) => tool.run(input as never, { conversation: { id: "c1" } } as never);
  assert.match(String(await run({ action: "find", query: "Lin" })), /Ava Lin/);
  assert.match(String(await run({ action: "add", name: "Noor Haddad", company: "Lin Mill" })), /Added to Contacts/);
  const noor = C.contacts.people(orgs.active(), "Noor")[0];
  await run({ action: "note", person: noor.id, text: "Wants a quote by Friday." });
  assert.equal(C.contacts.person(orgs.active(), noor.id).notes[0].byName, "Finance Analyst");
});
