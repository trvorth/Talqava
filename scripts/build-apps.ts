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
import { editorForApps, engineForApps } from "./editor-for-apps.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const i = process.argv.indexOf("--key");
const key = readKey(i > 0 ? process.argv[i + 1] : path.join(ROOT, "app-sdk/test-keys/talqava-test-key.json"));
// Files writes with Office's own page editor. Office loads it as a module; an app's page can run only plain scripts
// put inline, so it is wrapped to hand its parts to the page as window.TalqavaEditor. Nothing in it changes.
fs.writeFileSync(path.join(ROOT, "apps/files/editor.js"), editorForApps(fs.readFileSync(path.join(ROOT, "public/vendor/editor.js"), "utf8")));
fs.copyFileSync(path.join(ROOT, "public/vendor/editor.LICENSES.txt"), path.join(ROOT, "apps/files/editor.LICENSES.txt"));
// Sheets and Slides work out formulas with Office's own sheet engine, handed to the page as window.SheetEngine.
const engine = engineForApps(fs.readFileSync(path.join(ROOT, "public/sheet-engine.js"), "utf8"));
for (const app of ["sheets", "slides"]) if (fs.existsSync(path.join(ROOT, "apps", app, "index.html"))) fs.writeFileSync(path.join(ROOT, "apps", app, "sheet-engine.js"), engine);
// Slides draws charts from sheets and uses the same small helpers as Sheets: the same files, copied in.
if (fs.existsSync(path.join(ROOT, "apps/slides/index.html")))
  for (const name of ["util.js", "charts.js"]) fs.writeFileSync(path.join(ROOT, "apps/slides", name), `// Copied from apps/sheets/${name} by scripts/build-apps.ts. Change it there.\n${fs.readFileSync(path.join(ROOT, "apps/sheets", name), "utf8")}`);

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
