// Usage as an answer: what was spent, whether that is fine, and where it went.
import { test } from "node:test";
import assert from "node:assert/strict";
import { byKind, costliest, headline, kindOf, pace, paceWords, share, standing, within } from "../../public/usage-lines.ts";
import type { Month, Spent } from "../../public/usage-lines.ts";

const money = (n: number) => "$" + n.toFixed(2);
const november: Month = { name: "November", days: 30, reached: 10, over: false };
const october: Month = { name: "October", days: 31, reached: 31, over: true };

test("the pace says what the month is likely to come to, and a month that is over says what it came to", () => {
  assert.equal(pace(6, november), 18);
  assert.equal(pace(6, october), 6);
  assert.equal(paceWords(6, november, money), "At this pace, about $18.00 by the end of the month.");
  assert.equal(paceWords(0, november, money), "Nothing spent yet this month.");
  assert.equal(paceWords(6, october, money), "That was October as a whole.");
});

test("the headline names the amount's month and limit, or says there is no limit", () => {
  assert.equal(headline(12.4, 50, november, money), "spent so far in November, of your $50.00 limit");
  assert.equal(headline(3.1, null, november, money), "spent so far in November. You have not set a limit.");
  assert.equal(headline(40, 50, october, money), "spent in October, of your $50.00 limit");
});

test("how the spending stands against the limit is said in a few words", () => {
  assert.equal(standing(5, null, november), null, "with no limit there is nothing to stand against");
  assert.deepEqual(standing(6, 50, november), { tone: "ok", words: "Well within your limit" });
  // Ten days in at $20 is $60 by month end: over a $50 limit before the month is out.
  assert.equal(standing(20, 50, november)?.tone, "warn");
  assert.match(standing(20, 50, november)!.words, /On course to reach your limit/);
  assert.equal(standing(42, 50, october)?.words, "Close to your limit");
  assert.equal(standing(50, 50, november)?.tone, "bad");
});

test("spending is split by what it was on, and the costliest things are named", () => {
  const all: Spent[] = [
    { id: "a", kind: "task", title: "Chase the March invoices", updatedAt: "2026-11-14T10:00:00Z", cost: 1.84 },
    { id: "b", kind: "chat", title: "Weekly supplier check", updatedAt: "2026-11-20T09:00:00Z", cost: 1.52, scheduled: true },
    { id: "c", kind: "chat", title: "Check our price list", updatedAt: "2026-11-09T09:00:00Z", cost: 0.04 },
    { id: "d", kind: "task", title: "Free work", updatedAt: "2026-11-10T09:00:00Z", cost: 0 },
    { id: "e", kind: "task", title: "Last month", updatedAt: "2026-10-28T09:00:00Z", cost: 9 },
  ];
  assert.deepEqual(all.map(kindOf), ["task", "repeating", "home", "task", "task"]);
  const mine = within(all, "2026-11-01", "2026-11-30");
  assert.deepEqual(mine.map((s) => s.id), ["a", "b", "c"], "only this month, and only what cost something");
  assert.deepEqual(byKind(mine).map((k) => [k.words, k.cost]), [["Tasks you gave", 1.84], ["Repeating work", 1.52], ["Things you asked on Home", 0.04]]);
  assert.deepEqual(costliest(mine, 2).map((s) => s.title), ["Chase the March invoices", "Weekly supplier check"]);
  assert.equal(share(1.52, 1.84), 83);
  assert.equal(share(0.001, 100), 2, "a bar is never too thin to see");
});

test("this month is compared with the last, and the biggest spender is named", async () => {
  const { compare, cheaperSaving, limitState } = await import("../../public/usage-lines.ts");
  // Ten days in at $6 is $18 by month end; October came to $9.
  assert.equal(compare(6, november, { name: "October", total: 9 }, "Bookkeeper", money), "$9.00 more than October ($9.00). The most went to Bookkeeper.");
  assert.equal(compare(3, november, { name: "October", total: 9.2 }, undefined, money), "About the same as October ($9.20).");
  assert.equal(compare(4, october, { name: "September", total: 9 }, "Sales lead", money), "$5.00 less than September ($9.00). The most went to Sales lead.");
  assert.equal(compare(6, november, null, "Bookkeeper", money), "The most went to Bookkeeper.");
  assert.equal(compare(0, november, null, "Bookkeeper", money), "");
});

test("a saving is only suggested when the owner's own figures support it", async () => {
  const { cheaperSaving, limitState } = await import("../../public/usage-lines.ts");
  const who = [{ name: "Bookkeeper", cost: 6 }, { name: "Assistant", cost: 3 }, { name: "Sales Lead", cost: 2 }];
  assert.equal(cheaperSaving(who, ["Assistant", "sales lead"], "off"), 3, "half of what the agents who do their own part spent");
  assert.equal(cheaperSaving(who, ["Assistant", "Sales Lead"], "balanced"), null, "already on");
  assert.equal(cheaperSaving([{ name: "Bookkeeper", cost: 0.6 }], [], undefined), null, "too little to be worth changing");
  assert.deepEqual(limitState(20.4, 25), { words: "82% used", tone: "warn", share: 82 });
  assert.deepEqual(limitState(25, 25), { words: "Reached: it starts no new work", tone: "bad", share: 100 });
  assert.deepEqual(limitState(3, 25), { words: "12% used", tone: "ok", share: 12 });
  assert.deepEqual(limitState(3, null), { words: "No limit", tone: "ok", share: 0 });
});
