// Keeps the backend rule: only the adapter file knows which provider runs accounts and backups (src/local/backend.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const walk = (dir: string): string[] => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const code = [...walk("src"), ...fs.readdirSync(path.join(root, "public")).map((f) => path.join("public", f))].filter((f) => f.endsWith(".ts"));
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");

test("only the adapter knows the provider", () => {
  const knows = code.filter((f) => /appwrite/i.test(read(f)));
  assert.deepEqual(knows.sort(), [path.join("src", "local", "backend-appwrite.ts"), path.join("src", "local", "backend.ts")], "call the functions in src/local/backend.ts instead");
});

test("only backend.ts chooses the adapter, and names the provider nowhere else in its code", () => {
  const named = read("src/local/backend.ts").split("\n").filter((l) => /appwrite/i.test(l) && !l.startsWith("//"));
  assert.deepEqual(named, ['import { appwrite } from "./backend-appwrite.ts";', "export const backend: Backend = appwrite;"]);
  assert.deepEqual(code.filter((f) => /from ".*backend-/.test(read(f))), [path.join("src", "local", "backend.ts")]);
});

test("the app's own packages do not include a provider's SDK", () => {
  const p = JSON.parse(read("package.json"));
  assert.equal(Object.keys({ ...p.dependencies, ...p.devDependencies, ...p.optionalDependencies }).some((n) => /appwrite/i.test(n)), false);
});
