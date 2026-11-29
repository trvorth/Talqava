// Agreeing to the Terms of Use: asked once when Talqava is first opened, and again when the terms change.
//
// The terms carry their own date ("Effective 29 November 2026"). The note of who agreed, and to which date, stays
// in the data folder on this computer; it is sent nowhere.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./env.ts";
import { DATA, readJson, writeJson } from "./store.ts";

const FILE = () => path.join(DATA, "terms-agreed.json");

interface Agreed {
  /** The date on the terms that were agreed to. */
  effective: string;
  at: string;
  by: string;
}

/** The date written at the top of the Terms of Use that ship with this copy of Talqava. */
export function termsEffective(): string {
  try {
    return /^\*Effective ([^*\n]+)\*/m.exec(fs.readFileSync(path.join(ROOT, "legal", "TERMS.md"), "utf8"))?.[1].trim() ?? "";
  } catch {
    return "";
  }
}

/** Whether the current terms have been agreed to on this computer, and whether an older version was. */
export function termsStatus() {
  const effective = termsEffective();
  const agreed = readJson<Agreed | null>(FILE(), null);
  const accepted = Boolean(agreed?.effective) && agreed!.effective === effective;
  return { effective, accepted, changed: Boolean(agreed?.effective) && !accepted, agreedAt: accepted ? agreed!.at : null };
}

/** Records that the terms now in force were agreed to. */
export function agreeToTerms(by: string) {
  fs.mkdirSync(DATA, { recursive: true });
  writeJson(FILE(), { effective: termsEffective(), at: new Date().toISOString(), by } satisfies Agreed);
  return termsStatus();
}
