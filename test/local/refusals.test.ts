// How the web server says no: the owner's mistakes are theirs to fix, Talqava's own faults are ours.
import { test } from "node:test";
import assert from "node:assert/strict";
import { HttpError, refused } from "../../src/local/refusals.ts";

test("a refusal written for the owner goes back as their mistake, in its own words", () => {
  const r = refused(new Error("Give the person's name."));
  assert.equal(r.status, 400);
  assert.equal(r.message, "Give the person's name.");
  // A refusal that already has its status keeps it.
  assert.equal(refused(new HttpError(403, "Not allowed.")).status, 403);
});

test("a fault in Talqava's own code is logged and owned, never shown as the owner's mistake or as a line of code", () => {
  const said: unknown[][] = [];
  const log = console.error;
  console.error = (...words: unknown[]) => void said.push(words);
  try {
    let fault: unknown;
    try {
      (null as unknown as { name: string }).name;
    } catch (err) {
      fault = err;
    }
    const r = refused(fault);
    assert.equal(r.status, 500);
    assert.doesNotMatch(r.message, /Cannot read|undefined|null/);
    assert.match(r.message, /not with what you did/);
    assert.equal(said.length, 1, "the fault is written to the log once");
    assert.equal(refused(new RangeError("Invalid time value")).status, 500);
  } finally {
    console.error = log;
  }
});
