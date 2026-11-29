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
  assert.equal(all.filter((e) => matches(e, "changed")).length, 0, "drafting and connecting by the owner are not the team sending or changing something");
  assert.equal(matches(agent("Sent 7 emails"), "changed"), true);
  assert.equal(matches(you("Sent a note"), "changed"), false, "what the owner does by hand is not counted");
  assert.equal(failed(all[2]), true);
  const now = new Date("2026-11-28T10:00:00");
  const days = byDay(fold([agent("Read the mail", { at: at("2026-11-28T09:00:00") }), agent("Drafted a reply", { at: at("2026-11-27T14:30:00") }), you("Connected Gmail", { at: at("2026-11-27T13:00:00"), kind: "integration" })]), now);
  assert.deepEqual(days.map((d) => [d.day, d.lines.length]), [["Today", 1], ["Yesterday", 2]]);
});

test("the records of one task are one piece of work, with what it came to", async () => {
  const L = await import("../../public/activity-lines.ts");
  const now = new Date("2026-11-29T18:00:00");
  const day = "2026-11-29T";
  const e = (action: string, time: string, more: Record<string, unknown> = {}) => ({ at: new Date(`${day}${time}`).toISOString(), actor: "bk", actorName: "Bookkeeper", kind: "tool", action, task: "t1", ...more });
  const mine = (action: string, time: string, more: Record<string, unknown> = {}) => ({ at: new Date(`${day}${time}`).toISOString(), actor: "owner", actorName: "You", kind: "settings", action, ...more });
  const all = [
    e("Asked for approval: send email", "14:14:00"),
    e("Wrote the file Unpaid March invoices", "14:12:00", { cost: 0.5 }),
    mine("Changed settings", "14:10:00"),
    e("Drafted 7 emails", "14:09:00", { cost: 0.3 }),
    e("Could not open a file", "14:05:00", { ok: false }),
    e("Read 12 emails", "14:03:00", { cost: 1 }),
    mine("Approved a step", "14:02:30", { kind: "approval", task: "t1" }),
  ];
  const got = L.pieces(all as any, now);
  assert.equal(got.length, 3, "the task's five records are one piece, though other things happened in between; the owner's records stay their own");
  assert.deepEqual([got[0].task, got[0].all.length, got[0].failed, Number(got[0].cost.toFixed(2))], ["t1", 5, 1, 1.8]);
  assert.equal(L.tally(got[0]), "5 steps · read 1 time · wrote 1 time · drafted 1 time");
  assert.equal(L.pieceWords(got[0], "Chase the March invoices"), "The Bookkeeper worked on “Chase the March invoices”");
  assert.equal(L.pieceWords(got[1]), "You changed settings");
  const money = (n: number) => "$" + n.toFixed(2);
  assert.deepEqual(L.daySummary(got, money), { lead: "Today: 3 pieces of work, 7 steps, $1.80.", rest: "1 thing did not work." });
  assert.deepEqual(L.daySummary([], money), { lead: "Nothing yet today.", rest: "" });
  // After the failure, three more steps of the same task followed.
  assert.equal(L.carriedOn(all[4] as any, all as any), "Yes: 3 more steps followed in the same task.");
  assert.equal(L.carriedOn(all[0] as any, all as any), "No: nothing followed it in that task.");
  // The owner's yes is found for a step within ten minutes after it, and not for a later one.
  assert.equal(L.approvalFor(all[5] as any, all as any)?.action, "Approved a step");
  assert.equal(L.approvalFor(all[0] as any, all as any), null);
  assert.deepEqual(L.months(new Date(2026, 10, 29)).slice(0, 2), [["2026-11", "November 2026"], ["2026-10", "October 2026"]]);
});
