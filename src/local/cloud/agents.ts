// The agents in a shared organization: who they are and how they work travel with the org chart, so a position on
// another person's computer has an agent to hold it.
//
// Only an agent this computer has its own file for is sent (starter agents ship with every copy of the app). Three
// things stay on each computer and never travel, because they decide what an agent may do there: its abilities
// (powers), whether it asks before changing things (approvals), and which AI model it uses (each person brings their
// own key). An agent that arrives from someone else starts with no abilities and asks before every change, until the
// person here switches them on. When someone else changes the instructions of an agent that runs without asking
// here, it goes back to asking, so new instructions never act on this computer unseen.
import type { Bot } from "../../core/index.ts";
import { loadCrew, saveBot } from "../crew.ts";
import type { SyncEngine } from "./sync.ts";

/** What travels. Everything else about an agent stays on this computer. */
export const AGENT_FIELDS = ["name", "type", "title", "character", "instructions", "lead", "governance", "budget", "group", "monthly"] as const;
export const AGENT_TEXT = ["instructions"];

const fieldsOf = (bot: Bot): Record<string, unknown> => Object.fromEntries(AGENT_FIELDS.map((k) => [k, bot[k] ?? null]));
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Queues changes to this computer's own files for the agents that hold a position in the chart. */
export function pushAgents(engine: SyncEngine<unknown>, positions: string[]): number {
  const wanted = new Set(positions);
  let changes = 0;
  for (const bot of loadCrew().bots) {
    if (!wanted.has(bot.id) || bot.source !== "personal") continue;
    const known = engine.get("agent", bot.id) ?? {};
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fieldsOf(bot))) if (!same(known[k], v)) patch[k] = v;
    if (Object.keys(patch).length) {
      engine.change("agent", bot.id, patch);
      changes++;
    }
  }
  return changes;
}

/**
 * Writes shared agents into this computer's own agent files. An agent that is new here keeps no abilities and asks
 * before changes; one already here keeps its own abilities, approvals and model. Returns the agents that arrived new,
 * those that ask again because their instructions changed, and any that could not be written.
 */
export function applyAgents(engine: SyncEngine<unknown>): { arrived: string[]; askAgain: string[]; problems: { agent: string; problem: string }[] } {
  const here = new Map(loadCrew().bots.map((b) => [b.id, b]));
  const arrived: string[] = [];
  const askAgain: string[] = [];
  const problems: { agent: string; problem: string }[] = [];
  for (const r of engine.list("agent")) {
    const local = here.get(r.id);
    if (local && AGENT_FIELDS.every((k) => !(k in r.fields) || same(r.fields[k], local[k]))) continue;
    const base = local ? fieldsOf(local) : {};
    const next = { ...base, ...Object.fromEntries(AGENT_FIELDS.filter((k) => k in r.fields).map((k) => [k, r.fields[k]])) };
    const retold = Boolean(local && local.approvals === "auto" && "instructions" in r.fields && !same(r.fields.instructions, local.instructions));
    try {
      saveBot(r.id, { ...next, powers: local?.powers ?? [], approvals: local && !retold ? local.approvals : "ask", model: local?.model ?? "default" });
      if (!local) arrived.push(r.id);
      if (retold) askAgain.push(r.id);
    } catch (err) {
      problems.push({ agent: r.id, problem: (err as Error).message });
    }
  }
  return { arrived, askAgain, problems };
}
