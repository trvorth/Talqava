// The one safety checkpoint every tool call passes: the organization's rules, what the call would do, outside
// content, the "always ask" rules, then the agent's own approval mode.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkpoint, defineTool, effectOf, ruleFor, memoryTool } from "../../src/core/index.ts";
import type { RunSpec, Tool } from "../../src/core/index.ts";
import { MemoryNotes } from "../memory-stores.ts";

const asks = defineTool({ name: "write_note", description: "", properties: {}, needsApproval: () => true, run: () => "" });
// A connection the owner set to run without asking: it does not ask on its own, but it changes something.
const auto = defineTool({ name: "shop__refund", description: "", properties: {}, effect: () => "send", run: () => "" });
const team = defineTool<{ action: string }>({ name: "team_memory", description: "", properties: { action: { type: "string" } }, needsApproval: (i) => i.action === "remove", run: () => "" });
const look = defineTool({ name: "read_note", description: "", properties: {}, run: () => "" });
const spec = (over: Partial<RunSpec> = {}): RunSpec => ({ model: {} as never, system: "", tools: [], hostedTools: [], mcpServers: [], approvalMode: "ask", ...over });
const go = (s: RunSpec, tool: Tool, input: unknown = {}, tainted = false, always = false) => checkpoint(s, tool, { name: tool.name, input }, tainted, always).go;

test("what a call would do: its own word, else its approval rule and its action", () => {
  assert.equal(effectOf(auto, {}), "send");
  assert.equal(effectOf(asks, {}), "change");
  assert.equal(effectOf(look, {}), "read");
  assert.equal(effectOf(team, { action: "add" }), "change", "adding to shared memory changes something, though it does not ask");
  assert.equal(effectOf(team, { action: "search" }), "read");
  assert.equal(effectOf(memoryTool(new MemoryNotes()), { action: "add" }), "change");
});

test("reading never asks; a change asks in ask mode and runs in auto mode or once always allowed", () => {
  assert.equal(go(spec(), look), "run");
  assert.equal(go(spec(), asks), "ask");
  assert.equal(go(spec({ approvalMode: "auto" }), asks), "run");
  assert.equal(go(spec(), asks, {}, false, true), "run");
});

test("after outside content, every change asks, including tools that never ask on their own (F12, F40, F43, F44)", () => {
  for (const tool of [asks, auto]) {
    const gate = checkpoint(spec({ approvalMode: "auto" }), tool, { name: tool.name, input: {} }, true, true);
    assert.equal(gate.go, "ask", tool.name);
    assert.equal((gate as { strict: boolean }).strict, true, "and always-allow is not offered");
  }
  assert.equal(go(spec({ approvalMode: "auto" }), team, { action: "add" }, true), "ask");
  assert.equal(go(spec({ approvalMode: "auto" }), look, {}, true), "run", "reading still runs");
});

test("the organization's rules: never always wins, ask cannot be loosened, allow skips asking", () => {
  const rules = [
    { tool: "shop__*", decision: "allow" as const },
    { tool: "shop__refund", decision: "never" as const },
    { tool: "write_note", decision: "ask" as const },
    { tool: "contacts:add", decision: "allow" as const },
  ];
  assert.equal(ruleFor(rules, { name: "shop__refund", input: {} }), "never");
  assert.equal(ruleFor([...rules, { tool: "shop__refund", decision: "allow" }], { name: "shop__refund", input: {} }), "never", "a later allow does not undo a never");
  assert.equal(ruleFor(rules, { name: "shop__list", input: {} }), "allow");
  assert.equal(ruleFor(rules, { name: "contacts", input: { action: "add" } }), "allow");
  assert.equal(ruleFor(rules, { name: "contacts", input: { action: "note" } }), null);
  assert.equal(go(spec({ rules }), auto), "never");
  assert.equal(go(spec({ rules, approvalMode: "auto" }), asks, {}, false, true), "ask", "an organization's ask holds in auto mode and after always");
  assert.equal(go(spec({ rules: [{ tool: "write_note", decision: "allow" }] }), asks), "run");
  assert.equal(go(spec({ rules: [{ tool: "write_note", decision: "allow" }] }), asks, {}, true), "ask", "outside content still asks");
});
