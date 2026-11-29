// Home and the Inbox in words: the greeting, how things stand, what to try, and what kind of thing is waiting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dayGroup, greeting, homeSummary, inboxSummary, kindOfWaiting, suggestions } from "../../public/home-lines.ts";

const money = (n: number) => "$" + n.toFixed(2);

test("the greeting follows the time of day", () => {
  assert.equal(greeting(8, "Mo"), "Good morning, Mo");
  assert.equal(greeting(14), "Good afternoon");
  assert.equal(greeting(21, "Mo"), "Good evening, Mo");
  assert.equal(greeting(2), "Good evening");
});

test("one sentence says how things stand, with what needs the owner first", () => {
  assert.deepEqual(homeSummary(2, 3, 1.2, money), { lead: "2 things need you.", rest: "Your team is working on 3 things, and has spent $1.20 today." });
  assert.deepEqual(homeSummary(1, 1, 0, money), { lead: "1 thing needs you.", rest: "Your team is working on 1 thing." });
  assert.deepEqual(homeSummary(0, 0, 0.4, money), { lead: "Nothing needs you.", rest: "Your team is free, and spent $0.40 today." });
});

test("suggestions only mention what is set up, and there are never more than four", () => {
  const bare = suggestions({ team: false, mail: false, calendar: false, tasks: false });
  assert.equal(bare.length, 3);
  assert.ok(!bare.some((s) => /team|email|week\?/.test(s)), "nothing about a team, email or a calendar that is not there");
  const full = suggestions({ team: true, mail: true, calendar: true, tasks: true });
  assert.deepEqual(full.slice(0, 3), ["What did my team do yesterday?", "Which emails still need a reply from me?", "What is on this week?"]);
  assert.equal(full.length, 4);
  assert.equal(suggestions({ team: true, mail: false, calendar: false, tasks: false })[0], "What could my team take off my plate?");
});

test("a waiting thing is a decision or something to fix, and its button says what pressing it does", () => {
  assert.deepEqual(kindOfWaiting("approval"), { words: "Needs your yes", tone: "yes", button: "Look and decide" });
  assert.equal(kindOfWaiting("asking").button, "Answer");
  assert.equal(kindOfWaiting("taskreview").words, "Finished work");
  for (const kind of ["failed", "budget", "monthly", "total", "service", "check", "something new"]) assert.deepEqual(kindOfWaiting(kind), { words: "Needs fixing", tone: "fix", button: "Have a look" });
});

test("the Inbox says how much waits and since when; updates are grouped by day", () => {
  const now = new Date(2026, 10, 29, 15);
  assert.deepEqual(inboxSummary(0, null, now), { lead: "Nothing is waiting for you.", rest: "" });
  assert.deepEqual(inboxSummary(3, new Date(2026, 10, 29, 9).toISOString(), now), { lead: "3 things are waiting for you.", rest: "The oldest has waited since this morning." });
  assert.deepEqual(inboxSummary(1, new Date(2026, 10, 27, 9).toISOString(), now), { lead: "1 thing is waiting for you.", rest: "It has waited since 2 days ago." });
  assert.deepEqual([new Date(2026, 10, 29, 1), new Date(2026, 10, 28, 23), new Date(2026, 10, 25), new Date(2026, 10, 1)].map((d) => dayGroup(d.toISOString(), now)), ["Today", "Yesterday", "Earlier this week", "Older"]);
});
