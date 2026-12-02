// The legal hold, checked where things are deleted rather than by the kind of request: while it is on, nothing is
// deleted by anyone, through any route, app or agent (security finding F15).
import { getConfig } from "./store.ts";

export const underHold = (): boolean => getConfig().retention?.legalHold === true;

/** Throws, in plain words, when a legal hold is on. */
export function checkHold() {
  if (underHold()) throw new Error("A legal hold is on, so nothing can be deleted. An owner or administrator can turn it off under Security.");
}
