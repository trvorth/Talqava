// Agreeing to the Terms of Use: asked until agreed, saved in the settings, and asked again when the terms change.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { termsLead, termsPoints } from "../../public/app-lines.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talqava-terms-"));
process.env.TALQAVA_DATA_DIR = path.join(dir, "data");
fs.mkdirSync(process.env.TALQAVA_DATA_DIR, { recursive: true }); // as the server makes it on start
process.env.TALQAVA_TERMS_RECORD_URL = "off"; // nothing leaves the test unless a test asks
const T = await import("../../src/local/terms.ts");
const { getConfig, saveConfig } = await import("../../src/local/store.ts");
const oldFile = path.join(process.env.TALQAVA_DATA_DIR, "terms-agreed.json");

test("the date comes from the terms themselves", () => {
  assert.match(T.termsEffective(), /^\d{1,2} [A-Z][a-z]+ \d{4}$/);
});

test("nothing is agreed until the owner agrees; then it is saved in the settings with who and when", () => {
  assert.deepEqual(T.termsStatus(), { effective: T.termsEffective(), accepted: false, changed: false, agreedAt: null, agreedBy: null, recorded: false });
  const now = T.agreeToTerms("Mo");
  assert.equal(now.accepted, true);
  assert.equal(now.changed, false);
  assert.equal(now.agreedBy, "Mo");
  const kept = getConfig().termsAgreed!;
  assert.equal(kept.by, "Mo");
  assert.equal(kept.effective, T.termsEffective());
  assert.ok(!Number.isNaN(Date.parse(kept.at)));
  assert.equal(T.termsStatus().accepted, true, "still agreed when asked again");
});

test("an agreement kept in the older file is moved into the settings", () => {
  saveConfig({ termsAgreed: undefined });
  fs.mkdirSync(path.dirname(oldFile), { recursive: true });
  fs.writeFileSync(oldFile, JSON.stringify({ effective: T.termsEffective(), at: "2026-11-29T18:00:00.000Z", by: "Mo" }));
  assert.equal(T.termsStatus().accepted, true);
  assert.equal(getConfig().termsAgreed?.at, "2026-11-29T18:00:00.000Z");
  assert.equal(fs.existsSync(oldFile), false);
});

test("when the terms carry a newer date, the owner is asked again and told they changed", () => {
  saveConfig({ termsAgreed: { effective: "1 January 2020", at: "2020-01-01T00:00:00.000Z", by: "Mo" } });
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

test("the record sent holds only a random number, the terms' date, when, and the version", async () => {
  T.agreeToTerms("Mo Example"); // sending is off here, so the record waits
  process.env.TALQAVA_TERMS_RECORD_URL = "https://example.test/v1";
  try {
    const sent: any[] = [];
    let up = false;
    const post = (async (url: string, init: any) => {
      sent.push({ url, headers: init.headers, body: JSON.parse(JSON.parse(init.body).body) });
      if (!up) return new Response("{}", { status: 503 });
      return new Response(JSON.stringify({ status: "completed", responseStatusCode: 201, responseBody: "{}" }), { status: 201 });
    }) as unknown as typeof fetch;
    // Offline or the service down: the agreement still counts here, and the record waits.
    assert.equal(await T.sendTermsRecord(post), false);
    assert.equal(T.termsStatus().accepted, true);
    assert.equal(T.termsStatus().recorded, false);
    // Tried again later, it goes, and is not sent a second time.
    up = true;
    assert.equal(await T.sendTermsRecord(post), true);
    assert.equal(T.termsStatus().recorded, true);
    assert.equal(await T.sendTermsRecord(post), true);
    assert.equal(sent.length, 2);
    const body = sent[1].body;
    assert.deepEqual(Object.keys(body).sort(), ["agreedAt", "appVersion", "installId", "termsEffective"]);
    assert.match(body.installId, /^[0-9a-f-]{36}$/);
    assert.equal(body.termsEffective, T.termsEffective());
    assert.equal(sent[1].url, "https://example.test/v1/functions/terms/executions");
    assert.equal(sent[1].headers.cookie, undefined, "no account, so no session goes with it");
    assert.doesNotMatch(JSON.stringify(body), /Mo Example/, "no name is sent");
    assert.equal(body.installId, T.installId(), "the same number each time");

    // Once signed in, the same record goes again with the session, so the service files it under the account.
    process.env.TALQAVA_ACCOUNT_URL = "https://example.test/v1";
    saveConfig({ account: { token: "session-secret", email: "mo@example.com", signedInAt: new Date().toISOString() } });
    assert.equal(await T.linkTermsRecord(post), true);
    assert.equal(sent.length, 3);
    assert.match(sent[2].headers.cookie, /^a_session_6b0c9eb9003662dc21cf=session-secret$/);
    assert.deepEqual(sent[2].body, body, "still nothing about the person in the record itself");
    process.env.TALQAVA_ACCOUNT_URL = "https://elsewhere.test/v1";
    await T.linkTermsRecord(post);
    assert.equal(sent.at(-1).headers.cookie, undefined, "the session never goes to another address");
    saveConfig({ account: undefined });
    assert.equal(await T.linkTermsRecord(post), false, "not without an account");
  } finally {
    delete process.env.TALQAVA_ACCOUNT_URL;
    process.env.TALQAVA_TERMS_RECORD_URL = "off";
  }
});
