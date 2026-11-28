// The promise of the app: an agent may look without asking, and anything that changes or removes what the owner
// has asks first. Each tool with a changing action is checked here, so a new one cannot slip through unnoticed.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Tool } from "../../src/core/index.ts";

process.env.TALQAVA_DATA_DIR = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "talqava-approvals-")), "data");
let tools: Record<string, Tool>;

before(async () => {
  const store = await import("../../src/local/store.ts");
  store.initStore?.();
  const core = await import("../../src/core/index.ts");
  const { teamMemoryTool } = await import("../../src/local/orgmemory.ts");
  const { contactsTool } = await import("../../src/local/contacts.ts");
  const none = {} as never;
  tools = { schedule: core.scheduleTool(none), memory: core.memoryTool(none), team_memory: teamMemoryTool(() => null), contacts: contactsTool(() => ({ id: "a", name: "An agent" })) };
});

const asks = (tool: string, action: string) => tools[tool].needsApproval({ action });

test("work that runs later, and removing work the owner set up, ask first", () => {
  assert.equal(asks("schedule", "list"), false);
  assert.equal(asks("schedule", "create"), true);
  assert.equal(asks("schedule", "delete"), true);
});

test("remembering is the agent's own note-taking; removing what was remembered asks first", () => {
  for (const tool of ["memory", "team_memory"]) {
    for (const action of ["search", "add", "update"]) assert.equal(asks(tool, action), false, `${tool} ${action}`);
    assert.equal(asks(tool, "remove"), true, `${tool} remove`);
  }
});

test("in Contacts, looking is free and every change asks first", () => {
  for (const action of ["find", "read", "quiet"]) assert.equal(asks("contacts", action), false, action);
  for (const action of ["add", "update", "note"]) assert.equal(asks("contacts", action), true, action);
});
