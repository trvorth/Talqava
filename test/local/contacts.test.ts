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
  assert.deepEqual(r, { added: 1, skipped: 2, noName: 1, already: 1, badEmail: 0 });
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
  // Its own person, so this test passes when run alone.
  C.contacts.addPerson(orgs.active(), { name: "Iris Lindqvist" });
  assert.match(String(await run({ action: "find", query: "Lindqvist" })), /Iris Lindqvist/);
  // A length of time that is not one is brought back within bounds, not a crash.
  assert.doesNotMatch(String(await run({ action: "quiet", days: 1e12 })), /Invalid/);
  assert.match(String(await run({ action: "add", name: "Noor Haddad", company: "Lin Mill" })), /Added to Contacts/);
  const noor = C.contacts.people(orgs.active(), "Noor")[0];
  await run({ action: "note", person: noor.id, text: "Wants a quote by Friday." });
  assert.equal(C.contacts.person(orgs.active(), noor.id).notes[0].byName, "Finance Analyst");
});

test("a list saved with semicolons or tabs is read the same as one with commas", () => {
  const org = orgs.active();
  assert.equal(C.contacts.importCsv(org, "name;email\nSemi Colon;semi@x.example\n").added, 1);
  assert.equal(C.contacts.people(org, "Semi Colon")[0].email, "semi@x.example");
  assert.equal(C.contacts.importCsv(org, "name\temail\nTab Stop\ttab@x.example\n").added, 1);
  assert.equal(C.contacts.people(org, "Tab Stop")[0].email, "tab@x.example");
  // A comma inside a quoted name is part of the name.
  assert.equal(C.contacts.importCsv(org, 'name,email\n"Okafor, Chidi",chidi@x.example\n').added, 1);
  assert.equal(C.contacts.people(org, "Okafor")[0].name, "Okafor, Chidi");
});

test("a quote that is never closed is refused, with its line, and nothing is brought in", () => {
  const org = orgs.active();
  const before = C.contacts.people(org).length;
  assert.throws(() => C.contacts.importCsv(org, 'name,email\n"Unclosed,u@x.example\nNext,n@x.example\n'), /Line 2 .*never closed/);
  assert.equal(C.contacts.people(org).length, before);
});

test("an email that does not look right is left blank and counted; the person still comes in", () => {
  const org = orgs.active();
  const r = C.contacts.importCsv(org, "name,email\nBad Mail,not-an-email\n");
  assert.deepEqual(r, { added: 1, skipped: 0, noName: 0, already: 0, badEmail: 1 });
  assert.equal(C.contacts.people(org, "Bad Mail")[0].email, "");
});

test("columns are found by what they are called exactly, as address books write them", () => {
  const org = orgs.active();
  // A column of ids is not a column of names, and a courtesy title is not a job.
  C.contacts.importCsv(org, "contact_id,name,Title,Job Title,E-mail Address\n17,Greta Holm,Ms.,Buyer,greta@x.example\n");
  const greta = C.contacts.people(org, "Greta Holm")[0];
  assert.equal(greta.name, "Greta Holm");
  assert.equal(greta.role, "Buyer");
  assert.equal(greta.email, "greta@x.example");
  C.contacts.importCsv(org, "First Name,Last Name,Company\nPablo,Ruiz,Ruiz Hermanos\n");
  assert.equal(C.contacts.people(org, "Pablo Ruiz")[0].companyName, "Ruiz Hermanos");
});

test("a company is one company whatever its capitals, accents included, and cannot be renamed onto another", () => {
  const org = orgs.active();
  C.contacts.addPerson(org, { name: "Elif Ünal", company: "Café Ünal" });
  C.contacts.addPerson(org, { name: "Deniz Ünal", company: "CAFÉ ÜNAL" });
  const cafes = C.contacts.companies(org).filter((c) => c.name.toLocaleLowerCase() === "café ünal");
  assert.equal(cafes.length, 1);
  assert.equal(cafes[0].people, 2);
  const other = C.contacts.companies(org).find((c) => c.id !== cafes[0].id)!;
  assert.throws(() => C.contacts.updateCompany(org, other.id, { name: "café ünal" }), /already a company/);
});

test("only words are taken as a name or a note", () => {
  const org = orgs.active();
  assert.throws(() => C.contacts.addPerson(org, { name: { a: 1 } }), /name/);
  assert.throws(() => C.contacts.addPerson(org, { name: false }), /name/);
  const p = C.contacts.addPerson(org, { name: "Note Taker" });
  assert.throws(() => C.contacts.addNote(org, p.id, { a: 1 }), /Write the note/);
  assert.equal(C.contacts.quiet(org, Number.NaN).length, 0);
});
