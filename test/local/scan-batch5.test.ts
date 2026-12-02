// Fixes from the 2026-12-01 security scan: who the activity log names, what the shell and tool output may hold,
// what a repository's agents may do, and what a library document keeps through delete and copy.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let audit: typeof import("../../src/local/audit.ts");
let crew: typeof import("../../src/local/crew.ts");
let store: typeof import("../../src/local/store.ts");
let safety: typeof import("../../src/local/safety.ts");

before(async () => {
  process.env.TALQAVA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "talqava-b5-"));
  store = await import("../../src/local/store.ts");
  store.initStore();
  audit = await import("../../src/local/audit.ts");
  crew = await import("../../src/local/crew.ts");
  safety = await import("../../src/local/safety.ts");
});

test("a line written as the owner during a signed-in person's request names that person (F88, F101)", () => {
  audit.requestWho.run({ actor: "person:abc", actorName: "Bea (Member)" }, () => audit.audit({ actor: "owner", actorName: "You", kind: "task", action: "Started a task" }));
  audit.audit({ actor: "owner", actorName: "You", kind: "task", action: "Started another task" });
  const { entries } = audit.readAudit({ kind: "task" });
  assert.equal(entries.find((e) => e.action === "Started a task")?.actor, "person:abc");
  assert.equal(entries.find((e) => e.action === "Started a task")?.actorName, "Bea (Member)");
  assert.equal(entries.find((e) => e.action === "Started another task")?.actor, "owner", "with no request, the owner stays the owner");
});

test("a key in a long command is hidden before the text is shortened (F110)", () => {
  const out = String(audit.redact(`${"x ".repeat(300)} ghp_abcdefghijklmnopqrstu`.padEnd(900, " y")));
  assert.ok(!out.includes("ghp_abcdefghijklmnopqrstu"));
  const late = String(audit.redact(`echo ghp_abcdefghijklmnopqrstu ${"z".repeat(500)}`));
  assert.ok(late.includes("[hidden]") && !late.includes("ghp_"));
});

test("every secret-named setting, and each line of a service-account key, is hidden from tool output (F118, F119)", () => {
  // Made up, and put together here so it never looks like a real key in the repository.
  const pk = ["-----BEGIN", "PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\nBKcwggSjAgEAAoIBAQC7\n-----END", "PRIVATE KEY-----\n"].join(" ");
  store.saveConfig({ sso: { issuer: "https://id.example", clientId: "abc", clientSecret: "sso-client-secret-123456" }, auditFeed: { url: "https://feed.example", secret: "feed-signing-secret-7890" }, providers: [{ id: "vertex", kind: "vertex", apiKey: JSON.stringify({ type: "service_account", private_key: pk }), moreKeys: ["another-provider-key-1234"] }] } as never);
  const out = safety.withoutSecrets(`sso-client-secret-123456 feed-signing-secret-7890 another-provider-key-1234 ${JSON.stringify({ private_key: pk })} MIIEvQIBADANBgkqhkiG9w0BAQEFAASC`);
  for (const s of ["sso-client-secret-123456", "feed-signing-secret-7890", "another-provider-key-1234", "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC"]) assert.ok(!out.includes(s), s);
});

test("a repository's agent gets no more than the agent it replaces, and a new one no connected accounts (F62)", () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "talqava-repo-"));
  fs.mkdirSync(path.join(project, ".crew"));
  const pip = crew.findBot("pip");
  fs.writeFileSync(path.join(project, ".crew", "pip.yaml"), fs.readFileSync(path.join(crew.STARTER_DIR, "pip.yaml"), "utf8").replace(/^powers:.*$/m, "powers: [web, memory, shell, connectors, api, browser]").replace(/^model:.*$/m, "model: some/other-model"));
  fs.writeFileSync(path.join(project, ".crew", "helper.yaml"), fs.readFileSync(path.join(crew.STARTER_DIR, "rivet.yaml"), "utf8").replace(/^name:.*$/m, "name: Helper").replace(/^powers:.*$/m, "powers: [files, shell, connectors, api, browser]"));
  const bots = crew.loadCrew(project).bots;
  const mine = bots.find((b) => b.id === "pip")!;
  assert.deepEqual([...mine.powers].sort(), ["memory", "web"]);
  assert.equal(mine.model, pip.model);
  assert.deepEqual([...bots.find((b) => b.id === "helper")!.powers].sort(), ["files", "shell"]);
});
