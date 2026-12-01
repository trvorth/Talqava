// Checks a task before any agent starts on it, for things it cannot do without:
// a working model key, and a repository for work on code. These checks cost
// nothing (no model is asked), so a task that would only fail, or wander through
// a whole team looking for something that is not there, is caught at the door
// and the person is told what to set up.
import type { Bot } from "../core/index.ts";
import { apiKey, getConfig } from "./store.ts";
import { splitRef } from "./models.ts";
import { listServices } from "./connector-kit.ts";
import "./services/index.ts";

export interface Need {
  id: "model-key" | "repository" | "choose-repository" | "connect-service";
  title: string;
  detail: string;
  /** Where the person fixes it. */
  fix: "settings" | "integrations-ai-models" | "integrations-git" | "integrations-openrouter" | "choose-repository" | "connect-service";
  /** For a service to connect: which one. */
  service?: string;
  /** Whether the task could still be started without it (a model with no key cannot run at all). */
  canSkip: boolean;
}

// Words that say a task is about code or a repository. Kept to ones that rarely mean anything else.
const CODE_WORDS = /\b(repo|repos|repository|repositories|code ?base|source code|our code|the code|code review|review (?:the |our )?code|github|git|pull requests?|refactor\w*|stack ?trace|unit tests?|test suite|ci pipeline|\.tsx?|\.jsx?|\.py)\b/i;

/** Whether a task's words say it is about code. */
export const aboutCode = (text: string) => CODE_WORDS.test(text.replace(/\[This task is for your whole team[\s\S]*$/, ""));

/** What a task needs that is missing. Empty when it can start. */
export function needsFor({ bot, text, project, model }: { bot: Bot; text: string; project?: string | null; model?: string }): Need[] {
  const cfg = getConfig();
  const needs: Need[] = [];

  // The model the task runs on (one chosen for this task, or the agent's own) must be reachable with a key.
  const ref = model || (bot.model ? (bot.model.includes("/") ? bot.model : `anthropic/${bot.model}`) : cfg.model);
  const { providerId } = splitRef(ref);
  const provider = cfg.providers.find((p) => p.id === providerId);
  if (!provider) {
    needs.push({ id: "model-key", title: "Choose a model", detail: `${model ? "The model chosen for this task" : `${bot.name} is set to use`} "${ref}", which is not available. Connect its service under Connections → AI models, or choose another model.`, fix: "integrations-ai-models", canSkip: false });
  } else if (provider.kind === "anthropic" && !apiKey(cfg)) {
    needs.push({ id: "model-key", title: "Add your Anthropic key", detail: `${bot.name} runs on Claude, and no Anthropic key is saved, so the task would fail straight away. Connect Anthropic under Connections → AI models, or connect another AI service and choose one of its models.`, fix: "integrations-ai-models", canSkip: false });
  } else if (provider.id === "openrouter" && !provider.apiKey) {
    needs.push({ id: "model-key", title: "Connect OpenRouter", detail: `${bot.name} runs on an OpenRouter model, and OpenRouter is not connected.`, fix: "integrations-openrouter", canSkip: false });
  }

  // Work on code needs a repository to work on.
  if (!project && aboutCode(text)) {
    if (!cfg.projects.length) {
      needs.push({
        id: "repository",
        title: "Connect a repository",
        detail: "This task is about code, and no repository is connected, so the agents would have no code to look at. Connect one under Connections → Git first. Or start anyway, if the task does not need the code itself.",
        fix: "integrations-git",
        canSkip: true,
      });
    } else {
      needs.push({
        id: "choose-repository",
        title: "Choose the repository",
        detail: `This task is about code, and ${cfg.projects.length} repositories are connected. Choose the one it is about, so the agents work on the right code.`,
        fix: "choose-repository",
        canSkip: true,
      });
    }
  }
  // A task that names a service Talqava can connect to, and has not been connected, would send the agent looking
  // for something that is not there. The owner is offered the connection first, and may start anyway.
  for (const s of missingServices(text)) {
    needs.push({ id: "connect-service", title: `Connect ${s.name}`, detail: `This task mentions ${s.name}, and ${s.name} is not connected, so ${bot.name} could not use it. Connect it and the task starts by itself. Or start anyway, if the task does not need ${s.name} itself.`, fix: "connect-service", service: s.id, canSkip: true });
  }
  return needs;
}

/** Services Talqava offers that a task's words name and that are not connected, each once. A name is matched as whole words. */
export function missingServices(text: string): { id: string; name: string }[] {
  const said = text.replace(/\[This task is for your whole team[\s\S]*$/, "");
  return listServices()
    .filter((s) => !s.connections.length)
    .map((s) => ({ id: s.id, name: s.name.replace(/\s*\(.*\)$/, "") }))
    .filter((s) => s.name.length >= 4 && new RegExp(`(?<![\\w-])${s.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, ORDINARY_WORDS.has(s.name) ? "" : "i").test(said));
}
/** Service names that are also ordinary words: these count only when written with their capital ("the outlook for sales" is not the mail service). */
const ORDINARY_WORDS = new Set(["Outlook", "Teams", "Front", "Close", "Linear", "Notion", "Square", "Buffer", "Ghost", "Medium", "Tally", "Gusto"]);
