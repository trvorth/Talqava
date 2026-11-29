// How the screens say things: times, money and what an agent did. These are the first tests of the screens' own code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ago, basename, costWords, dueWords, importWords, money, ordinal, plainStep } from "../../public/words.ts";

test("a time is said the way a person would say it", () => {
  const now = new Date("2026-11-27T15:00:00"); // a Friday
  const at = (iso: string) => ago(new Date(iso).toISOString(), now);
  assert.equal(ago(null), "");
  assert.equal(at("2026-11-27T14:59:50"), "just now");
  assert.equal(at("2026-11-27T14:59:00"), "1 minute ago");
  assert.equal(at("2026-11-27T14:50:00"), "10 minutes ago");
  assert.equal(at("2026-11-27T12:00:00"), "3 hours ago");
  assert.equal(at("2026-11-26T23:00:00"), "yesterday");
  assert.equal(at("2026-11-24T09:00:00"), "on Tuesday");
  assert.equal(at("2026-11-12T09:00:00"), "12 Nov");
  assert.equal(at("2025-11-12T09:00:00"), "12 Nov 2025");
});

test("money has two places, and a third only below one cent", () => {
  assert.equal(money(0), "$0.00");
  assert.equal(money(0.04), "$0.04");
  assert.equal(money(0.004), "$0.004");
  assert.equal(money(12.5), "$12.50");
});

test("what repeating work costs is said in a sentence", () => {
  assert.equal(costWords(null), "Free: uses no AI model");
  assert.equal(costWords({ from: "free", perRun: 0, perMonth: 4 }, { short: true }), "Free");
  assert.match(costWords({ from: "unknown", perRun: null, perMonth: 4 }), /not known/);
  assert.equal(costWords({ from: "history", perRun: 0.05, perMonth: 20 }), "About $0.05 each time, about $1.00 a month (from its past runs)");
  assert.equal(costWords({ from: "estimate", perRun: 0.05, perMonth: 20 }, { short: true }), "about $1.00 a month");
});

test("a due day says how far away it is", () => {
  const now = Date.parse("2026-03-01T12:00:00");
  assert.equal(dueWords(null, now), "");
  assert.equal(dueWords("2026-03-01", now), "Due today");
  assert.match(dueWords("2026-03-13", now), /^Due .*, in 12 days$/);
  assert.match(dueWords("2026-03-02", now), /in 1 day$/);
  assert.match(dueWords("2026-02-26", now), /^3 days overdue \(/);
});

test("a place in the queue, and a file's own name", () => {
  assert.deepEqual([1, 2, 3, 4, 12, 13, 22].map(ordinal), ["Next", "2nd in queue", "3rd in queue", "4th in queue", "12th in queue", "13th in queue", "22nd in queue"]);
  assert.equal(basename("/Users/me/Documents/prices.xlsx"), "prices.xlsx");
});

test("a step of the work is said in plain words, never as a command or a full address", () => {
  assert.equal(plainStep("bash", { command: "rm -rf build && npm ci" }), "Ran a command on this computer");
  assert.equal(plainStep("str_replace_based_edit_tool", { command: "create", path: "/tmp/work/report.md" }), "Wrote report.md");
  assert.equal(plainStep("web_fetch", { url: "https://www.example.com/a/very/long/path?x=1" }), "Read a page on example.com");
  assert.equal(plainStep("http_request", { method: "POST", url: "https://api.example.com/v1/orders" }), "Sent data to api.example.com");
  assert.equal(plainStep("web_search", { query: "wholesale bakeries near Leeds" }), "Searched the web for “wholesale bakeries near Leeds”");
  assert.equal(plainStep("contacts", { action: "add", name: "Dana Reyes" }), "Added Dana Reyes to Contacts");
  assert.equal(plainStep("contacts", { action: "find" }), "Looked in Contacts");
  assert.equal(plainStep("gmail__send_message"), "Gmail: send message");
  assert.equal(plainStep("team_memory"), "Used team memory");
  // Nothing an agent typed is ever shown whole.
  assert.ok(!plainStep("bash", { command: "curl https://secret.example/token" }).includes("secret"));
});

test("bringing in a list says how many came in and why any were left out", () => {
  assert.equal(importWords({ added: 12 }), "12 added.");
  assert.equal(importWords({ added: 3, noName: 1, already: 2 }), "3 added; left out: 1 had no name, 2 were already here.");
  assert.equal(importWords({ added: 1, badEmail: 1 }), "1 added. 1 email address did not look right and was left blank.");
});

test("a time is said the way a person would, and a name with no picture gets two letters", async () => {
  const { when, initials } = await import("../../public/words.ts");
  const now = new Date(2026, 10, 29, 12);
  assert.equal(when(null), "never");
  assert.match(when(new Date(2026, 10, 29, 8, 0).toISOString(), now), /^today, 8:00\s?am$/i);
  assert.match(when(new Date(2026, 10, 30, 8, 0).toISOString(), now), /^tomorrow, 8:00\s?am$/i);
  assert.match(when(new Date(2026, 11, 7, 17, 30).toISOString(), now), /^Mon,? 7 Dec, 5:30\s?pm$/i);
  assert.match(when(new Date(2027, 0, 4, 9, 0).toISOString(), now), /2027/);
  assert.deepEqual(["Gmail", "Google Calendar", "Google Drive", "Outlook (Microsoft 365)", ""].map(initials), ["Gm", "GC", "GD", "Ou", "?"]);
});
