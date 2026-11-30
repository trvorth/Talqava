// The toolkit on its own: a manifest is checked, an app is packed and signed, and anything changed is refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { catalogOf, packFolder } from "../src/cli.ts";
import { newSigningKey, openCatalog, openPackage } from "../src/signing.ts";

test("pack, sign and open an app and its catalog", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "app-sdk-"));
  fs.writeFileSync(path.join(dir, "talqava-app.json"), JSON.stringify({ id: "hello", name: "Hello", version: "1.0.0", about: "Says hello.", maker: "Me", licence: "MIT", keeps: "Nothing.", uses: "Nothing.", team: "Nothing.", permissions: [], screens: "frame", entry: "index.html" }));
  fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><script src=\"talqava-app.js\"></script>");
  const key = newSigningKey("me-test");
  const trusted = { [key.keyId]: key.publicKey };
  const { file, raw } = packFolder(dir, key);
  assert.equal(file, "hello-1.0.0.tqapp");
  const pkg = openPackage(raw, trusted);
  assert.ok(pkg.files["talqava-app.js"], "the bridge to Office is packed in");
  fs.writeFileSync(path.join(dir, file), raw);
  assert.equal(openCatalog(catalogOf(dir, key), trusted).apps[0].manifest.id, "hello");
  assert.throws(() => openPackage(Buffer.from(raw.toString().replace("Says hello", "Says bye")), trusted));
  assert.throws(() => openPackage(raw, { other: newSigningKey("other").publicKey }));
});
