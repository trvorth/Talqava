// Tools every edition has. Each is built from the store it works on, so the
// same tool runs against files locally and a database when hosted.
import { visibleMemory } from "../memory.ts";
import { rank } from "../rank.ts";
import { defineTool } from "../tooling.ts";
import type { JobBook } from "../schedule.ts";
import type { ConversationStore, MemoryStore, SearchScope, SkillStore, Tool } from "../types.ts";

export function memoryTool(memory: MemoryStore): Tool {
  return defineTool<{ action: "add" | "update" | "remove" | "search"; text?: string; id?: string; scope?: "space" | "general"; query?: string }>({
    name: "memory",
    description:
      "Long-term memory that carries across conversations. Save durable facts about the user, their preferences, their projects and lessons learned, one fact per entry, in a sentence or two. When a fact changes, update its entry instead of adding another; remove entries that are no longer true. In a project (a set of conversations kept apart, such as one client's), entries are kept to that project unless scope is \"general\". Search looks through everything saved, including entries not listed at the start of the conversation: the words can come in any order and in other forms.",
    properties: {
      action: { type: "string", enum: ["add", "update", "remove", "search"] },
      text: { type: "string", description: "For add and update: the fact to remember, one or two sentences." },
      id: { type: "string", description: "For update and remove: the id of the entry." },
      scope: { type: "string", enum: ["space", "general"], description: "For add, in a project: \"space\" (the default) keeps it to this project; \"general\" carries it into every conversation." },
      query: { type: "string", description: "For search: a few words about what you are looking for." },
    },
    required: ["action"],
    // Remembering is the agent's own note-taking; removing what was remembered asks first.
    needsApproval: (input) => input.action === "remove",
    async run(input, { conversation }) {
      const space = conversation?.space;
      const named = async (id?: string) => (id ? ((await memory.spaceName?.(id)) ?? "this project") : "General");
      // Only an entry this conversation can see may be changed or removed: a run in one project, or in General, never
      // rewrites another project's memory (F117).
      const mine = async (id?: string) => {
        if (!visibleMemory(await memory.list(), space).some((e) => e.id === id)) throw new Error("There is no memory entry with that id that this conversation can see.");
      };
      if (input.action === "add") {
        const entry = await memory.add(input.text ?? "", input.scope === "general" ? undefined : space);
        return `Remembered (id ${entry.id}) in ${await named(entry.space)}.`;
      }
      if (input.action === "update") {
        await mine(input.id);
        const entry = await memory.update(input.id ?? "", { text: input.text ?? "" });
        return `Updated (id ${entry.id}) in ${await named(entry.space)}.`;
      }
      if (input.action === "search") {
        const found = rank(input.query ?? "", visibleMemory(await memory.list(), space), (e) => e.text).slice(0, 12);
        return found.length ? found.map(({ item }) => `- [${item.id}] ${item.text}`).join("\n") : "Nothing saved matches that.";
      }
      await mine(input.id);
      await memory.remove(input.id ?? "");
      return "Removed.";
    },
  });
}

/**
 * `clearance`, when given, says for the conversation asking which past conversations it may see, and is told which
 * ones it was shown: a past chat that read a sensitive page is as sensitive as the page (F30).
 */
export function conversationSearchTool(conversations: ConversationStore, clearance?: (asking: string) => Pick<SearchScope, "allow" | "handed">): Tool {
  return defineTool<{ query: string }>({
    name: "conversation_search",
    description:
      "Search past conversations. Give a few words about what you are looking for: they can come in any order and in other forms (\"pricing\" also finds \"price\" and \"prices\"), and the best matches come first. If nothing comes back, try other words for the same thing. Use it when the user refers to something discussed before that is not in memory. In a project, only that project's conversations and General's are searched.",
    properties: { query: { type: "string" } },
    required: ["query"],
    async run(input, { conversation }) {
      const hits = await conversations.search(input.query, 8, { space: conversation?.space, exclude: conversation?.id, ...(conversation && clearance ? clearance(conversation.id) : {}) });
      return hits.length ? JSON.stringify(hits, null, 2) : "Nothing found. Try other words for the same thing.";
    },
  });
}

export function skillTool(skills: SkillStore): Tool {
  return defineTool<{ action: "save" | "read"; name: string; description?: string; content?: string }>({
    name: "skill",
    description:
      "Reusable procedures you have written for yourself. After working out how to do a multi-step task the user is likely to ask for again, save the steps as a skill. Read a skill before doing a task it covers.",
    properties: {
      action: { type: "string", enum: ["save", "read"] },
      name: { type: "string", description: "Short name, e.g. weekly-report." },
      description: { type: "string", description: "For save: one line on when to use it." },
      content: { type: "string", description: "For save: the full procedure, in Markdown." },
    },
    required: ["action", "name"],
    async run(input) {
      if (input.action === "save") {
        const skill = await skills.save({ name: input.name, description: input.description ?? "", content: input.content ?? "" });
        return `Saved skill "${skill.name}".`;
      }
      const skill = (await skills.list()).find((s) => s.name === input.name);
      if (!skill) throw new Error(`No skill named "${input.name}".`);
      return skill.content;
    },
  });
}

/**
 * `as` is the agent the jobs belong to. A job always runs as the agent that made it, never as the assistant or as
 * another agent, so scheduling can never reach powers the agent does not have (F38).
 */
export function scheduleTool(jobs: JobBook, as: { owner: string; org: string | null } | null = null): Tool {
  return defineTool<{ action: "create" | "list" | "delete"; name?: string; prompt?: string; schedule?: string; id?: string }>({
    name: "schedule",
    description:
      'Scheduled jobs that you run on your own later, each in a fresh conversation with no one watching. The schedule is "every 30m", "every 2h", "every 1d", "at 2026-12-01T09:00" (once), or a 5-field cron line such as "0 9 * * 1-5", in the machine\'s local time. Write the prompt as a complete standalone instruction.',
    properties: {
      action: { type: "string", enum: ["create", "list", "delete"] },
      name: { type: "string" },
      prompt: { type: "string" },
      schedule: { type: "string" },
      id: { type: "string", description: "For delete: the job id." },
    },
    required: ["action"],
    // Work that runs later with no one watching, and removing work the owner set up, both ask first. Looking does not.
    needsApproval: (input) => input.action !== "list",
    async run(input) {
      if (input.action === "create") {
        // Only the fields the tool describes are passed on: an owner written into the input is never trusted.
        const job = await jobs.create({ name: input.name, prompt: input.prompt, schedule: input.schedule, owner: as?.owner ?? null, org: as?.org ?? null });
        return `Scheduled "${job.name}" (id ${job.id}). Next run: ${new Date(job.nextRunAt!).toString()}.`;
      }
      if (input.action === "delete") {
        if (as && (await jobs.list()).find((j) => j.id === input.id)?.owner !== as.owner) throw new Error("You may only delete jobs you scheduled yourself.");
        await jobs.remove(input.id ?? "");
        return "Deleted.";
      }
      const all = await jobs.list();
      if (!all.length) return "No scheduled jobs.";
      return all
        .map((j) => `${j.id}  ${j.enabled ? "on " : "off"}  ${j.schedule}  ${j.name}  (next: ${j.nextRunAt || "never"})`)
        .join("\n");
    },
  });
}
