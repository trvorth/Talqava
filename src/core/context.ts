// Keeping long runs cheap. Every step of a run sends the whole conversation to the model again, so a large tool
// output read early on is paid for again at every later step. Once the agent has used an output, it rarely needs
// all of it; this shortens old, large outputs in what is sent (never in what is saved, so the owner still sees
// everything) and keeps the latest ones whole.
//
// Shortening is done in batches, not one output at a time: changing an early part of the conversation means the
// model service has to read it afresh instead of from its cache, so the boundary moves only every few steps.
import type { Message, ToolResult } from "./types.ts";

export interface TrimOptions {
  /** The newest outputs that always stay whole. */
  keepRecent?: number;
  /** How many outputs the boundary moves at a time, so the service's cache is broken rarely. */
  batch?: number;
  /** Outputs shorter than this (in characters) are left alone: shortening them saves too little. */
  minChars?: number;
  /** How much of a shortened output is kept (its start and its end). */
  keepChars?: number;
}

export interface Trimmed {
  messages: Message[];
  /** How many outputs were shortened, and how many characters that left out. */
  outputs: number;
  chars: number;
}

const DEFAULTS = { keepRecent: 6, batch: 6, minChars: 2_000, keepChars: 600 };
/** An image costs roughly this many characters' worth of tokens. */
const IMAGE_CHARS = 5_000;

export const SHORTENED = (chars: number) =>
  `[Shortened to save cost: this output was ${chars.toLocaleString("en-US")} characters and was used in an earlier step. Run the step again if you need all of it.]`;

type Part = { type: string; text?: string };

function sizeOf(content: ToolResult["content"]): number {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  return (content as Part[]).reduce((n, p) => n + (p.type === "text" ? (p.text ?? "").length : p.type === "image" ? IMAGE_CHARS : 0), 0);
}

function textOf(content: ToolResult["content"]): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as Part[]).map((p) => (p.type === "text" ? p.text : p.type === "image" ? "[An image was here.]" : "")).filter(Boolean).join("\n");
}

function shorten(content: ToolResult["content"], keep: number): string {
  const text = textOf(content);
  const head = Math.ceil((keep * 2) / 3);
  const tail = keep - head;
  return `${text.slice(0, head)}\n…\n${SHORTENED(sizeOf(content))}\n…\n${tail > 0 ? text.slice(-tail) : ""}`;
}

/**
 * The conversation as it should be sent: old, large tool outputs shortened, everything else as it is. Returns
 * the same array when nothing changes. Errors stay whole (they are short, and say what went wrong).
 */
export function trimOldResults(messages: Message[], options: TrimOptions = {}): Trimmed {
  const { keepRecent, batch, minChars, keepChars } = { ...DEFAULTS, ...options };
  let total = 0;
  for (const m of messages) if (m.role === "user" && Array.isArray(m.content)) for (const b of m.content) if (b.type === "tool_result") total++;
  // Only outputs before this point are shortened; it moves a whole batch at a time.
  const boundary = Math.max(0, Math.floor((total - keepRecent) / batch) * batch);
  if (!boundary) return { messages, outputs: 0, chars: 0 };

  let index = 0;
  let outputs = 0;
  let chars = 0;
  const out = messages.map((m) => {
    if (m.role !== "user" || !Array.isArray(m.content)) return m;
    let changed = false;
    const content = m.content.map((b) => {
      if (b.type !== "tool_result") return b;
      const old = index++ < boundary;
      const size = sizeOf(b.content);
      if (!old || b.is_error || size < minChars) return b;
      const short = shorten(b.content, keepChars);
      changed = true;
      outputs++;
      chars += Math.max(0, size - short.length);
      return { ...b, content: short };
    });
    return changed ? { ...m, content } : m;
  });
  return outputs ? { messages: out, outputs, chars } : { messages, outputs: 0, chars: 0 };
}

// ---------- condensing a long run ----------
// Shortening old outputs is not enough on a run long enough to fill the model's memory. Then the earlier part of the
// run is summarized by the model itself, and the summary is sent in its place, followed by the latest steps whole.
// Anthropic's models do this on their side (compaction), so this is for every other model. The saved conversation
// stays whole. The idea follows OpenHands' summarizing condenser (MIT); the code is Talqava's own.

/** The summary that stands in for the start of a run, and how many saved messages it covers. */
export interface Condensed {
  upTo: number;
  summary: string;
}

/** Roughly how many characters a list of messages comes to. */
export function charsOf(messages: Message[]): number {
  let n = 0;
  for (const m of messages) {
    if (typeof m.content === "string") n += m.content.length;
    else for (const b of m.content as { type: string; text?: string; input?: unknown; content?: ToolResult["content"]; thinking?: string }[]) {
      if (b.type === "text") n += (b.text ?? "").length;
      else if (b.type === "tool_use") n += JSON.stringify(b.input ?? {}).length + 40;
      else if (b.type === "tool_result") n += sizeOf(b.content ?? "");
      else if (b.type === "thinking") n += (b.thinking ?? "").length;
      else if (b.type === "image") n += IMAGE_CHARS;
      else n += 200;
    }
  }
  return n;
}

/**
 * Where to cut: the index of an assistant message, so the kept part starts with the model's own step and every tool
 * result kept still follows the step that asked for it. The kept part is at most `keepChars`, and at least the last
 * step. Null when there is nothing worth summarizing.
 */
export function cutPoint(messages: Message[], from: number, keepChars: number): number | null {
  let kept = 0;
  let cut: number | null = null;
  for (let i = messages.length - 1; i > from; i--) {
    kept += charsOf([messages[i]]);
    if (messages[i].role !== "assistant") continue;
    if (cut !== null && kept > keepChars) break;
    cut = i;
  }
  return cut !== null && cut > from + 1 ? cut : null;
}

/** Messages as a plain record for the summarizer, each part kept short. */
export function asRecord(messages: Message[], most = 4_000): string {
  const lines: string[] = [];
  for (const m of messages) {
    const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : (m.content as { type: string; text?: string; name?: string; input?: unknown; content?: ToolResult["content"]; is_error?: boolean }[]);
    for (const b of blocks) {
      const cut = (t: string) => (t.length > most ? `${t.slice(0, most)} …[${t.length - most} more characters]` : t);
      if (b.type === "text" && b.text) lines.push(`${m.role === "user" ? "PERSON" : "AGENT"}: ${cut(b.text)}`);
      else if (b.type === "tool_use") lines.push(`AGENT STEP ${b.name}: ${cut(JSON.stringify(b.input ?? {}))}`);
      else if (b.type === "tool_result") lines.push(`${b.is_error ? "STEP FAILED" : "STEP RESULT"}: ${cut(textOf(b.content ?? ""))}`);
    }
  }
  return lines.join("\n");
}

export const CONDENSE_SYSTEM =
  "You condense the record of an agent's work so it can carry on with less to read. Write a summary in plain words that keeps everything needed to finish the task: the person's request and every instruction they gave, in their own words; what has been done, with the exact names of files, pages, records and ids involved; what was found, with key facts and numbers; what failed and why; what is left to do. Leave out dead ends that taught nothing. Do not invent anything. Write only the summary.";

/** The conversation as sent once condensed: the first message (the request), the summary, then the latest steps whole. */
export function withSummary(messages: Message[], condensed: Condensed): Message[] {
  const first = messages[0];
  const note = { type: "text" as const, text: `[The earlier part of this task was condensed to fit; a summary of it follows. Carry on from where it ends.]\n\n${condensed.summary}` };
  const opening: Message = first && first.role === "user" && condensed.upTo > 1
    ? { role: "user", content: [...(typeof first.content === "string" ? [{ type: "text" as const, text: first.content }] : (first.content as never[]).filter((b: { type: string }) => b.type !== "tool_result")), note] as never }
    : { role: "user", content: [note] as never };
  return [opening, ...messages.slice(condensed.upTo)];
}
