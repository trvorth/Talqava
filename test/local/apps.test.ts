// Apps in Talqava Office: a new install starts with none, and settings from before apps had to be added keep Files
// once, so nobody loses the app they were using.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "../..");
/** Reads the apps from a fresh process pointed at a data folder, after an optional change to the settings. */
const appsIn = (data: string, then = "") =>
  JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", `const s = await import(${JSON.stringify(path.join(ROOT, "src/local/store.ts"))}); ${then} console.log(JSON.stringify(s.getConfig().apps ?? []));`], { env: { ...process.env, TALQAVA_DATA_DIR: data }, encoding: "utf8" }).trim().split("\n").pop()!,
  );

test("a new install starts with no apps", () => {
  const data = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "talqava-apps-new-")), "data");
  fs.mkdirSync(data, { recursive: true });
  assert.deepEqual(appsIn(data), []);
  assert.deepEqual(appsIn(data), [], "and stays without them");
});

test("settings from before keep Files once, and removing it then sticks", () => {
  const data = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "talqava-apps-old-")), "data");
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, "config.json"), JSON.stringify({ agentName: "Ada", sessionSecret: "a".repeat(64), apps: ["contacts"] }));
  assert.deepEqual(appsIn(data), ["files", "contacts"]);
  assert.deepEqual(appsIn(data, `s.saveConfig({ apps: ["contacts"] });`), ["contacts"]);
  assert.deepEqual(appsIn(data), ["contacts"], "Files stays removed");
});
