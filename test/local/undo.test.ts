// Undo for the file tool: each change is kept first, and can be put back while the file is as that step left it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.TALQAVA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "talqava-undo-"));
const { makeEditorTool } = await import("../../src/local/tools.ts");
const U = await import("../../src/local/undo.ts");

test("a file change can be undone from the chat, newest first, and a made file is removed", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "talqava-undo-work-"));
  const editor = makeEditorTool(root);
  const conversation = { id: "conv1" } as never;
  const at = (step: string) => ({ signal: new AbortController().signal, conversation, step });
  const file = path.join(root, "notes.md");
  await editor.run({ command: "create", path: "notes.md", file_text: "one\n" }, at("s1"));
  await editor.run({ command: "str_replace", path: "notes.md", old_str: "one", new_str: "two" }, at("s2"));
  await editor.run({ command: "insert", path: "notes.md", insert_line: 0, insert_text: "top" }, at("s3"));
  await editor.run({ command: "view", path: "notes.md" }, at("s4"));
  assert.equal(fs.readFileSync(file, "utf8"), "top\ntwo\n");

  // An older step is not undone under a newer one, and another chat cannot undo this one's steps.
  assert.throws(() => U.undoEdit("conv1", "s2"), /has changed since this step/);
  assert.throws(() => U.undoEdit("conv2", "s3"), /was not kept/);
  assert.throws(() => U.undoEdit("conv1", "s4"), /was not kept/, "looking is not kept");

  assert.match(U.undoEdit("conv1", "s3"), /Put notes\.md back/);
  assert.equal(fs.readFileSync(file, "utf8"), "two\n");
  assert.throws(() => U.undoEdit("conv1", "s3"), /already put back/);
  U.undoEdit("conv1", "s2");
  assert.equal(fs.readFileSync(file, "utf8"), "one\n");
  assert.match(U.undoEdit("conv1", "s1"), /Removed notes\.md/);
  assert.equal(fs.existsSync(file), false);

  // Outside a run (no step) the change simply happens.
  assert.match(String(await editor.run({ command: "create", path: "plain.md", file_text: "x" }, { signal: new AbortController().signal, conversation })), /Wrote/);
});
