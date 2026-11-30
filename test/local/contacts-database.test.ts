// Contacts 2: the contact database (docs/contacts.md, R1 to R15).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talqava-contacts2-"));
process.env.TALQAVA_DATA_DIR = path.join(dir, "data");
let C: typeof import("../../src/local/contacts.ts");
let V: typeof import("../../src/local/vcard.ts");
let deals: typeof import("../../src/local/deals.ts").deals;
let orgs: typeof import("../../src/local/orgs.ts").orgs;
const org = () => orgs.active();

before(async () => {
  const store = await import("../../src/local/store.ts");
  store.initStore?.();
  store.getConfig();
  orgs = (await import("../../src/local/orgs.ts")).orgs;
  C = await import("../../src/local/contacts.ts");
  V = await import("../../src/local/vcard.ts");
  deals = (await import("../../src/local/deals.ts")).deals;
});

test("R1: a person holds several labelled emails, phones, addresses and links; the first of each is the main one", () => {
  const p = C.contacts.addPerson(org(), {
    name: "Mara Quist",
    emails: [{ label: "work", value: "Mara@Quist.example" }, { label: "home", value: "mara@home.example" }, "mara@quist.example"],
    phones: [{ label: "mobile", value: "+1 (555) 010-0199" }],
    addresses: [{ label: "work", street: "1 Mill Lane", city: "Dayton", region: "Ohio", country: "United States" }, { street: "" }],
    links: [{ label: "linkedin", value: "https://linkedin.com/in/mara" }],
    kind: "Customer",
    birthday: "--04-23",
    department: "Purchasing",
  });
  assert.equal(p.email, "mara@quist.example");
  assert.deepEqual(p.emails.map((e) => e.label), ["work", "home"], "the same address twice is kept once");
  assert.equal(p.addresses.length, 1, "an empty address is left out");
  assert.equal(p.kind, "customer");
  assert.throws(() => C.contacts.addPerson(org(), { name: "Twin", emails: ["MARA@home.example"] }), /already in Contacts/);
  assert.throws(() => C.contacts.addPerson(org(), { name: "Kid", kind: "vip" }), /customer, lead/);
  assert.throws(() => C.contacts.addPerson(org(), { name: "Kid", birthday: "23/04/1980" }), /birthday/);
  // Changing only the main email keeps the others.
  const q = C.contacts.updatePerson(org(), p.id, { email: "mara@new.example" });
  assert.deepEqual(q.emails.map((e) => e.value), ["mara@new.example", "mara@home.example"]);
});

test("R3: the owner's own fields check what they hold, and a removed field can be put back with its values", () => {
  const size = C.contacts.addField(org(), { label: "Shop size", type: "choice", options: "Small\nMedium\nLarge" });
  const spend = C.contacts.addField(org(), { label: "Yearly spend", type: "money" });
  assert.throws(() => C.contacts.addField(org(), { label: "shop size" }), /already a field/);
  assert.throws(() => C.contacts.addField(org(), { label: "Colour", type: "choice" }), /choices/);
  const p = C.contacts.addPerson(org(), { name: "Field Tester", custom: { [size.id]: "medium", [spend.id]: "$1,200.505" } });
  assert.deepEqual(p.custom, { [size.id]: "Medium", [spend.id]: 1200.51 });
  assert.throws(() => C.contacts.updatePerson(org(), p.id, { custom: { [size.id]: "Huge" } }), /one of: Small, Medium, Large/);
  assert.equal(C.contacts.find(org(), { field: { id: size.id, value: "med" } }).total, 1);
  C.contacts.removeField(org(), size.id);
  assert.ok(!C.contacts.fields(org()).some((f) => f.id === size.id));
  C.contacts.restoreField(org(), size.id);
  assert.equal(C.contacts.person(org(), p.id).person.custom[size.id], "Medium");
});

test("R4 and R7: tags, filters and saved lists that stay up to date", () => {
  const a = C.contacts.addPerson(org(), { name: "Lena Ortiz", tags: ["VIP", "Ohio"], kind: "lead", addresses: [{ city: "Columbus", region: "Ohio" }] });
  C.contacts.addPerson(org(), { name: "Omar Diaz", tags: ["vip"], kind: "lead" });
  const vip = C.contacts.tags(org()).find((t) => t.name === "VIP")!;
  assert.equal(vip.people, 2, "a tag is one tag whatever its capitals");
  assert.deepEqual(C.contacts.find(org(), { tags: [vip.id], place: "columbus" }).people.map((p) => p.name), ["Lena Ortiz"]);
  assert.equal(C.contacts.find(org(), { kind: "lead", has: ["noemail"] }).total, 2);
  const list = C.contacts.saveList(org(), "Leads", { kind: "lead" });
  assert.equal(list.people, 2);
  C.contacts.addPerson(org(), { name: "New Lead", kind: "lead" });
  assert.equal(C.contacts.lists(org()).find((l) => l.id === list.id)!.people, 3);
  assert.equal(C.contacts.find(org(), { list: list.id, q: "omar" }).total, 1);
  C.contacts.removeTag(org(), vip.id);
  assert.deepEqual(C.contacts.person(org(), a.id).person.tags.length, 1);
});

test("R6: search finds any part of a person, whatever the accents, capitals or the way a phone is written", () => {
  const p = C.contacts.addPerson(org(), { name: "Zoë Ångström", phones: ["+44 20 7946 0958"], company: "Nordic Trade", role: "Buyer", addresses: [{ city: "Malmö" }] });
  C.contacts.addNote(org(), p.id, "Wants the pistachio range.");
  for (const q of ["zoe angstrom", "ANGSTR", "020 7946", "7946-0958", "malmo", "pistachio", "nordic buyer"]) assert.deepEqual(C.contacts.find(org(), { q }).people.map((x) => x.name), ["Zoë Ångström"], q);
  assert.equal(C.contacts.find(org(), { q: "zoe pistachio nothing" }).total, 0);
});

test("R6: searching 10,000 people answers as fast as someone types", () => {
  const d = (C as any).contacts;
  const many = Array.from({ length: 10_000 }, (_, i) => `Person ${i},p${i}@bulk.example,Company ${i % 300},555 ${String(i).padStart(4, "0")}`);
  const r = d.importCsv(org(), `name,email,company,phone\n${many.join("\n")}\n`);
  assert.equal(r.added, 10_000);
  d.find(org(), { q: "warm up" });
  const t = performance.now();
  for (const q of ["person 77", "company 12", "5550042", "nobody here"]) d.find(org(), { q });
  const each = (performance.now() - t) / 4;
  assert.ok(each < 150, `a search took ${each.toFixed(0)} ms`);
  C.contacts.bulk(org(), { filter: { q: "bulk.example" } }, { remove: true });
  assert.equal(C.contacts.find(org(), { q: "bulk.example" }).total, 0);
});

test("R5: people are linked with a reason, shown from both sides", () => {
  const boss = C.contacts.addPerson(org(), { name: "Ruth Boss" });
  const help = C.contacts.addPerson(org(), { name: "Pat Helper" });
  C.contacts.relate(org(), help.id, boss.id, "assistant");
  assert.throws(() => C.contacts.relate(org(), boss.id, help.id, "assistant"), /already linked/);
  assert.throws(() => C.contacts.relate(org(), boss.id, boss.id, "partner"), /themselves/);
  assert.deepEqual(C.contacts.relations(org(), help.id).map((r) => `${r.words} ${r.name}`), ["Assistant to Ruth Boss"]);
  assert.deepEqual(C.contacts.relations(org(), boss.id).map((r) => `${r.words} ${r.name}`), ["Has as assistant Pat Helper"]);
});

test("R12: the history says who changed which field, from what to what", () => {
  const p = C.contacts.addPerson(org(), { name: "Hal Story", role: "Clerk" });
  C.contacts.updatePerson(org(), p.id, { role: "Manager", tags: ["Key"] }, { id: "ada", name: "Sales Agent" });
  const [last] = C.contacts.history(org(), p.id);
  assert.equal(last.byName, "Sales Agent");
  assert.deepEqual(last.changes, [{ field: "Job", from: "Clerk", to: "Manager" }, { field: "Tags", from: "", to: "Key" }]);
  // Saving with nothing changed writes nothing.
  C.contacts.updatePerson(org(), p.id, { role: "Manager" });
  assert.equal(C.contacts.history(org(), p.id).length, 2);
});

test("R12: notes can be pinned, changed and removed", () => {
  const p = C.contacts.addPerson(org(), { name: "Nia Notes" });
  const a = C.contacts.addNote(org(), p.id, "First");
  C.contacts.addNote(org(), p.id, "Second");
  C.contacts.updateNote(org(), a.id, { pinned: true, text: "First, changed" });
  const notes = C.contacts.person(org(), p.id).notes;
  assert.equal(notes[0].text, "First, changed");
  assert.ok(notes[0].pinned && notes[0].editedAt);
  C.contacts.removeNote(org(), a.id);
  assert.equal(C.contacts.person(org(), p.id).notes.length, 1);
});

test("R13: removed people and companies wait in Recently removed and can be put back", () => {
  const p = C.contacts.addPerson(org(), { name: "Gone Soon", email: "gone@soon.example", company: "Soon Ltd" });
  C.contacts.addNote(org(), p.id, "Remember me");
  C.contacts.removePerson(org(), p.id);
  assert.throws(() => C.contacts.person(org(), p.id), /no such person/);
  assert.ok(C.contacts.removed(org()).people.some((x) => x.id === p.id));
  // Someone else takes the email meanwhile: it is left off when the first is put back.
  C.contacts.addPerson(org(), { name: "Took It", email: "gone@soon.example" });
  assert.deepEqual(C.contacts.restore(org(), "person", p.id).dropped, ["gone@soon.example"]);
  assert.equal(C.contacts.person(org(), p.id).notes[0].text, "Remember me");
  const soon = C.contacts.companies(org()).find((c) => c.name === "Soon Ltd")!;
  C.contacts.removeCompany(org(), soon.id);
  assert.equal(C.contacts.person(org(), p.id).person.companyName, "");
  C.contacts.restore(org(), "company", soon.id);
  assert.equal(C.contacts.person(org(), p.id).person.companyName, "Soon Ltd", "the company comes back with its people");
  C.contacts.removePerson(org(), p.id);
  C.contacts.forget(org(), "person", p.id);
  assert.ok(!C.contacts.removed(org()).people.some((x) => x.id === p.id));
});

test("R11: twins are found by email, phone or name, and merging keeps everything, Sales deals included", () => {
  const a = C.contacts.addPerson(org(), { name: "Jonathan Pike", email: "jon@pike.example", phones: ["(555) 222-3333"], company: "Pike & Co", tags: ["Supplier"] });
  const b = C.contacts.addPerson(org(), { name: "Jonathon Pike", emails: ["jp@home.example"], phones: ["+1 555 222 3333"], company: "Pike & Co", role: "Owner" });
  const c = C.contacts.addPerson(org(), { name: "Pike, Jonathan" });
  const twins = C.contacts.twins(org()).filter((t) => [a.id, b.id, c.id].includes(t.a.id) && [a.id, b.id, c.id].includes(t.b.id));
  assert.deepEqual(twins.map((t) => t.why).sort(), ["The same name", "The same phone number"]);
  C.contacts.notTwins(org(), a.id, c.id);
  assert.ok(!C.contacts.twins(org()).some((t) => [t.a.id, t.b.id].sort().join() === [a.id, c.id].sort().join()));
  C.contacts.addNote(org(), b.id, "Met at the fair");
  const deal = deals.add(org(), { title: "Spring order", person: b.id });
  const kept = C.contacts.merge(org(), a.id, b.id, { name: "gone" });
  assert.equal(kept.name, "Jonathon Pike");
  assert.equal(kept.role, "Owner", "an empty field takes the other's value");
  assert.deepEqual(kept.emails.map((e) => e.value), ["jon@pike.example", "jp@home.example"]);
  assert.equal(kept.phones.length, 2, "two ways of writing a number are kept as written");
  assert.equal(C.contacts.person(org(), a.id).notes[0].text, "Met at the fair");
  assert.equal(deals.list(org()).find((d) => d.id === deal.id)!.person, a.id);
  const gone = C.contacts.removed(org()).people.find((p) => p.id === b.id)!;
  assert.equal(gone.mergedInto, a.id);
});

test("R8: one change to many people at once", () => {
  const ids = ["Bulk One", "Bulk Two"].map((name) => C.contacts.addPerson(org(), { name }).id);
  assert.deepEqual(C.contacts.bulk(org(), { ids }, { tag: "Fair 2026", kind: "lead", starred: true }), { changed: 2 });
  assert.equal(C.contacts.find(org(), { q: "fair 2026", starred: true, kind: "lead" }).total, 2);
  C.contacts.bulk(org(), { ids }, { untag: "fair 2026" });
  assert.equal(C.contacts.find(org(), { q: "fair 2026" }).total, 0);
});

test("R9: a Google Contacts CSV is read with its own column names, and the preview saves nothing", () => {
  const csv = [
    "First Name,Middle Name,Last Name,Organization Name,Organization Title,E-mail 1 - Label,E-mail 1 - Value,E-mail 2 - Value,Phone 1 - Value,Address 1 - City,Address 1 - Country,Labels,Notes",
    "Ines,,Barros,Barros Wines,Owner,* Work,ines@barros.example,ines@home.example,+351 21 000 0000,Lisbon,Portugal,* myContacts ::: Wine,Met in Porto",
    ",,,,,,nobody@x.example,,,,,,",
  ].join("\n");
  const before = C.contacts.find(org()).total;
  const pv = C.contacts.preview(org(), csv);
  assert.equal(C.contacts.find(org()).total, before);
  assert.equal(pv.format, "csv");
  assert.equal(pv.noName, 1);
  assert.equal(pv.columns.find((c) => c.head === "E-mail 1 - Value")!.field, "email:work");
  assert.equal(pv.sample[0].name, "Ines Barros");
  const r = C.contacts.importFile(org(), csv, { tag: "Imported" });
  assert.equal(r.added, 1);
  const ines = C.contacts.find(org(), { q: "ines barros" }).people[0];
  assert.deepEqual(ines.emails.map((e) => e.value), ["ines@barros.example", "ines@home.example"]);
  assert.equal(ines.companyName, "Barros Wines");
  assert.equal(ines.addresses[0].city, "Lisbon");
  assert.equal(ines.about, "Met in Porto");
  const tags = new Map(C.contacts.tags(org()).map((t) => [t.id, t.name]));
  assert.deepEqual(ines.tags.map((t) => tags.get(t)).sort(), ["Imported", "Wine"]);
  // Brought in again with "fill": nobody new, and what was missing is filled in.
  const again = C.contacts.importFile(org(), csv.replace("Owner", "Founder").replace("Lisbon,Portugal", "Porto,Portugal"), { twins: "fill" });
  assert.deepEqual([again.added, again.filled], [0, 1]);
  assert.equal(C.contacts.person(org(), ines.id).person.role, "Owner", "what was there stays");
  assert.equal(C.contacts.person(org(), ines.id).person.addresses.length, 2);
});

test("R9 and R10: vCards from phones are read, and Contacts' own vCards and CSVs read back the same", () => {
  const vcf = [
    "BEGIN:VCARD", "VERSION:2.1", "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:M=C3=BCller;J=C3=BCrgen;;;", "TEL;CELL;PREF:+49 30 1234567", "EMAIL;INTERNET;HOME:jm@example.de", "END:VCARD",
    "BEGIN:VCARD", "VERSION:3.0", "FN:Ana Lima", "ORG:Lima Café;Kitchen", "TITLE:Chef", "item1.EMAIL;type=INTERNET;type=WORK:ana@lima.example", "ADR;TYPE=WORK:;;Rua 1\\, loja 2;Recife;PE;50000;Brazil",
    "NOTE:Likes early\\nmeetings", "BDAY:1990-02-03", "CATEGORIES:Supplier,Brazil", "URL:https://linkedin.com/in/ana", "END:VCARD",
    "BEGIN:VCARD", "VERSION:4.0", "EMAIL:noname@x.example", "END:VCARD",
  ].join("\r\n");
  const cards = V.readVcards(vcf);
  assert.equal(cards[0].name, "Jürgen Müller");
  assert.deepEqual(cards[0].phones, [{ label: "mobile", value: "+49 30 1234567" }]);
  assert.equal(cards[1].addresses[0].street, "Rua 1, loja 2");
  assert.equal(cards[1].about, "Likes early\nmeetings");
  assert.equal(cards[1].links[0].label, "linkedin");
  assert.equal(cards[2].name, "noname@x.example", "a card with no name is named by its email");
  const r = C.contacts.importFile(org(), vcf);
  assert.equal(r.added, 3);
  const ana = C.contacts.find(org(), { q: "ana lima" }).people[0];
  assert.equal(ana.department, "Kitchen");
  const card = C.contacts.exportVcard(org(), { ids: [ana.id] });
  assert.match(card, /^BEGIN:VCARD\r\nVERSION:3\.0\r\n/);
  assert.match(card, /ADR;TYPE=WORK:;;Rua 1\\, loja 2;Recife;PE;50000;Brazil/);
  const back = V.readVcards(card)[0];
  assert.deepEqual([back.name, back.company, back.department, back.role, back.birthday, back.about, back.emails[0].value], ["Ana Lima", "Lima Café", "Kitchen", "Chef", "1990-02-03", "Likes early\nmeetings", "ana@lima.example"]);
  assert.deepEqual(back.tags.sort(), ["Brazil", "Supplier"]);
  const csv = C.contacts.exportCsv(org(), { ids: [ana.id] });
  assert.match(csv.split("\r\n")[0], /^Name,Nickname,Job title,Department,Company,Kind,Birthday,Email 1 label,Email 1/);
  // A value a spreadsheet would run is kept as words.
  const evil = C.contacts.addPerson(org(), { name: "=HYPERLINK(1)" });
  assert.match(C.contacts.exportCsv(org(), { ids: [evil.id] }), /'=HYPERLINK/);
});

test("R14: agents find with filters and tag only with the owner's yes", async () => {
  const tool = C.contactsTool(() => ({ id: "ada", name: "Sales Agent" }));
  assert.equal(tool.needsApproval({ action: "tag" } as never), true);
  const run = (input: Record<string, unknown>) => tool.run(input as never, { conversation: { id: "c1" } } as never);
  const p = C.contacts.addPerson(org(), { name: "Agent Found", kind: "partner" });
  assert.match(String(await run({ action: "find", kind: "partner", query: "agent found" })), /Agent Found .*Partner/);
  await run({ action: "tag", person: p.id, tag: "Called" });
  assert.match(String(await run({ action: "find", tag: "called" })), /Agent Found/);
  assert.match(String(await run({ action: "read", person: p.id })), /tags: Called/);
});
