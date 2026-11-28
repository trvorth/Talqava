// Keeps the code from sliding back: nothing unused, and the two largest files only get smaller.
//
// The screens grew up in one file (public/app.ts) and the web server in another (src/local/server.ts). They are being
// split into smaller files that can each be read and tested alone. Until that is done, these limits make sure new
// work goes into a file of its own: when a limit is hit, move something out, do not raise the number. Lower a limit
// whenever its file shrinks.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const lines = (file: string) => read(file).split("\n").length;

/** The most lines each file may have. Only ever lowered. */
const LIMITS: Record<string, number> = {
  "public/app.ts": 12_200,
  "src/local/server.ts": 2_560,
};

test("the largest files only get smaller", () => {
  for (const [file, most] of Object.entries(LIMITS)) {
    const now = lines(file);
    assert.ok(now <= most, `${file} has ${now} lines, over its limit of ${most}. Put the new code in a file of its own (see public/words.ts for the pattern).`);
  }
});

test("no other file grows into a new giant", () => {
  const walk = (dir: string): string[] => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const ours = [...walk("src"), ...fs.readdirSync(path.join(root, "public")).map((f) => path.join("public", f))].filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts") && !(f in LIMITS));
  const big = ours.map((f) => [f, lines(f)] as const).filter(([, n]) => n > 1_250);
  assert.deepEqual(big, [], "a file over 1,250 lines should be split before it grows further");
});

test("nothing in the screens' code is defined and never used", () => {
  for (const file of fs.readdirSync(path.join(root, "public")).filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts"))) {
    const code = read(path.join("public", file));
    // What a file hands to other files is used there, not here.
    const names = [...code.matchAll(/^(?:(?:async )?function (\w+)\(|const (\w+) = )/gm)].map((m) => m[1] ?? m[2]);
    const unused = names.filter((n) => (code.match(new RegExp(`\\b${n}\\b`, "g")) ?? []).length === 1);
    assert.deepEqual(unused, [], `${file} defines these and never uses them`);
  }
});
