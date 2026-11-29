// Apps and Files in words: how many files there are, what happened in an app lately, and what a file is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { catalogueLine, contactsNews, contactsSummary, fileSort, fileWords, filesNews, filesSummary, madeBy } from "../../public/app-lines.ts";
import type { FileLine, PersonLine } from "../../public/app-lines.ts";

const now = new Date("2026-11-29T12:00:00Z");
const ago = (iso: string) => (iso.startsWith("2026-11-28") ? "yesterday" : iso.startsWith("2026-11-29") ? "today" : "a while ago");

test("Files says how many there are, and whether a change waits for the owner", () => {
  assert.deepEqual(filesSummary(12, 1), { lead: "12 files.", rest: "1 has a change from your team waiting for you. Everything stays on this computer." });
  assert.deepEqual(filesSummary(1, 0), { lead: "1 file.", rest: "Everything stays on this computer." });
  assert.equal(filesSummary(0, 0).lead, "No files yet.");
});

const files: FileLine[] = [
  { title: "Unpaid March invoices", kind: "doc", when: "2026-11-28T10:00:00Z", by: "Bookkeeper" },
  { title: "Lease renewal letter.pdf", kind: "file", when: "2026-11-10T10:00:00Z" },
  { title: "Sales 2026.xlsx", kind: "file", when: "2026-11-01T10:00:00Z" },
  { title: "Spring menu", kind: "note", when: "2026-11-20T10:00:00Z", by: "You" },
];

test("a file says where it came from and who changed it, and has the picture for its sort", () => {
  assert.deepEqual(files.map(fileSort), ["writing", "pdf", "numbers", "writing"]);
  assert.equal(fileSort({ title: "logo.PNG", kind: "file", when: "" }), "picture");
  assert.equal(fileWords(files[0], ago), "Written here · Bookkeeper changed it yesterday");
  assert.equal(fileWords(files[1], ago), "From your computer · added a while ago");
  assert.equal(fileWords(files[3], ago), "Written here · you changed it a while ago");
});

test("the Apps page says what happened in each app lately", () => {
  assert.deepEqual(filesNews(files, 1, ago, now), ["4 files. 1 changed this week.", "Bookkeeper changed “Unpaid March invoices” yesterday.", "1 suggested change is waiting for you."]);
  assert.deepEqual(filesNews([], 0, ago, now), ["Nothing here yet."]);
  const people: PersonLine[] = [
    { name: "Ava Lin", createdAt: "2026-11-29T08:00:00Z" },
    { name: "Dana Reyes", createdAt: "2026-10-01T08:00:00Z", lastTouch: "2026-11-29T09:00:00Z", notes: 2 },
    { name: "Sam Ortiz", createdAt: "2026-10-01T08:00:00Z" },
  ];
  assert.deepEqual(contactsSummary(people, 2, now), { lead: "3 people at 2 companies.", rest: "1 was added this week." });
  assert.deepEqual(contactsNews(people, 2, ago, now), ["3 people at 2 companies.", "Last note: Dana Reyes, today.", "1 was added this week."]);
  assert.deepEqual(contactsNews([], 0, ago, now), ["Nobody here yet."]);
});

test("the catalogue says how many agents it has, who made each, and when the list is an old copy", () => {
  assert.equal(catalogueLine({ listings: [] }), "The catalogue has no agents yet.");
  assert.equal(catalogueLine({ listings: [1] }), "1 agent, free. Each one was tested before it was listed.");
  assert.equal(catalogueLine({ listings: [1, 2, 3] }), "3 agents, free. Each one was tested before it was listed.");
  assert.equal(catalogueLine({ listings: [1, 2], kept: true }), "2 agents, free. GitHub could not be reached, so this is the list from last time.");
  assert.equal(madeBy({ madeByTalqava: true, by: "Talqava" }), "Made by Talqava");
  assert.equal(madeBy({ madeByTalqava: false, by: "Dana Reyes" }), "Shared by Dana Reyes");
  assert.equal(madeBy({}), "Shared by someone");
});
