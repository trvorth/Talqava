// Conversations: sessions with the assistant, their messages and their runs.
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on.
import { HttpError } from "../refusals.ts";
import { forgetFound } from "../tool-discovery.ts";
import type { Decision, RunEvent } from "../../core/index.ts";
import { getConfig, publicConfig, conversations, memory, spaces } from "../store.ts";
import { grantPowers, loadCrew } from "../crew.ts";
import { library } from "../library.ts";
import { audit } from "../audit.ts";
import { undoEdit } from "../undo.ts";
import { connect } from "../gateway.ts";
import { decideStep, stepKind } from "../guardrails.ts";
import { people } from "../people.ts";
import { toolActionKind } from "../connector-kit.ts";
import { budgetBlock, CHAT_PAYER } from "../spend.ts";
import type { Bot } from "../../core/crew.ts";
import { work } from "../work.ts";
import { questStore, quests } from "../quests.ts";
import { GRANTABLE, powerWords } from "../readiness.ts";
// Still in server.ts, where the engine and the schedule book live.
import { conversationOr404, engine, requestActor } from "../server.ts";
import type { Asked } from "./asked.ts";

/** Whose month a chat is counted in: the agent it talks to, or the assistant (an entry with no limit of its own). */
export function chatPayer(id: string): Bot {
  const named = conversations.get(id)?.bot;
  return (named && loadCrew().bots.find((b) => b.id === named)) || ({ id: CHAT_PAYER, name: "Assistant", title: "The assistant" } as Bot);
}
export async function conversationsRoutes({ req, res, url, parts, route, body, send, attempt, me }: Asked): Promise<boolean> {
  const [, id, action, actionId] = parts;
  if (!id) {
    if (req.method === "GET") {
      // Quests are listed on the crew page, not with the chats.
      const chats = conversations.list().filter((c) => c.source !== "quest");
      return send(res, 200, chats.map((c) => ({ ...c, running: engine.isRunning(c.id), needsApproval: engine.awaitingApproval(c.id) })));
    }
    if (req.method === "POST") {
      // A chat started in a space stays in it: its memory and searches are kept to that space.
      if (body.space && !spaces.get(String(body.space))) throw new HttpError(400, "No such project.");
      // A chat with one bot in its role answers as that bot, with its powers and limits.
      const withBot = body.bot ? loadCrew().bots.find((b) => b.id === body.bot) : undefined;
      if (body.bot && !withBot) throw new HttpError(400, "There is no such agent.");
      return send(res, 200, conversations.create({ ...(body.space ? { space: String(body.space) } : {}), ...(withBot ? { bot: withBot.id, title: `Chat with ${withBot.name}` } : {}) }));
    }
  }
  const conversation = conversationOr404(id);
  if (!action && req.method === "GET") return send(res, 200, { ...conversation, live: engine.liveState(id) });
  if (!action && req.method === "PATCH") {
    // Pins or unpins a chat, and moves it to another project (or to General with space: null).
    // While the agent is working it saves the chat itself, so a change made now could be overwritten.
    if (engine.isRunning(id)) throw new HttpError(409, "Wait for the agent to finish, then try again.");
    if ("pinned" in body) {
      if (body.pinned) conversation.pinned = true;
      else delete conversation.pinned;
    }
    // Putting a session away, or bringing it back. It is kept either way.
    if ("archived" in body) {
      if (body.archived) (conversation.archived = true), delete conversation.pinned;
      else delete conversation.archived;
    }
    // A new name, for a chat or a task alike.
    if ("title" in body) {
      const title = String(body.title ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
      if (!title) throw new HttpError(400, "Give it a name.");
      conversation.title = title;
      const quest = questStore.get(id);
      if (quest) questStore.save({ ...quest, title });
    }
    if ("space" in body) {
      if (body.space && !spaces.get(String(body.space))) throw new HttpError(400, "No such project.");
      if (body.space) conversation.space = String(body.space);
      else delete conversation.space;
    }
    conversations.save(conversation, { touch: false });
    return send(res, 200, { ok: true, space: conversation.space ?? null, pinned: Boolean(conversation.pinned), archived: Boolean(conversation.archived), title: conversation.title });
  }
  if (!action && req.method === "DELETE") {
    engine.stop(id);
    conversations.remove(id);
    forgetFound(id);
    return send(res, 200, { ok: true });
  }
  if (action === "messages" && req.method === "POST") {
    const text = String(body.text || "").trim();
    if (!text) throw new HttpError(400, "Type a message first.");
    if (engine.isRunning(id)) throw new HttpError(409, "The agent is still working. Stop it first.");
    if (questStore.get(id)?.outcome) throw new HttpError(409, "This quest is closed. Send a new quest instead.");
    // Carrying on with a quest is new work for its bot, so its monthly budget applies; so does a chat, which counts
    // toward the agent it talks to (or the assistant) and toward all agents together (F55).
    const questBot = questStore.get(id)?.bot;
    const blocked = budgetBlock(questBot ? (loadCrew().bots.find((b) => b.id === questBot.id) ?? questBot) : chatPayer(id));
    if (blocked) throw new HttpError(409, blocked);
    // Say plainly what is missing, instead of the model library's error about headers.
    if (!questStore.get(id) && getConfig().model.startsWith("anthropic/") && !publicConfig().hasApiKey) {
      throw new HttpError(400, "No AI model is set up yet. Open Connections → AI models and connect one: Anthropic (Claude), OpenAI, Gemini and many more, or a free model on this computer.");
    }
    await engine.startRun(id, text);
    return send(res, 200, { ok: true });
  }
  // One press on an agent's "before I start" message: switch on the abilities it asked for, and start the task.
  if (action === "grant" && req.method === "POST") {
    const quest = questStore.get(id);
    if (!quest || quest.status !== "asking" || !quest.grant?.length) throw new HttpError(409, "This task is not waiting for an ability to be switched on.");
    if (engine.isRunning(id)) throw new HttpError(409, "The agent is still working. Stop it first.");
    const add = quest.grant.filter((p) => GRANTABLE.includes(p));
    // Changing an agent for good is a manager's job (the crew area). A member's yes switches the abilities on for this
    // task's copy of the agent only (F36).
    const lasting = !me || me.role === "owner" || me.role === "admin" || me.role === "manager";
    const bot = lasting ? grantPowers(quest.bot.id, add) : { ...quest.bot, powers: [...new Set([...quest.bot.powers, ...add])] as typeof quest.bot.powers };
    // The task holds its own copy of the agent, so that copy gets the abilities too.
    questStore.save({ ...quest, bot: { ...quest.bot, powers: bot.powers }, grant: undefined });
    audit({ ...requestActor(req), kind: "agent", task: id, action: `Switched on for the ${bot.title || bot.name}${lasting ? "" : " (for this task only)"}: ${add.map(powerWords).join("; ")}`, detail: "Asked for by the agent before starting a task" });
    const blocked = budgetBlock(bot);
    if (blocked) throw new HttpError(409, blocked);
    await engine.startRun(id, `I have switched this on for you: ${add.map(powerWords).join("; ")}. Go ahead with the task. For anything else you asked that I have not answered, use your own judgment and say what you assumed.`);
    return send(res, 200, { ok: true, powers: bot.powers });
  }
  // Undo one of the file tool's changes, putting the file back as it was before that step (see undo.ts).
  if (action === "undo" && req.method === "POST") {
    if (engine.isRunning(id)) throw new HttpError(409, "It is still working. Stop it first, then undo.");
    let done: string;
    try {
      done = undoEdit(id, String(body.step ?? ""));
    } catch (err) {
      throw new HttpError(409, (err as Error).message);
    }
    audit({ ...requestActor(req), kind: "agent", task: id, action: "Undid an agent's file change", detail: done });
    return send(res, 200, { ok: true, text: done });
  }
  if (action === "stop" && req.method === "POST") {
    if (questStore.get(id)) quests.stop(id);
    else engine.stop(id);
    return send(res, 200, { ok: true });
  }
  // Try again after an answer failed: the same request is put to the model once more, with nothing added to the
  // chat. A step that had begun when it failed is not repeated blindly; the model is told it was interrupted.
  if (action === "retry" && req.method === "POST") {
    if (questStore.get(id)) throw new HttpError(400, "Try a task again from the Tasks page.");
    if (engine.isRunning(id)) throw new HttpError(409, "It is already working on this.");
    const stopped = budgetBlock(chatPayer(id));
    if (stopped) throw new HttpError(409, stopped);
    const last = conversations.get(id)?.messages.at(-1);
    const begun = last?.role === "assistant" && Array.isArray(last.content) ? (last.content as { type: string; id?: string }[]).filter((b) => b.type === "tool_use" && b.id).map((b) => b.id!) : [];
    const run = await engine.resumeRun(id, new Set(begun), "Trying again.");
    if (!run) throw new HttpError(409, "There is nothing to try again: the last answer finished.");
    return send(res, 200, { ok: true });
  }
  if (action === "approvals" && req.method === "POST") {
    if (!["allow", "always", "deny"].includes(body.decision)) throw new HttpError(400, "Bad decision.");
    // The organization may name who approves each kind of step, and ask for two people.
    const asked = engine.liveState(id).approvals.find((a) => a.id === actionId);
    if (!asked) throw new HttpError(404, "That request is no longer waiting.");
    let answer;
    try {
      answer = decideStep(`${id}:${actionId}`, stepKind(asked.name, asked.input, toolActionKind), me ? { id: me.id, name: me.name, role: me.role } : null, body.decision, people.list().map((p) => p.id));
    } catch (err) {
      if ((err as { forbidden?: boolean }).forbidden) throw new HttpError(403, (err as Error).message);
      throw err;
    }
    if (!answer.go) {
      audit({ ...requestActor(req), kind: "approval", task: id, action: "Approved a step that needs two people; it waits for a second person" });
      return send(res, 200, { ok: true, waiting: true, message: answer.message });
    }
    if (!engine.resolveApproval(id, actionId, answer.decision as Decision)) throw new HttpError(404, "That request is no longer waiting.");
    // Who said yes or no to which step is kept in the activity log, so an approval can always be traced to a person.
    audit({ ...requestActor(req), kind: "approval", task: id, action: `${answer.decision === "deny" ? "Declined" : answer.decision === "always" ? "Always allowed" : "Approved"} a step: ${asked.name}` });
    return send(res, 200, { ok: true });
  }
  if (action === "events" && req.method === "GET") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no" });
    const write = (event: RunEvent | { type: "sync"; conversation: unknown; live: unknown }) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    // The snapshot and the subscription happen in the same tick, so nothing is missed between them.
    write({ type: "sync", conversation, live: engine.liveState(id) });
    const unsubscribe = engine.subscribe(id, write);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(ping);
      unsubscribe();
    });
    return true;
  }
  return false;
}
