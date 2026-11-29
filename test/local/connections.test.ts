// Connections: a task that needs a service that is not connected is caught before it starts, and a service
// Talqava does not offer can be asked for.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.TALQAVA_DATA_DIR = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "talqava-connections-")), "data");
let P: typeof import("../../src/local/preflight.ts");
let crew: typeof import("../../src/local/crew.ts");
let I: typeof import("../../src/local/integrations.ts");
let K: typeof import("../../src/local/connector-kit.ts");

before(async () => {
  const store = await import("../../src/local/store.ts");
  store.initStore?.();
  // A key for the model, so the only things missing are the ones under test.
  store.saveConfig({ apiKey: "sk-ant-test" } as never);
  P = await import("../../src/local/preflight.ts");
  crew = await import("../../src/local/crew.ts");
  I = await import("../../src/local/integrations.ts");
  K = await import("../../src/local/connector-kit.ts");
});

test("a task that names a service which is not connected is told so, by name, once", () => {
  const names = (text: string) => P.missingServices(text).map((s) => s.name);
  assert.deepEqual(names("Send the March invoices from Outlook"), ["Outlook"]);
  assert.deepEqual(names("Check my gmail for the supplier's reply"), ["Gmail"]);
  assert.deepEqual(names("Post the update in Slack and add it to Google Calendar").sort(), ["Google Calendar", "Slack"]);
  // An ordinary word is not a service, and a word that only starts like one is not it either.
  assert.deepEqual(names("Look at the outlook for sales next year"), []);
  assert.deepEqual(names("Write up ten slackline tips"), []);
  assert.deepEqual(names("Plan our spring sale campaign"), []);
});

test("the owner is offered the connection before the task starts, and may start anyway", () => {
  const bot = crew.loadCrew().bots[0];
  const needs = P.needsFor({ bot, text: "Send the March invoices from Outlook" }).filter((n) => n.id === "connect-service");
  assert.equal(needs.length, 1);
  assert.equal(needs[0].title, "Connect Outlook");
  assert.equal(needs[0].service, "outlook");
  assert.equal(needs[0].canSkip, true);
  assert.match(needs[0].detail, /starts by itself/);
  assert.equal(P.needsFor({ bot, text: "Plan our spring sale campaign" }).filter((n) => n.id === "connect-service").length, 0);
});

test("the list says what each connection is, and has room for who used it and what is wrong", async () => {
  const { integrations } = await I.listIntegrations();
  const ai = integrations.find((i) => i.id === "ai-models")!;
  assert.ok(ai, "the AI model is always in the list");
  const gmail = integrations.find((i) => i.id === "service:gmail")!;
  assert.equal(gmail.state, "needs-setup");
  // Nothing is connected, so nothing has been used, and nothing is wrong.
  assert.equal(gmail.lastUsed, undefined);
  assert.equal(gmail.problem, undefined);
  assert.deepEqual(K.recentUse("gmail"), []);
  assert.throws(() => K.recentUse("no-such-service"));
});
