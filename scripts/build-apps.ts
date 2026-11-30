// Packs and signs the apps in apps/ into app-catalog/, the catalog that comes with Office.
//
//   node scripts/build-apps.ts                   signs with the test key (for building and testing)
//   node scripts/build-apps.ts --key key.json    signs with a real key, on the computer that keeps it
//
// The same files, signed with the real key, are what go to the app catalog on Talqava's service (docs/app-catalog.md).
// test/local/app-catalog.test.ts fails when apps/ changed and this was not run again.
import fs from "node:fs";
import path from "node:path";
import { catalogOf, packFolder, readKey } from "../app-sdk/src/cli.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const i = process.argv.indexOf("--key");
const key = readKey(i > 0 ? process.argv[i + 1] : path.join(ROOT, "app-sdk/test-keys/talqava-test-key.json"));
const out = path.join(ROOT, "app-catalog");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
for (const name of fs.readdirSync(path.join(ROOT, "apps")).sort()) {
  const dir = path.join(ROOT, "apps", name);
  if (!fs.existsSync(path.join(dir, "talqava-app.json"))) continue;
  const { file, raw } = packFolder(dir, key);
  fs.writeFileSync(path.join(out, file), raw);
  console.log(`Signed ${file}`);
}
fs.writeFileSync(path.join(out, "catalog.json"), catalogOf(out, key));
console.log(`Signed catalog.json with ${key.keyId}`);
