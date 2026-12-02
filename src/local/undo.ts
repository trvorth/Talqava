// Undo for an agent's file edits. Before the file tool changes a file, what was there is kept, so the owner can take
// one step back from the chat, whatever the agent did next. Only the file tool's own edits are kept this way; a
// command's changes are not (the work copy of a repository has its own undo, see git.ts).
//
// A step is undone only while the file is still as that step left it: undoing an older step under a newer one would
// throw the newer one away without saying so, so the newer steps are undone first. The idea of a snapshot per step
// follows OpenHands' and Cline's checkpoints (both MIT); the code is Talqava's own.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA } from "./store.ts";

const FOLDER = () => path.join(DATA, "undo");
/** Snapshots kept, newest first; older ones are let go. */
const KEEP = 300;
/** Files larger than this are not kept (the step still runs; it just cannot be undone from the chat). */
const MOST = 5_000_000;

interface Snapshot {
  step: string;
  conversation: string;
  file: string;
  shown: string;
  at: string;
  /** What was there before, or null when the step made a new file. */
  before: string | null;
  /** A fingerprint of what the step left, so a later change is noticed. */
  after: string;
  undone?: string;
}

const hash = (text: string) => crypto.createHash("sha256").update(text).digest("hex");
const where = (step: string) => path.join(FOLDER(), `${hash(step).slice(0, 32)}.json`);
const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);

/**
 * Keeps what a file holds before a step changes it, runs the change, and notes what the change left. Without a step
 * id (a tool used outside a run) the change simply runs.
 */
export function keptEdit<T>(step: { id?: string; conversation?: string }, file: string, shown: string, change: () => T): T {
  const before = read(file);
  const out = change();
  if (!step.id || (before?.length ?? 0) > MOST) return out;
  try {
    fs.mkdirSync(FOLDER(), { recursive: true, mode: 0o700 });
    const after = read(file) ?? "";
    // The first snapshot of a step wins: a step that changes the same file twice is undone to before it began.
    if (!fs.existsSync(where(step.id))) {
      const snap: Snapshot = { step: step.id, conversation: step.conversation ?? "", file, shown, at: new Date().toISOString(), before, after: hash(after) };
      fs.writeFileSync(where(step.id), JSON.stringify(snap), { mode: 0o600 });
    } else {
      const snap = JSON.parse(fs.readFileSync(where(step.id), "utf8")) as Snapshot;
      fs.writeFileSync(where(step.id), JSON.stringify({ ...snap, after: hash(after) }), { mode: 0o600 });
    }
    prune();
  } catch {
    // Keeping an undo is a convenience: the edit itself has happened and is reported as usual.
  }
  return out;
}

function prune() {
  const files = fs.readdirSync(FOLDER()).filter((f) => f.endsWith(".json"));
  if (files.length <= KEEP) return;
  const aged = files.map((f) => ({ f, t: fs.statSync(path.join(FOLDER(), f)).mtimeMs })).sort((a, b) => b.t - a.t);
  for (const { f } of aged.slice(KEEP)) fs.rmSync(path.join(FOLDER(), f), { force: true });
}

/** Whether a step of this conversation can be undone, and if not, why. */
export function undoable(conversation: string, step: string): { ok: true; shown: string } | { ok: false; why: string } {
  const file = where(step);
  if (!fs.existsSync(file)) return { ok: false, why: "That step was not kept, so it cannot be undone from here." };
  const snap = JSON.parse(fs.readFileSync(file, "utf8")) as Snapshot;
  if (snap.conversation !== conversation) return { ok: false, why: "That step was not kept, so it cannot be undone from here." };
  if (snap.undone) return { ok: false, why: `${snap.shown} was already put back.` };
  const now = read(snap.file);
  if (hash(now ?? "") !== snap.after) return { ok: false, why: `${snap.shown} has changed since this step. Undo the later changes to it first, or fix it by hand.` };
  return { ok: true, shown: snap.shown };
}

/** Puts a file back as it was before a step: its old words, or no file when the step made it. */
export function undoEdit(conversation: string, step: string): string {
  const can = undoable(conversation, step);
  if (!can.ok) throw new Error(can.why);
  const snap = JSON.parse(fs.readFileSync(where(step), "utf8")) as Snapshot;
  if (snap.before === null) fs.rmSync(snap.file, { force: true });
  else fs.writeFileSync(snap.file, snap.before);
  fs.writeFileSync(where(step), JSON.stringify({ ...snap, undone: new Date().toISOString() }), { mode: 0o600 });
  return snap.before === null ? `Removed ${snap.shown}, which this step had made.` : `Put ${snap.shown} back as it was before this step.`;
}
