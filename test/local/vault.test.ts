// The vault: the owner's own AI keys are never written to the settings file as they are.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talqava-vault-"));
process.env.TALQAVA_DATA_DIR = path.join(dir, "data");
let store: typeof import("../../src/local/store.ts");
let vault: typeof import("../../src/local/vault.ts");
let B: typeof import("../../src/local/backup.ts");

const ANTHROPIC = "sk-ant-api03-test-key-that-must-never-be-written-0001";
const OPENAI = "sk-proj-test-key-that-must-never-be-written-0002";
const SPARE = "sk-proj-test-spare-key-0003";
const file = () => path.join(store.DATA, "config.json");
const onDisk = () => fs.readFileSync(file(), "utf8");

before(async () => {
  store = await import("../../src/local/store.ts");
  vault = await import("../../src/local/vault.ts");
  B = await import("../../src/local/backup.ts");
  store.initStore();
  store.getConfig();
});

test("a sealed key opens only with its own vault key, and a changed one does not open", () => {
  const key = crypto.randomBytes(32);
  const sealed = vault.seal(ANTHROPIC, key);
  assert.ok(vault.isSealed(sealed));
  assert.equal(sealed.includes(ANTHROPIC), false);
  assert.equal(vault.unseal(sealed, key), ANTHROPIC);
  assert.equal(vault.unseal(sealed, crypto.randomBytes(32)), null);
  // Change one byte of what was sealed. (Swapping a character of the text could leave it as it was, about one time in 64.)
  const raw = Buffer.from(sealed.slice("vault:v1:".length), "base64url");
  raw[raw.length - 1] ^= 1;
  assert.equal(vault.unseal(`vault:v1:${raw.toString("base64url")}`, key), null);
  assert.notEqual(vault.seal(ANTHROPIC, key), sealed, "each sealing is different");
});

test("keys are sealed on disk, open in use, and never shown to the browser", () => {
  store.saveConfig({ apiKey: ANTHROPIC, providers: [...store.getConfig().providers, { id: "openai", kind: "openai", name: "OpenAI", baseUrl: "https://api.openai.com/v1", apiKey: OPENAI, moreKeys: [SPARE] }] });
  const text = onDisk();
  for (const k of [ANTHROPIC, OPENAI, SPARE]) assert.equal(text.includes(k), false, "no key is written as it is");
  const raw = JSON.parse(text);
  assert.ok(vault.isSealed(raw.apiKey));
  assert.ok(vault.isSealed(raw.providers.find((p: { id: string }) => p.id === "openai").apiKey));
  assert.ok(vault.isSealed(raw.providers.find((p: { id: string }) => p.id === "openai").moreKeys[0]));

  const cfg = store.getConfig();
  assert.equal(cfg.apiKey, ANTHROPIC);
  assert.equal(store.apiKey(cfg), ANTHROPIC);
  const openai = cfg.providers.find((p) => p.id === "openai")!;
  assert.equal(openai.apiKey, OPENAI);
  assert.deepEqual(openai.moreKeys, [SPARE]);

  // Tests keep the vault key in a file beside the settings, never in the Keychain.
  const key = path.join(store.DATA, "vault.key");
  assert.equal(fs.statSync(key).mode & 0o077, 0);
  const shown = JSON.stringify(store.publicConfig());
  for (const k of [ANTHROPIC, OPENAI, SPARE, fs.readFileSync(key, "utf8")]) assert.equal(shown.includes(k), false);
  assert.deepEqual(store.publicConfig().aiKeys, { place: "file", unopened: 0 });

  // Saving something else leaves the keys sealed and working.
  store.saveConfig({ agentName: "Sam" });
  assert.equal(onDisk().includes(ANTHROPIC), false);
  assert.equal(store.getConfig().apiKey, ANTHROPIC);
});

test("keys saved before the vault are sealed the next time the settings are read", () => {
  const raw = JSON.parse(onDisk());
  raw.apiKey = ANTHROPIC;
  fs.writeFileSync(file(), JSON.stringify(raw));
  assert.equal(store.getConfig().apiKey, ANTHROPIC);
  assert.equal(onDisk().includes(ANTHROPIC), false);
  assert.ok(vault.isSealed(JSON.parse(onDisk()).apiKey));
});

test("a backup holds the keys open inside its encryption, and leaves the vault key out", () => {
  B.setBackup({ passphrase: "correct horse battery staple" });
  const made = B.makeBackup(new Date("2026-11-30T02:00:00Z"));
  assert.equal(fs.readFileSync(made.file).includes(ANTHROPIC), false);
  const files = B.openBackup(made.file, "correct horse battery staple");
  assert.equal(files.has("vault.key"), false);
  const inside = JSON.parse(files.get("config.json")!().toString("utf8"));
  assert.equal(inside.apiKey, ANTHROPIC, "a backup restored on another computer still has its keys");
  assert.equal(inside.providers.find((p: { id: string }) => p.id === "openai").apiKey, OPENAI);
});

test("a key that cannot be opened reads as missing, is reported, and is never lost by saving", () => {
  const keyFile = path.join(store.DATA, "vault.key");
  const kept = fs.readFileSync(keyFile, "utf8");
  const before = JSON.parse(onDisk());
  fs.rmSync(keyFile);
  vault.forgetVaultKey();
  // The settings are read again: the file is touched so the copy kept in memory is dropped.
  fs.writeFileSync(file(), JSON.stringify(before, null, 2));

  const cfg = store.getConfig();
  assert.equal(cfg.apiKey, "");
  assert.equal(cfg.providers.find((p) => p.id === "openai")!.apiKey, "");
  assert.deepEqual(cfg.providers.find((p) => p.id === "openai")!.moreKeys, []);
  assert.equal(store.publicConfig().hasApiKey, false);
  assert.equal(store.publicConfig().aiKeys.unopened, 3);

  store.saveConfig({ agentName: "Alex" });
  const after = JSON.parse(onDisk());
  assert.equal(after.agentName, "Alex");
  assert.equal(after.apiKey, before.apiKey, "the sealed key is written back as it was");
  assert.deepEqual(after.providers.find((p: { id: string }) => p.id === "openai"), before.providers.find((p: { id: string }) => p.id === "openai"));

  // With the vault key back, everything opens again.
  fs.writeFileSync(keyFile, kept, { mode: 0o600 });
  vault.forgetVaultKey();
  store.saveConfig({ agentName: "Sam" });
  assert.equal(store.getConfig().apiKey, ANTHROPIC);
  assert.equal(store.getConfig().providers.find((p) => p.id === "openai")!.apiKey, OPENAI);
});

test("removing a key removes it from the file", () => {
  store.saveConfig({ apiKey: "" });
  assert.equal(JSON.parse(onDisk()).apiKey, "");
  assert.equal(store.getConfig().apiKey, "");
});
