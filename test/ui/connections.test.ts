// Connections in words: how things stand, what the team did with a connection, and what to connect by what is wanted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { connSummary, useLine, wants } from "../../public/conn-lines.ts";

const now = new Date("2026-11-29T12:00:00Z");
const ago = () => "12 days ago";

test("one sentence says how many connections there are and whether any needs the owner", () => {
  assert.deepEqual(connSummary(3, 1, true), { lead: "4 connections. 1 needs you.", rest: "Your team uses these, and never sees your passwords." });
  assert.deepEqual(connSummary(3, 0, true), { lead: "4 connections.", rest: "All working. Your team uses these, and never sees your passwords." });
  assert.deepEqual(connSummary(0, 0, true), { lead: "1 connection.", rest: "All working. Your team uses these, and never sees your passwords." });
  assert.equal(connSummary(2, 0, false).lead, "2 connections. Your team has no AI model yet.");
  assert.equal(connSummary(0, 0, false).lead, "Nothing is connected yet.");
});

test("a connection says who used it this week and what the team may do with it", () => {
  const users = [
    { name: "Bookkeeper", at: "2026-11-28T10:00:00Z" },
    { name: "Your assistant", at: "2026-11-25T10:00:00Z" },
    { name: "Sales Lead", at: "2026-11-01T10:00:00Z" },
  ];
  assert.equal(useLine(users, "ask", ago, now), "Used this week by Bookkeeper and your assistant · asks before each change");
  assert.equal(useLine([users[2]], "read", ago, now), "Last used 12 days ago · may only read");
  assert.equal(useLine(undefined, "auto", ago, now), "Not used yet · changes without asking");
  assert.equal(useLine([], undefined, ago, now), "Not used yet");
  const many = ["A", "B", "C", "D"].map((name) => ({ name, at: "2026-11-28T10:00:00Z" }));
  assert.equal(useLine(many, "ask", ago, now), "Used this week by A, B and 2 more · asks before each change");
});

test("what to connect is offered by what the owner wants, leaving out what a connection already covers", () => {
  const offered = ["service:gmail", "service:outlook", "service:googlecalendar", "service:googledrive", "service:slack", "wordpress", "telegram"];
  const all = wants(offered, []);
  assert.deepEqual(all.map((w) => w.title), ["Read and draft email", "See your calendar", "Read your files", "Post to your team chat", "Update your website", "Reach you on your phone"]);
  assert.deepEqual(all[2].ids, ["service:googledrive"], "only the services on offer are shown");
  // Gmail connected: email is covered. Outlook is still offered for the calendar.
  const some = wants(offered.filter((id) => id !== "service:gmail"), ["service:gmail"]);
  assert.deepEqual(some.map((w) => w.title).slice(0, 2), ["See your calendar", "Read your files"]);
  assert.deepEqual(wants([], []), []);
});
