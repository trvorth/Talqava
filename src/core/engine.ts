// The agent loop: ask the model, run the tools it calls, feed the results back, repeat.
// It knows nothing about where data lives, which tools exist or which model
// it talks to; the edition that creates it supplies all three.
import crypto from "node:crypto";
import { describeAnthropicError, isServiceError } from "./models/anthropic.ts";
import { costOf } from "./models/pricing.ts";
import { CONDENSE_SYSTEM, asRecord, charsOf, cutPoint, trimOldResults, withSummary } from "./context.ts";
import { clip } from "./tooling.ts";
import { DEFAULT_CAUTION, checkpoint } from "./checkpoint.ts";
import { ModelError } from "./models/types.ts";
import type { ModelReply } from "./models/types.ts";
import type {
  Approval,
  Conversation,
  ConversationStore,
  Decision,
  Delta,
  Job,
  LiveState,
  MaybePromise,
  Message,
  RunEvent,
  RunSpec,
  RunStop,
  ToolResult,
} from "./types.ts";

type Listener = (event: RunEvent) => void;
/** Told to an agent near the end of its budget, so it finishes with an answer instead of stopping mid-way. */
export const WRAP_UP =
  "[This run is close to its budget. Stop looking things up now. Give your answer with what you have: what you found or made, anything you saved and where, and what is left to do, so the owner can say \"continue\" if they want more.]";
type ToolCall = { id: string; name: string; input: unknown };

interface Run {
  running: boolean;
  abort: AbortController;
  listeners: Set<Listener>;
  partial: Delta[];
  approvals: Map<string, { info: Approval; resolve(decision: Decision): void }>;
}

export interface EngineOptions {
  conversations: ConversationStore;
  /** Builds the model, prompt, tools and budget for a run of this conversation. */
  resolveRun(conversation: Conversation): MaybePromise<RunSpec>;
  /** Model calls allowed in one run when the run has no step budget. */
  maxTurns?: number;
  /** Hears every event except streamed text, e.g. to keep a journal of each step. */
  onEvent?(conversationId: string, event: RunEvent): void;
}

export function describeError(err: unknown): string {
  if (err instanceof ModelError) return err.message;
  return describeAnthropicError(err) ?? (err instanceof Error ? err.message : String(err));
}

/**
 * Has this conversation already brought in outside content, before the call
 * now asking? Only calls that ran earlier count: those in earlier messages,
 * Anthropic's own web steps in the current reply, and calls ahead of this one in it.
 */
function readOutsideContent(conversation: Conversation, spec: RunSpec, callId: string): boolean {
  // The label stays once set, even after old messages are shortened or summarized, and arrives with handed-on work.
  if (conversation.outside) return true;
  // A run that names no tools still has the usual ones: a missing list never means "nothing is outside" (F2).
  const names = spec.cautionAfter ?? DEFAULT_CAUTION;
  if (!names.length) return false;
  const messages = conversation.messages;
  const current = messages.at(-1);
  const earlier = current?.role === "assistant" ? messages.slice(0, -1) : messages;
  if (outsideContentRead(earlier, names)) return true;
  if (current?.role !== "assistant" || !Array.isArray(current.content)) return false;
  // Calls ahead of this one in the same reply have run but their results are not saved yet, so they count.
  for (const block of current.content as { type: string; id?: string; name?: string }[]) {
    if (block.type === "tool_use" && block.id === callId) return false;
    if ((block.type === "tool_use" || block.type === "server_tool_use") && names.includes(block.name ?? "")) return true;
  }
  return false;
}

/**
 * Did any of these tools actually bring outside content into the conversation?
 * A call counts only if it ran and came back without an error: a request the
 * user denied, or one that failed, read nothing. Anthropic's own web steps
 * (server_tool_use) count whenever they ran.
 */
export function outsideContentRead(messages: Conversation["messages"], names: string[]): boolean {
  const ok = new Set<string>();
  for (const m of messages) {
    if (m.role === "user" && Array.isArray(m.content)) {
      for (const b of m.content as { type: string; tool_use_id?: string; is_error?: boolean }[]) if (b.type === "tool_result" && !b.is_error) ok.add(b.tool_use_id!);
    }
  }
  return messages.some(
    (m) =>
      m.role === "assistant" &&
      Array.isArray(m.content) &&
      (m.content as { type: string; id?: string; name?: string }[]).some(
        (b) => names.includes(b.name ?? "") && (b.type === "server_tool_use" || (b.type === "tool_use" && ok.has(b.id!))),
      ),
  );
}

/** Most characters one tool output may bring into the conversation, whatever tool it came from. */
export const OUTPUT_CAP = 60_000;
/** Shortens an over-long tool output (keeping its start and end), so one step cannot fill the conversation. */
export function capOutput(content: ToolResult["content"]): ToolResult["content"] {
  if (typeof content === "string") return clip(content, OUTPUT_CAP);
  if (!Array.isArray(content)) return content;
  return content.map((part) => (part.type === "text" && part.text.length > OUTPUT_CAP ? { ...part, text: clip(part.text, OUTPUT_CAP) } : part)) as ToolResult["content"];
}

const dollars = (n: number) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;

/**
 * What "always allow" covers. For a tool that does several things (contacts: add, update, note), a yes to one
 * action is a yes to that action only, so "always allow notes" never becomes "always allow adding people".
 * A tool with no actions is covered as a whole, as are earlier answers that were kept by the tool's name alone.
 */
export const allowKey = (call: { name: string; input: unknown }): string => {
  const action = (call.input as { action?: unknown } | null)?.action;
  return typeof action === "string" && action ? `${call.name}:${action}` : call.name;
};
const allowedAlways = (conversation: Conversation, call: { name: string; input: unknown }) => conversation.allowed.includes(allowKey(call)) || conversation.allowed.includes(call.name);

export class Engine {
  #runs = new Map<string, Run>();
  #conversations: ConversationStore;
  #resolveRun: EngineOptions["resolveRun"];
  #maxTurns: number;
  #onEvent: EngineOptions["onEvent"];

  constructor(options: EngineOptions) {
    this.#conversations = options.conversations;
    this.#resolveRun = options.resolveRun;
    this.#maxTurns = options.maxTurns ?? 80;
    this.#onEvent = options.onEvent;
  }

  // ---------- live state of each conversation ----------
  #run(id: string): Run {
    let run = this.#runs.get(id);
    if (!run) {
      run = { running: false, abort: new AbortController(), listeners: new Set(), partial: [], approvals: new Map() };
      this.#runs.set(id, run);
    }
    return run;
  }

  #emit(id: string, event: RunEvent) {
    const run = this.#run(id);
    // Keep the in-flight streamed text so a page opened mid-answer can catch up.
    if (event.type === "delta") run.partial.push(event);
    if (event.type === "assistant" || event.type === "reset") run.partial = [];
    if (event.type !== "delta") {
      try {
        this.#onEvent?.(id, event);
      } catch (err) {
        console.error(`Event handler failed in conversation ${id}:`, err);
      }
    }
    for (const listener of run.listeners) listener(event);
  }

  subscribe(id: string, listener: Listener): () => void {
    const run = this.#run(id);
    run.listeners.add(listener);
    return () => run.listeners.delete(listener);
  }

  liveState(id: string): LiveState {
    const run = this.#run(id);
    return { running: run.running, partial: run.partial, approvals: [...run.approvals.values()].map((a) => a.info) };
  }

  isRunning(id: string): boolean {
    return this.#run(id).running;
  }

  awaitingApproval(id: string): boolean {
    return this.#run(id).approvals.size > 0;
  }

  stop(id: string) {
    this.#run(id).abort.abort();
  }

  resolveApproval(id: string, approvalId: string, decision: Decision): boolean {
    const pending = this.#run(id).approvals.get(approvalId);
    if (!pending) return false;
    pending.resolve(decision);
    return true;
  }

  // ---------- approvals ----------
  /** Asks the user (through the page) whether a tool call may run. */
  async #askApproval(conversation: Conversation, run: Run, call: ToolCall, gate: { reason?: string; strict: boolean }, detail: string | null): Promise<Decision> {
    if (run.abort.signal.aborted) return "deny";
    const info: Approval = {
      id: crypto.randomBytes(8).toString("hex"),
      toolUseId: call.id,
      name: call.name,
      input: call.input,
      ...(gate.reason ? { reason: gate.reason } : {}),
      ...(detail ? { detail } : {}),
      ...(gate.strict ? { rememberable: false } : {}),
    };
    return new Promise((resolve) => {
      const finish = (decision: Decision) => {
        run.approvals.delete(info.id);
        run.abort.signal.removeEventListener("abort", onAbort);
        this.#emit(conversation.id, { type: "approval_done", id: info.id, decision });
        resolve(decision);
      };
      const onAbort = () => finish("deny");
      run.abort.signal.addEventListener("abort", onAbort, { once: true });
      run.approvals.set(info.id, { info, resolve: finish });
      this.#emit(conversation.id, { type: "approval", approval: info });
    });
  }

  async #runTool(conversation: Conversation, run: Run, spec: RunSpec, call: ToolCall): Promise<ToolResult> {
    const result = (content: ToolResult["content"], isError = false): ToolResult => ({
      type: "tool_result",
      tool_use_id: call.id,
      content,
      ...(isError ? { is_error: true } : {}),
    });
    if (run.abort.signal.aborted) return result("Cancelled by the user.", true);

    const tool = spec.tools.find((t) => t.name === call.name);
    const problem = tool ? tool.validate(call.input) : `unknown tool ${call.name}`;
    if (!tool || problem) return result(JSON.stringify({ INVALID_JSON: JSON.stringify(call.input), problem }), true);

    // The one safety checkpoint (checkpoint.ts): the organization's rules, what the call would do, outside content,
    // the "always ask" rules, then the agent's own approval mode.
    const gate = checkpoint(spec, tool, call, readOutsideContent(conversation, spec, call.id), allowedAlways(conversation, call));
    if (gate.go === "never") return result(gate.message, true);
    if (gate.go === "ask") {
      let detail: string | null = null;
      try {
        detail = (await tool.describe?.(call.input)) ?? null;
      } catch {}
      const decision = await this.#askApproval(conversation, run, call, gate, detail);
      // An answer to a step that must ask each time is never kept as "always".
      if (decision === "always" && !gate.strict && !allowedAlways(conversation, call)) conversation.allowed.push(allowKey(call));
      if (decision === "deny") {
        return result(
          run.abort.signal.aborted
            ? "Cancelled by the user."
            : "The user declined this action. Do not retry it another way; ask what they would like instead.",
          true,
        );
      }
    }
    // Written to the journal before running, so a restart knows this call may have partly happened.
    this.#emit(conversation.id, { type: "tool_start", id: call.id, name: call.name });
    const clean = (output: ToolResult["content"]) => (spec.clean ? spec.clean(output) : output);
    try {
      const output = result(clean(capOutput(await tool.run(call.input, { signal: run.abort.signal, conversation, step: call.id }))));
      // A tool that brings outside content in puts the label on the conversation, for good.
      if ((spec.cautionAfter ?? DEFAULT_CAUTION).includes(call.name)) conversation.outside = true;
      return output;
    } catch (err) {
      // A failed call to a service can still carry the service's words (an API's error body), so it labels the run
      // the same as a successful one (finding F79).
      if ((spec.cautionAfter ?? DEFAULT_CAUTION).includes(call.name)) conversation.outside = true;
      return result(clean(`Error: ${err instanceof Error ? err.message : String(err)}`), true);
    }
  }

  // ---------- the loop ----------
  async #loop(conversation: Conversation, run: Run) {
    const spec = await this.#resolveRun(conversation);
    const emit = (event: RunEvent) => this.#emit(conversation.id, event);
    const steps = spec.budget?.steps ?? this.#maxTurns;
    const spendLimit = spec.budget?.spend;
    let prices = spec.model.prices;
    if (spendLimit !== undefined && !prices) {
      emit({ type: "notice", text: `The cost of ${spec.model.label} is not known, so only the step budget (${steps}) applies to this run.` });
    }
    let spent = 0;
    let lastCall = 0;
    let badInputRetries = 0;
    // What the next model call will probably cost: the last one (they grow as a conversation does), or for
    // the first, the size of what is about to be sent with a modest reply. Used to stop before going over.
    const nextCall = () => {
      if (lastCall > 0) return lastCall;
      if (!prices) return 0;
      const chars = spec.system.length + JSON.stringify(conversation.messages).length + JSON.stringify(spec.tools.map((t) => t.definition ?? t)).length;
      return costOf(prices, { input: Math.ceil(chars / 3.5), output: 800 });
    };

    // Every exit stops the same way: a notice people read, and a "stopped" event that says which exit it was.
    const stop = (reason: RunStop, text: string) => {
      emit({ type: "notice", text });
      emit({ type: "stopped", reason, text });
      // Kept on the conversation, so the chat still says why it stopped after the page is opened again.
      conversation.lastStop = { reason, text, at: new Date().toISOString() };
      void this.#conversations.save(conversation);
    };
    // A new run starts clean.
    if (conversation.lastStop) conversation.lastStop = null;
    if (conversation.lastError) conversation.lastError = null;
    const limits = spec.limits ?? {};
    const startedAt = Date.now();
    const repeats = limits.repeats ?? 2;
    const failingSteps = limits.failingSteps ?? 4;
    const tried = new Map<string, number>();
    let failingInARow = 0;
    let wrapUpSent = false;
    let model = spec.model;
    let movedUp = false;
    // Before a stuck run stops, the agent is told once, plainly, and gets one more chance (OpenHands' stuck detector,
    // MIT, nudges the same way). Each turn's steps are remembered, so going back and forth (A, B, A, B) counts as stuck.
    let nudged = false;
    const turns: string[] = [];
    const nudge = (reason: "repeat" | "failing", results: ToolResult[]): boolean => {
      if (nudged || run.abort.signal.aborted) return false;
      nudged = true;
      const text = reason === "repeat" ? "[You are going round in circles: the same steps again, with the same input. They will not give a different answer. Stop and think about why, then try a clearly different approach, or answer with what you have and say what is blocking you.]" : "[Every step has failed several times in a row. Read the errors above before trying again. Try a clearly different approach, or answer with what you have and say what is blocking you.]";
      (results as unknown[]).push({ type: "text", text });
      emit({ type: "notice", text: reason === "repeat" ? "It was repeating itself, so it was told to try another way." : "Its steps kept failing, so it was told to try another way." });
      return true;
    };
    // Stuck: once, a stronger model carries on, told plainly what happened; after that, the run stops as usual.
    const moveUp = (reason: RunStop): boolean => {
      if (movedUp || !spec.stronger || run.abort.signal.aborted) return false;
      movedUp = true;
      const from = model.label;
      model = spec.stronger;
      prices = model.prices;
      lastCall = 0;
      tried.clear();
      failingInARow = 0;
      const last = conversation.messages.at(-1);
      const note = `[You were getting stuck (${reason === "repeat" ? "the same step again and again" : "every step failing"}), so a stronger model now carries on with this run. Look at what was tried, then take a different approach rather than repeating it.]`;
      if (last?.role === "user" && Array.isArray(last.content)) (last.content as unknown[]).push({ type: "text", text: note });
      emit({ type: "notice", text: `It was stuck, so ${model.label} took over from ${from}.` });
      emit({ type: "moved_up", from, to: model.label, reason });
      return true;
    };

    // The conversation as sent, condensed once it grows past the limit: the summary is kept on the conversation, so
    // it is made again only when the run has grown past the limit once more.
    const atChars = (spec.condense || {}).atChars ?? 320_000;
    const keepChars = (spec.condense || {}).keepChars ?? 80_000;
    const condense = async (): Promise<Message[]> => {
      const all = conversation.messages;
      let done = conversation.condensed && conversation.condensed.upTo < all.length ? conversation.condensed : undefined;
      let view = done ? withSummary(all, done) : all;
      if (charsOf(view) <= atChars) return view;
      const cut = cutPoint(all, done?.upTo ?? 0, keepChars);
      if (cut === null) return view;
      const record = `${done ? `SUMMARY OF THE WORK BEFORE THIS:\n${done.summary}\n\n` : ""}${asRecord(all.slice(done ? done.upTo : 0, cut))}`;
      emit({ type: "notice", text: "This run is long, so its earlier steps are being summarized to keep going." });
      try {
        const reply = await model.call(
          { system: CONDENSE_SYSTEM, messages: [{ role: "user", content: [{ type: "text", text: record.slice(-600_000) }] as never }], tools: [], hostedTools: [], mcpServers: [], signal: run.abort.signal },
          { onText() {}, onThinking() {}, onToolStart() {} },
        );
        const cost = reply.usage.cost ?? (prices ? costOf(prices, reply.usage) : undefined);
        conversation.usage.input += reply.usage.input;
        conversation.usage.output += reply.usage.output;
        if (cost !== undefined) {
          spent += cost;
          conversation.usage.cost = (conversation.usage.cost ?? 0) + cost;
        }
        const summary = (reply.content as { type: string; text?: string }[]).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
        if (!summary) return view;
        done = { upTo: cut, summary };
        conversation.condensed = done;
        await this.#conversations.save(conversation);
        view = withSummary(all, done);
      } catch (err) {
        // Without a summary the run goes on as before; the model service says plainly if it is too long.
        if (run.abort.signal.aborted) return view;
        emit({ type: "notice", text: `The earlier steps could not be summarized (${(err as Error).message}), so the run goes on without it.` });
      }
      return view;
    };

    for (let step = 0; ; step++) {
      if (run.abort.signal.aborted) return;
      if (step >= steps) {
        stop("steps", `Stopped at its budget: ${steps} steps. Say "continue" to keep going.`);
        return;
      }
      if (spendLimit !== undefined && (prices || spent > 0) && (spent >= spendLimit || (lastCall > 0 && spent + lastCall > spendLimit))) {
        stop("spend", `Stopped at its budget: about ${dollars(spent)} spent of ${dollars(spendLimit)}${spent < spendLimit ? "; the next step would have gone over" : ""}. Say "continue" to keep going.`);
        return;
      }
      const left = spec.remaining?.();
      if (left !== undefined && (left <= 0 || nextCall() > left)) {
        stop("shared", `Stopped at the budget per task: the task and everything handed on from it have ${dollars(Math.max(0, left))} left, less than the next step would cost. Raise "Budget per task" in Settings, or say "continue" to keep going.`);
        return;
      }
      if (limits.minutes !== undefined && Date.now() - startedAt > limits.minutes * 60_000) {
        stop("time", `Stopped at its time limit: it has worked for over ${limits.minutes} minutes. Say "continue" to keep going.`);
        return;
      }

      // Near the end of its budget, the agent is told to stop exploring and answer with what it has, so a run never
      // ends in silence: the owner always gets a reply and knows what is left to do.
      const lastMessage = conversation.messages.at(-1);
      const nearEnd = steps - step <= 2 || (spendLimit !== undefined && spent >= spendLimit * 0.8) || (left !== undefined && nextCall() * 3 > left);
      if (nearEnd && !wrapUpSent && step > 0 && lastMessage?.role === "user" && Array.isArray(lastMessage.content)) {
        wrapUpSent = true;
        (lastMessage.content as unknown[]).push({ type: "text", text: WRAP_UP });
        await this.#conversations.save(conversation);
      }

      // A run too long for the model's memory has its start summarized (Anthropic's models do this on their side).
      const whole = model.trimsOnServer || spec.condense === false ? conversation.messages : await condense();
      if (run.abort.signal.aborted) return;
      // Old, large tool outputs go shortened (the saved conversation keeps them whole).
      const sent = spec.trimOutputs === false || model.trimsOnServer ? { messages: whole, chars: 0 } : trimOldResults(whole, spec.trimOutputs === true ? {} : spec.trimOutputs);
      let reply: ModelReply;
      const callStarted = Date.now();
      try {
        reply = await model.call(
          {
            system: spec.system,
            messages: sent.messages,
            tools: spec.tools,
            hostedTools: spec.hostedTools,
            mcpServers: spec.mcpServers,
            signal: run.abort.signal,
          },
          {
            onText: (text) => emit({ type: "delta", kind: "text", text }),
            onThinking: (text) => emit({ type: "delta", kind: "thinking", text }),
            onToolStart: (name) => emit({ type: "delta", kind: "tool", text: name }),
          },
        );
        badInputRetries = 0;
      } catch (err) {
        if (run.abort.signal.aborted) return;
        // A tool input that could not be parsed, or a dropped connection: ask again.
        if (isServiceError(err) || badInputRetries++ >= 2) throw err;
        emit({ type: "reset" });
        continue;
      }

      conversation.usage.input += reply.usage.input + (reply.usage.cacheRead ?? 0) + (reply.usage.cacheWrite ?? 0);
      conversation.usage.output += reply.usage.output;
      if (reply.usage.cacheRead) conversation.usage.cached = (conversation.usage.cached ?? 0) + reply.usage.cacheRead;
      // What the shortened outputs would have cost to send again: at the cache price where the service has one.
      const shortened = Math.round(sent.chars / 3.5) + (reply.usage.cleared ?? 0);
      if (shortened && prices) {
        const tokens = shortened;
        const saved = costOf(prices, prices.cacheRead !== undefined || reply.usage.cacheRead ? { input: 0, output: 0, cacheRead: tokens } : { input: tokens, output: 0 });
        if (saved > 0) conversation.usage.saved = (conversation.usage.saved ?? 0) + saved;
      }
      // The cost the service reported, or else an estimate from the model's list prices.
      const cost = reply.usage.cost ?? (prices ? costOf(prices, reply.usage) : undefined);
      if (cost !== undefined) {
        spent += cost;
        lastCall = cost;
        conversation.usage.cost = (conversation.usage.cost ?? 0) + cost;
      }
      conversation.messages.push({ role: "assistant", content: reply.content });
      // The AI service's own web steps bring outside content in too.
      const outsideNames = spec.cautionAfter ?? DEFAULT_CAUTION;
      if ((reply.content as { type: string; name?: string }[]).some((b) => b.type === "server_tool_use" && outsideNames.includes(b.name ?? ""))) conversation.outside = true;
      await this.#conversations.save(conversation);
      emit({ type: "assistant", content: reply.content, step: { model: reply.answeredBy ?? model.label, ...(reply.answeredBy ? { backup: true } : {}), ms: Date.now() - callStarted, ...(cost !== undefined ? { cost } : {}), input: reply.usage.input + (reply.usage.cacheWrite ?? 0), output: reply.usage.output, ...(reply.usage.cacheRead ? { cacheRead: reply.usage.cacheRead } : {}) } });

      if (reply.stopReason === "refusal") {
        emit({ type: "notice", text: "The model declined to continue with this request." });
        return;
      }
      // A long server-side step (web search and the like) paused; asking again resumes it.
      if (reply.stopReason === "pause_turn") continue;

      const calls = reply.content.filter((block) => block.type === "tool_use") as ToolCall[];
      if (!calls.length) {
        if (reply.stopReason === "max_tokens") {
          emit({ type: "notice", text: "The reply hit the length limit and was cut off. Ask it to continue." });
        }
        return;
      }

      const results: ToolResult[] = [];
      let repeated: ToolCall | null = null;
      for (const call of calls) {
        // The very same step tried again and again means the run is going round in circles: it does not run again.
        const key = `${call.name} ${JSON.stringify(call.input)}`;
        const times = (tried.get(key) ?? 0) + 1;
        tried.set(key, times);
        if (times > repeats) repeated ??= call;
        // An input cut off at the length limit can look valid, so never run it.
        const result: ToolResult =
          reply.stopReason === "max_tokens"
            ? {
                type: "tool_result",
                tool_use_id: call.id,
                is_error: true,
                content: "This tool call was cut off at the output limit and did not run. Try again with a smaller input, split into steps.",
              }
            : times > repeats
              ? { type: "tool_result", tool_use_id: call.id, is_error: true, content: `Not run: this exact step was already tried ${repeats} times in this task, with the same input. Running it again would give the same answer.` }
              : await this.#runTool(conversation, run, spec, call);
        results.push(result);
        emit({ type: "tool_result", result });
      }
      // Going back and forth between the same two turns of steps is as stuck as repeating one.
      turns.push(calls.map((c) => `${c.name} ${JSON.stringify(c.input)}`).sort().join("\n"));
      const [a, b, c, d] = turns.slice(-4);
      const alternating = turns.length >= 4 && a === c && b === d && a !== b;
      conversation.messages.push({ role: "user", content: results });
      await this.#conversations.save(conversation);
      if ((repeated || alternating) && moveUp("repeat")) {
        turns.length = 0;
        await this.#conversations.save(conversation);
        continue;
      }
      if ((repeated || alternating) && nudge("repeat", results)) {
        turns.length = 0;
        await this.#conversations.save(conversation);
        continue;
      }
      if (repeated || alternating) {
        stop("repeat", repeated ? `Stopped: it tried the same step (${repeated.name}) again with the same input after being told it was repeating itself, so it is stuck. Say "continue" with a hint to try another way.` : `Stopped: it kept going back and forth between the same steps after being told it was repeating itself, so it is stuck. Say "continue" with a hint to try another way.`);
        return;
      }
      failingInARow = results.every((r) => r.is_error) ? failingInARow + 1 : 0;
      if (failingInARow >= failingSteps && moveUp("failing")) {
        await this.#conversations.save(conversation);
        continue;
      }
      if (failingInARow >= failingSteps && nudge("failing", results)) {
        failingInARow = failingSteps - 1;
        await this.#conversations.save(conversation);
        continue;
      }
      if (failingInARow >= failingSteps) {
        stop("failing", `Stopped: every step failed ${failingSteps} times in a row, so it is not getting anywhere. Read the last errors, then say "continue" with a hint, or fix what it needs.`);
        return;
      }
    }
  }

  /**
   * Starts a run in the background. Resolves once the message is saved;
   * `done` resolves when the whole run has finished.
   */
  async startRun(id: string, text: string, { keepTitle = false } = {}): Promise<{ conversation: Conversation; done: Promise<void> }> {
    const run = this.#run(id);
    if (run.running) throw new Error("The agent is still working in this conversation.");
    run.running = true; // claimed before the first await, so two starts cannot overlap
    run.abort = new AbortController();

    let conversation: Conversation | null;
    try {
      conversation = await this.#conversations.get(id);
      if (!conversation) throw new Error("Conversation not found.");
      if (!conversation.messages.length && !keepTitle) conversation.title = text.replace(/\s+/g, " ").slice(0, 60) || "New chat";
      conversation.messages.push({ role: "user", content: text });
      await this.#conversations.save(conversation);
    } catch (err) {
      run.running = false;
      throw err;
    }

    const conv = conversation;
    this.#emit(id, { type: "user", text, title: conv.title });
    this.#emit(id, { type: "status", running: true });

    return { conversation: conv, done: this.#finish(id, conv, run, this.#loop(conv, run)) };
  }

  /**
   * Picks up a run that was cut off, for example by the app closing. Tool calls
   * that never started are run now (asking first as usual); calls that had
   * started are reported to the model as interrupted, because they may have
   * partly happened and must not be repeated blindly.
   */
  async resumeRun(id: string, started: Set<string>, note = "Picked up where it stopped when the app closed."): Promise<{ conversation: Conversation; done: Promise<void> } | null> {
    const run = this.#run(id);
    if (run.running) throw new Error("The agent is already working in this conversation.");
    const conversation = await this.#conversations.get(id);
    if (!conversation) throw new Error("Conversation not found.");
    const last = conversation.messages.at(-1);
    if (!last) return null;
    const dangling = last.role === "assistant" && Array.isArray(last.content) ? (last.content.filter((b) => b.type === "tool_use") as ToolCall[]) : [];
    // A finished answer: nothing to resume.
    if (last.role === "assistant" && !dangling.length) return null;

    run.running = true;
    run.abort = new AbortController();
    this.#emit(id, { type: "resumed", text: note });
    this.#emit(id, { type: "status", running: true });

    const work = async () => {
      if (dangling.length) {
        const spec = await this.#resolveRun(conversation);
        const results: ToolResult[] = [];
        for (const call of dangling) {
          const result: ToolResult = started.has(call.id)
            ? {
                type: "tool_result",
                tool_use_id: call.id,
                is_error: true,
                content:
                  "The app closed while this was running, so it may have partly happened. Check what state things are in before doing it again.",
              }
            : await this.#runTool(conversation, run, spec, call);
          results.push(result);
          this.#emit(id, { type: "tool_result", result });
        }
        conversation.messages.push({ role: "user", content: results });
        await this.#conversations.save(conversation);
      }
      await this.#loop(conversation, run);
    };
    return { conversation, done: this.#finish(id, conversation, run, work()) };
  }

  #finish(id: string, conversation: Conversation, run: Run, work: Promise<void>): Promise<void> {
    return work
      .catch((err) => {
        console.error(`Run failed in conversation ${id}:`, err);
        // Kept on the conversation (it is saved just below), so a failure nobody was watching is still there to read.
        conversation.lastError = { text: describeError(err), at: new Date().toISOString() };
        this.#emit(id, { type: "error", text: describeError(err) });
      })
      .then(async () => {
        await this.#conversations.save(conversation);
      })
      .catch((err) => console.error(`Could not save conversation ${id}:`, err))
      .finally(() => {
        run.running = false;
        run.partial = [];
        this.#emit(id, { type: "status", running: false, usage: conversation.usage });
      });
  }

  /** A scheduled job runs in its own new conversation, with no one watching. */
  async runJob(job: Job) {
    const conversation = await this.#conversations.create({ title: `⏰ ${job.name}`, source: "schedule", jobId: job.id });
    const text = `[Scheduled job "${job.name}", started automatically at ${new Date().toString()}. No one is watching live. Do the task, then finish with a short report of what you did and anything that needs the user's attention.]\n\n${job.prompt}`;
    return this.startRun(conversation.id, text, { keepTitle: true });
  }
}
