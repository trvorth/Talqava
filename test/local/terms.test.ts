// Agreeing to the Terms of Use: asked until agreed, remembered on this computer, and asked again when the terms change.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { termsLead, termsPoints } from "../../public/app-lines.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talqava-terms-"));
process.env.TALQAVA_DATA_DIR = path.join(dir, "data");
const T = await import("../../src/local/terms.ts");
const file = path.join(process.env.TALQAVA_DATA_DIR, "terms-agreed.json");

test("the date comes from the terms themselves", () => {
  assert.match(T.termsEffective(), /^\d{1,2} [A-Z][a-z]+ \d{4}$/);
});

test("nothing is agreed until the owner agrees; then it is remembered with who and when", () => {
  assert.deepEqual(T.termsStatus(), { effective: T.termsEffective(), accepted: false, changed: false, agreedAt: null });
  const now = T.agreeToTerms("Mo");
  assert.equal(now.accepted, true);
  assert.equal(now.changed, false);
  const kept = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(kept.by, "Mo");
  assert.equal(kept.effective, T.termsEffective());
  assert.equal(T.termsStatus().accepted, true, "still agreed when asked again");
});

test("when the terms carry a newer date, the owner is asked again and told they changed", () => {
  fs.writeFileSync(file, JSON.stringify({ effective: "1 January 2020", at: "2020-01-01T00:00:00.000Z", by: "Mo" }));
  const now = T.termsStatus();
  assert.equal(now.accepted, false);
  assert.equal(now.changed, true);
  assert.equal(T.agreeToTerms("Mo").accepted, true);
});

test("the screen says the main points plainly, and what is different when the terms changed", () => {
  const points = termsPoints().join(" ");
  for (const needed of [/no warranty/, /no promise of support/, /your own AI and service costs/, /responsible for what your agents do/, /backups/]) assert.match(points, needed);
  assert.match(termsLead({}), /agreeing to its terms/);
  assert.match(termsLead({ changed: true, effective: "29 November 2026" }), /updated on 29 November 2026/);
});
