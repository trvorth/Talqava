// A brake on guessing the one password.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rightTry, tooManyTries, wrongTry } from "../../src/local/signin-limit.ts";

test("ten wrong passwords in a minute pause sign-in; a minute later, or after a right one, it is open again", () => {
  const t = 1_000_000;
  for (let i = 0; i < 9; i++) wrongTry(t + i);
  assert.equal(tooManyTries(t + 10), false, "nine is not yet too many");
  wrongTry(t + 10);
  assert.equal(tooManyTries(t + 11), true);
  assert.equal(tooManyTries(t + 59_000), true);
  assert.equal(tooManyTries(t + 61_000), false, "the minute has passed");
  for (let i = 0; i < 10; i++) wrongTry(t + 70_000 + i);
  assert.equal(tooManyTries(t + 70_100), true);
  rightTry();
  assert.equal(tooManyTries(t + 70_200), false);
});

test("wrong passwords from one address do not stop anyone else signing in", () => {
  const t = 2_000_000;
  for (let i = 0; i < 10; i++) wrongTry(t + i, "203.0.113.9");
  assert.equal(tooManyTries(t + 20, "203.0.113.9"), true);
  assert.equal(tooManyTries(t + 20, "198.51.100.4"), false);
});
