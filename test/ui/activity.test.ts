// The Activity log as lines a person can read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { byDay, dayLabel, failed, fold, isTechnical, lineWords, matches, plainDetail, sentence } from "../../public/activity-lines.ts";
import type { Entry } from "../../public/activity-lines.ts";

const at = (iso: string) => new Date(iso).toISOString();
const you = (action: string, more: Partial<Entry> = {}): Entry => ({ at: at("2026-11-27T13:37:00"), actor: "owner", actorName: "You", kind: "contacts", action, ...more });
const agent = (action: string, more: Partial<Entry> = {}): Entry => ({ at: at("2026-11-27T14:30:00"), actor: "tally", actorName: "Bookkeeper", kind: "tool", action, ...more });

test("the app's own technical records are told apart from what was done", () => {
  assert.equal(isTechnical(you('POST contacts / people', { kind: "other", detail: '{"name":"Ava Lin"}' })), true);
  assert.equal(isTechnical(you("PATCH settings", { kind: "settings" })), true);
  assert.equal(isTechnical(you("Added Ava Lin to Contacts")), false);
  // A word that only looks like a method is an ordinary action.
  assert.equal(isTechnical(you("Posted the weekly update", { kind: "task" })), false);
});

test("a record is said as a sentence: who did what", () => {
  assert.equal(sentence(you("Added Ava Lin to Contacts")), "You added Ava Lin to Contacts");
  assert.equal(sentence(you("Wrote a note about Dana Reyes")), "You wrote a note about Dana Reyes");
  assert.equal(sentence(agent("Drafted a reply to Sam Ortiz")), "The Bookkeeper drafted a reply to Sam Ortiz");
  assert.equal(sentence(agent("Sent the weekly supplier check", { actorName: "Your assistant" })), "Your assistant sent the weekly supplier check");
  // What already reads as a sentence, and what the app itself noted, is left as it is.
  assert.equal(sentence({ ...you("Gmail stopped accepting its key"), actor: "system", actorName: "Gmail" }), "Gmail stopped accepting its key");
  assert.equal(sentence(you("A sign-in was refused")), "A sign-in was refused");
});

test("the detail under a line is words, never the app's own data", () => {
  assert.equal(plainDetail(you("Connected Gmail", { detail: "dana@reyesbakery.example" })), "dana@reyesbakery.example");
  assert.equal(plainDetail(you("Changed settings", { detail: 'labs · {"labs":[]}' })), "");
  assert.equal(plainDetail(you("POST contacts", { detail: '{"name":"Ava Lin"}' })), "");
  assert.ok(plainDetail(you("x", { detail: "a".repeat(400) })).length <= 141);
});

test("days are named the way a person would name them", () => {
  const now = new Date("2026-11-27T15:00:00"); // a Friday
  assert.equal(dayLabel(at("2026-11-27T00:05:00"), now), "Today");
  assert.equal(dayLabel(at("2026-11-26T23:55:00"), now), "Yesterday");
  assert.equal(dayLabel(at("2026-11-24T09:00:00"), now), "Tuesday");
  assert.equal(dayLabel(at("2026-11-12T09:00:00"), now), "12 November");
  assert.equal(dayLabel(at("2025-11-12T09:00:00"), now), "12 November 2025");
});

test("the same thing done several times in a row is one line, and a failure always keeps its own", () => {
  const t = (s: number) => at(`2026-11-27T13:37:${String(s).padStart(2, "0")}`);
  const lines = fold([
    you("Added Ava Lin to Contacts", { at: t(30) }),
    you("Added Sam Ortiz to Contacts", { at: t(20), cost: 0 }),
    you("Added Dana Reyes to Contacts", { at: t(10) }),
    you("Wrote a note about Dana Reyes", { at: t(5) }),
    agent("Read 14 emails", { at: at("2026-11-27T13:30:00"), cost: 0.03 }),
    agent("Read the price list", { at: at("2026-11-27T13:29:30"), cost: 0.01 }),
    agent("Read a page", { at: at("2026-11-27T13:29:00"), ok: false }),
    agent("Read another page", { at: at("2026-11-27T13:10:00") }),
  ]);
  assert.deepEqual(lines.map((l) => l.all.length), [3, 1, 2, 1, 1]);
  assert.equal(lineWords(lines[0]), "You added Ava Lin to Contacts, and 2 more like it");
  assert.equal(lineWords(lines[1]), "You wrote a note about Dana Reyes");
  assert.equal(lines[2].cost, 0.04);
  assert.equal(lines[3].failed, true, "the one that failed stands alone");
  // Twenty minutes later is another line, though it is the same kind of thing.
  assert.equal(lines[4].all.length, 1);
});

test("the list can be narrowed five ways, and is set out under its days", () => {
  const all = [agent("Drafted a reply", { cost: 0.04 }), you("Connected Gmail", { kind: "integration" }), agent("Could not finish", { ok: false, kind: "task" }), { ...you("Started the app"), actor: "system" }];
  assert.equal(all.filter((e) => matches(e, "all")).length, 4);
  assert.equal(all.filter((e) => matches(e, "agents")).length, 2);
  assert.equal(all.filter((e) => matches(e, "you")).length, 1);
  assert.equal(all.filter((e) => matches(e, "failed")).length, 1);
  assert.equal(all.filter((e) => matches(e, "cost")).length, 1);
  assert.equal(failed(all[2]), true);
  const now = new Date("2026-11-28T10:00:00");
  const days = byDay(fold([agent("Read the mail", { at: at("2026-11-28T09:00:00") }), agent("Drafted a reply", { at: at("2026-11-27T14:30:00") }), you("Connected Gmail", { at: at("2026-11-27T13:00:00"), kind: "integration" })]), now);
  assert.deepEqual(days.map((d) => [d.day, d.lines.length]), [["Today", 1], ["Yesterday", 2]]);
});
