// Tasks and the team in words: the summaries, who suits a task, how far a task has got, and its due day.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dueWords, pickWho, progress, stems, tasksSummary, teamSummary, track, usualCost, usualSteps } from "../../public/task-lines.ts";
import type { Person } from "../../public/task-lines.ts";

const money = (n: number) => "$" + n.toFixed(2);

test("one sentence says where the tasks and the team stand", () => {
  assert.deepEqual(tasksSummary(2, 3, 5), { lead: "2 need you.", rest: "3 are being worked on, and 5 were done this week." });
  assert.deepEqual(tasksSummary(1, 1, 1), { lead: "1 needs you.", rest: "1 is being worked on, and 1 was done this week." });
  assert.deepEqual(tasksSummary(0, 0, 0), { lead: "Nothing needs you.", rest: "Nothing is being worked on." });
  assert.deepEqual(teamSummary(5, 2, 1, 2), { lead: "5 people.", rest: "2 are working, 1 is waiting for you and 2 are free." });
  assert.deepEqual(teamSummary(1, 0, 0, 1), { lead: "1 person.", rest: "1 is free." });
});

const people: Person[] = [
  { id: "fa", title: "Finance Analyst", department: "Finance", about: "Reads the accounts and writes cash-flow summaries.", busy: 1, lead: true },
  { id: "bk", title: "Bookkeeper", department: "Finance", about: "Keeps invoices and receipts in order and chases late payments.", busy: 1 },
  { id: "sl", title: "Sales Lead", department: "Sales", about: "Answers enquiries and keeps the price list.", busy: 0, lead: true },
];

test("a task goes to whoever's job mentions it, and the reason is said", () => {
  assert.deepEqual(stems("Chasing the unpaid invoices"), ["chas", "unpaid", "invoic"]);
  const invoice = pickWho("Send a reminder to everyone whose invoice from March is still unpaid", people)!;
  assert.equal(invoice.id, "bk");
  assert.equal(invoice.why, "Its job covers invoice. It has 1 task ahead of this one.");
  assert.equal(pickWho("Update the sales price list for January", people)!.id, "sl", "a word in the title or department counts most");
  // Nobody's job mentions it: it goes to the lead with the least to do, and the reason says so.
  const other = pickWho("Book a table for lunch", people)!;
  assert.equal(other.id, "sl");
  assert.match(other.why, /Nobody's job mentions this, so it goes to a lead, who can hand it on\. It is free now\./);
  assert.equal(pickWho("anything", []), null);
});

test("how far a task has got is an estimate, and says so", () => {
  assert.equal(usualSteps([4, 9, 12]), 9);
  assert.equal(usualSteps([4, 9]), null, "two tasks are too few to go by");
  assert.deepEqual(progress(6, 9, { total: 0, open: 0 }), { share: 67, words: "step 6 of about 9" });
  assert.deepEqual(progress(6, null, { total: 0, open: 0 }), { share: null, words: "step 6" });
  assert.deepEqual(progress(14, 9, { total: 0, open: 0 }), { share: 92, words: "step 14, longer than its usual 9" });
  assert.deepEqual(progress(3, 9, { total: 3, open: 2 }), { share: 33, words: "waiting on 2 parts from the team" });
  assert.deepEqual(progress(0, 9, { total: 0, open: 0 }), { share: 0, words: "just started" });
});

test("the line from asked to done shows where a task stands", () => {
  assert.deepEqual(track("review", "Bookkeeper").map((s) => s.at), ["was", "was", "now", "ahead"]);
  assert.deepEqual(track("review", "Bookkeeper").map((s) => s.words), ["You asked", "Bookkeeper worked", "Your review", "Done"]);
  assert.deepEqual(track("working", "Bookkeeper").map((s) => s.at), ["was", "now", "ahead", "ahead"]);
  assert.deepEqual(track("todo", "Bookkeeper").map((s) => s.at), ["was", "ahead", "ahead", "ahead"]);
  assert.deepEqual(track("done", "Bookkeeper").map((s) => s.at), ["was", "was", "was", "was"]);
  assert.equal(track("blocked", "Bookkeeper")[1].words, "Bookkeeper is stuck");
  // Work one agent handed another has no review by the owner.
  assert.deepEqual(track("working", "Bookkeeper", false).map((s) => s.words), ["You asked", "Bookkeeper is working", "Done"]);
});

test("what a task usually costs needs three finished tasks to go by", () => {
  assert.equal(usualCost([1, 2], money), null);
  assert.equal(usualCost([0.5, 1, 1.5, 2, 0], money), "Usually $0.50 to $2.00, from its last 4 tasks.");
  assert.equal(usualCost([1, 1, 1], money), "Usually about $1.00, from its last 3 tasks.");
});

test("a due day is said the way a person would", () => {
  assert.equal(dueWords(null, "2026-11-29"), null);
  assert.deepEqual(dueWords("2026-11-29", "2026-11-29"), { words: "Due today", late: false });
  assert.deepEqual(dueWords("2026-11-30", "2026-11-29"), { words: "Due tomorrow", late: false });
  assert.deepEqual(dueWords("2026-12-04", "2026-11-29"), { words: "Due Friday", late: false });
  assert.deepEqual(dueWords("2026-12-20", "2026-11-29"), { words: "Due 20 December", late: false });
  assert.deepEqual(dueWords("2026-11-27", "2026-11-29"), { words: "Was due 2 days ago", late: true });
});
