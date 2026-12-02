// Finds the crew: starter bots that ship with the app, bots a project shares in
// its .crew/ folder, and the user's own bots. A later source replaces an earlier
// bot with the same file name: starter, then project, then personal.
import fs from "node:fs";
import path from "node:path";
import { stringify } from "yaml";
import { parseBot } from "../core/index.ts";
import type { Bot, BotSource } from "../core/index.ts";
import { DATA, ROOT } from "./store.ts";

export const STARTER_DIR = path.join(ROOT, "crew");
export const personalDir = () => path.join(DATA, "crew");
export const projectDir = (project: string) => path.join(project, ".crew");

export interface CrewProblem {
  file: string;
  problem: string;
}

const parsedBots = new Map<string, { stamp: string; bot: Bot }>();
/** For anything else that writes an agent's file: what is kept is read again. */
export const forgetAgents = () => parsedBots.clear();

function readFolder(folder: string, source: BotSource, bots: Map<string, Bot>, problems: CrewProblem[]) {
  let names: string[];
  try {
    names = fs.readdirSync(folder).filter((name) => /\.ya?ml$/.test(name)).sort();
  } catch {
    return; // no such folder: nothing to add
  }
  for (const name of names) {
    const file = path.join(folder, name);
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > 50_000) throw new Error("not a small, ordinary file.");
      // An agent's file is read again only when it changes: the team is asked for on almost every page.
      const stamp = `${source}:${stat.mtimeMs}:${stat.size}`;
      let had = parsedBots.get(file);
      if (had?.stamp !== stamp) parsedBots.set(file, (had = { stamp, bot: parseBot(name.replace(/\.ya?ml$/, ""), fs.readFileSync(file, "utf8"), source) }));
      const bot = structuredClone(had.bot);
      if (source === "project") limitRepositoryPowers(bot, bots.get(bot.id));
      bots.set(bot.id, bot);
    } catch (err) {
      problems.push({ file, problem: (err as Error).message });
    }
  }
}

/** Powers that reach the organization's connected accounts, its APIs or a signed-in browser. */
const OUTSIDE_REACH = new Set(["connectors", "api", "browser"]);

/**
 * Anyone with access to a repository can edit its .crew/ files, so a bot from there gets no more than the agent it
 * replaces (its powers, at most, and that agent's model), and a new one never gets the organization's connected
 * accounts, APIs or the browser (F62). The owner can still give those to their own copy of the agent.
 */
function limitRepositoryPowers(bot: Bot, replaces: Bot | undefined) {
  if (replaces) {
    bot.powers = bot.powers.filter((p) => replaces.powers.includes(p));
    bot.model = replaces.model;
  } else bot.powers = bot.powers.filter((p) => !OUTSIDE_REACH.has(p));
}

export function loadCrew(project?: string): { bots: Bot[]; problems: CrewProblem[] } {
  const bots = new Map<string, Bot>();
  const problems: CrewProblem[] = [];
  readFolder(STARTER_DIR, "starter", bots, problems);
  if (project) readFolder(projectDir(project), "project", bots, problems);
  readFolder(personalDir(), "personal", bots, problems);
  return { bots: [...bots.values()], problems };
}

export function findBot(id: string, project?: string): Bot {
  const bot = loadCrew(project).bots.find((b) => b.id === id);
  if (!bot) throw new Error(`There is no agent called "${id}".`);
  return bot;
}

/** Turns a name into a bot file name: "Pip the Second" → "pip-the-second". */
export function botId(name: string): string {
  return String(name).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "bot";
}

/**
 * Saves the user's own version of a bot in their data folder. A starter or
 * project bot with the same name is not changed; the user's copy replaces it.
 * The file is checked exactly as it will be read back.
 */
export function saveBot(id: string, input: Record<string, unknown>): Bot {
  const file: Record<string, unknown> = {
    name: input.name,
    type: input.type,
    ...(typeof input.title === "string" && input.title.trim() ? { title: input.title.trim() } : {}),
    character: input.character,
    instructions: input.instructions,
    model: input.model || "default",
    powers: input.powers,
    approvals: input.approvals === "auto" || input.approvals === "run-everything" ? "run-everything" : "ask-before-changes",
  };
  if (input.lead === true) file.lead = true;
  const g = input.governance as { kpis?: unknown[]; decides?: unknown[]; escalates?: unknown[] } | undefined;
  if (g && [g.kpis, g.decides, g.escalates].some((x) => Array.isArray(x) && x.length)) file.governance = { kpis: g.kpis ?? [], decides: g.decides ?? [], escalates: g.escalates ?? [] };
  if (input.budget && typeof input.budget === "object") file.budget = input.budget;
  if (typeof input.group === "string" && input.group.trim()) file.group = input.group.trim();
  if (typeof input.monthly === "number") file.monthly_budget = input.monthly;
  const text = `# Your own bot. It replaces any starter or project bot called "${id}".\n${stringify(file)}`;
  const bot = parseBot(id, text, "personal");
  fs.mkdirSync(personalDir(), { recursive: true });
  fs.writeFileSync(path.join(personalDir(), `${id}.yaml`), text, { mode: 0o600 });
  // What is kept of the agents' files is dropped whenever one is written, so a save is never missed.
  parsedBots.clear();
  return bot;
}

/** Switches abilities on for a bot, keeping everything else about it. Returns the bot as it is now. */
export function grantPowers(id: string, add: string[]): Bot {
  const bot = loadCrew().bots.find((b) => b.id === id);
  if (!bot) throw new Error("There is no such agent.");
  const powers = [...new Set([...bot.powers, ...add])];
  return saveBot(id, { name: bot.name, type: bot.type, title: bot.title, character: bot.character, instructions: bot.instructions, model: bot.model, powers, approvals: bot.approvals, lead: bot.lead, governance: bot.governance, budget: bot.budget, group: bot.group, monthly: bot.monthly });
}

/** Removes the user's own version of a bot; a starter of the same name comes back. */
export function removeBot(id: string) {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) throw new Error("Bad bot name.");
  const file = path.join(personalDir(), `${id}.yaml`);
  if (!fs.existsSync(file)) throw new Error("Only your own bots can be removed here.");
  fs.rmSync(file);
  parsedBots.clear();
}
