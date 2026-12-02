// The one safety checkpoint every tool call passes before it runs, in every kind of run: a chat, a task, a question
// to a colleague, a scheduled job. It answers one of three things: run it, ask a person first, or never.
//
// It weighs, in this order:
// 1. The organization's own rules ("never" for a tool, "ask" for a tool, "allow" for a tool). A "never" always wins.
// 2. What the call would do: read, change, send, delete or run a command. Reading never asks.
// 3. Whether the run has read outside content (a web page, an API reply, a connected service, a hand-off from a
//    run that did). Then every step that is not a read asks, whatever else was allowed. So does a step the tool
//    itself says cannot be read (a shell command built while it runs, see safety.ts).
// 4. The organization's "always ask" rules, which nothing below them loosens.
// 5. The agent's approval mode and the "always allow" answers given in this conversation.
//
// The rule format (allow / ask / never, matched by tool name, last match wins) follows opencode's permission rules
// (MIT, https://github.com/sst/opencode). Judging each action by what it does (read, change, send, delete, command)
// follows OpenHands' action risk levels (MIT, https://github.com/OpenHands/agent-sdk). The code is Talqava's own.
import type { Conversation, RunSpec, Tool } from "./types.ts";

/** What a tool call would do. */
export type Effect = "read" | "change" | "send" | "delete" | "command";
export type RuleDecision = "allow" | "ask" | "never";
/** One of the organization's rules: a tool name ("bash", "gmail__send", "contacts:add", "gmail__*"), and what to do. */
export interface ToolRule {
  tool: string;
  decision: RuleDecision;
}

/** Tools that bring outside content in, when a run says nothing else. Missing never means "none" (F2). */
export const DEFAULT_CAUTION = ["web_search", "web_fetch", "read_page", "http_request", "browser"];

/** Actions that only look. A tool whose action is anything else changes something. */
const LOOKS = /^(list|read|search|view|get|find|look|show|query|check|status|sites|terms|images|history|preview|count|describe|lookup|fetch)(_|$)/i;

/** What a call would do, from the tool's own word on it, or else from its approval rule and its action. */
export function effectOf(tool: Tool, input: unknown): Effect {
  const said = tool.effect?.(input);
  if (said) return said;
  if (tool.needsApproval(input)) return "change";
  const i = (input ?? {}) as Record<string, unknown>;
  const action = typeof i.action === "string" ? i.action : typeof i.command === "string" && tool.name !== "bash" ? i.command : null;
  return action && !LOOKS.test(action) ? "change" : "read";
}

const glob = (pattern: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`, "i");

/** The organization's decision for a call, or null when no rule speaks of it. The last matching rule wins. */
export function ruleFor(rules: ToolRule[] | undefined, call: { name: string; input: unknown }): RuleDecision | null {
  if (!rules?.length) return null;
  const action = (call.input as { action?: unknown } | null)?.action;
  const names = typeof action === "string" && action ? [call.name, `${call.name}:${action}`] : [call.name];
  let found: RuleDecision | null = null;
  for (const rule of rules) if (names.some((n) => glob(rule.tool).test(n))) found = rule.decision;
  // A "never" anywhere in the rules for this call is never loosened by a later "allow".
  if (rules.some((r) => r.decision === "never" && names.some((n) => glob(r.tool).test(n)))) return "never";
  return found;
}

export type Gate =
  | { go: "run" }
  | { go: "ask"; reason?: string; strict: boolean }
  | { go: "never"; message: string };

/**
 * The checkpoint's answer for one call. `tainted` says whether the run has read outside content before this call;
 * `allowedAlways` whether the person said "always allow" to it earlier in this conversation.
 */
export function checkpoint(spec: RunSpec, tool: Tool, call: { name: string; input: unknown }, tainted: boolean, allowedAlways: boolean): Gate {
  const rule = ruleFor(spec.rules, call);
  if (rule === "never") return { go: "never", message: "Not run: this organization's rules say agents never do this. Do not try another way to do the same thing; say in your report that it was not allowed." };
  const effect = effectOf(tool, call.input);
  if (effect === "read") return { go: "run" };
  if (tainted) return { go: "ask", strict: true, reason: "This run has read outside content (web pages, API replies or messages from outside), so every change asks first." };
  const must = tool.mustAsk?.(call.input);
  if (must) return { go: "ask", strict: true, reason: must };
  const strict = rule === "ask" || Boolean(spec.alwaysAsk?.includes("*") || spec.alwaysAsk?.includes(call.name));
  if (strict) return { go: "ask", strict: true, reason: "Your organization's rules say this always asks a person first." };
  if (rule === "allow") return { go: "run" };
  // A tool that does not ask on its own (an "auto" connection, the agent's own notes) runs, as its owner chose.
  if (!tool.needsApproval(call.input)) return { go: "run" };
  if (spec.approvalMode === "auto" || allowedAlways) return { go: "run" };
  return { go: "ask", strict: false };
}

/** Whether a conversation carries the outside-content label, from earlier runs or from the run that handed it on. */
export const labelled = (conversation: Conversation): boolean => Boolean(conversation.outside);
