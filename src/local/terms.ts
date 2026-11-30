// Agreeing to the Terms of Use: asked once when Talqava is first opened, and again when the terms change.
//
// The terms carry their own date ("Effective 29 November 2026"). Who agreed, to which date and when is saved in
// Talqava's settings on this computer (config.json in the data folder), where Settings shows it.
//
// So that we, who make Talqava, can show that the terms were agreed to, a short record is also sent to talqava.com:
// a random number for this copy of Talqava, the date on the terms, when they were agreed to, and the version of
// Talqava. No name, email, address or content. If it cannot be sent (offline, the site down), the agreement still
// counts here, and sending is tried again later until it goes.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setting } from "../core/index.ts";
import { ROOT } from "./env.ts";
import { DATA, getConfig, readJson, saveConfig, type Config } from "./store.ts";

type Agreed = NonNullable<Config["termsAgreed"]>;

/** Where the answer was kept before it moved into the settings. Read once and moved across. */
const OLD_FILE = () => path.join(DATA, "terms-agreed.json");

/** Where the record of agreeing is sent. TALQAVA_TERMS_RECORD_URL=off stops sending (for a test copy or a company that forbids it). */
export const TERMS_RECORD_URL = () => setting("TERMS_RECORD_URL") || "https://talqava.com/wp-json/talqava/v1/terms-agreements";

/** The date written at the top of the Terms of Use that ship with this copy of Talqava. */
export function termsEffective(): string {
  try {
    return /^\*Effective ([^*\n]+)\*/m.exec(fs.readFileSync(path.join(ROOT, "legal", "TERMS.md"), "utf8"))?.[1].trim() ?? "";
  } catch {
    return "";
  }
}

/** The agreement saved in the settings, moving across one kept in the older file if there is one. */
function agreed(): Agreed | null {
  const kept = getConfig().termsAgreed;
  if (kept?.effective) return kept;
  const old = readJson<Agreed | null>(OLD_FILE(), null);
  if (!old?.effective) return null;
  saveConfig({ termsAgreed: old });
  try {
    fs.rmSync(OLD_FILE());
  } catch {}
  return old;
}

/** Whether the current terms have been agreed to on this computer, and whether an older version was. */
export function termsStatus() {
  const effective = termsEffective();
  const answer = agreed();
  const accepted = Boolean(answer?.effective) && answer!.effective === effective;
  return {
    effective,
    accepted,
    changed: Boolean(answer?.effective) && !accepted,
    agreedAt: accepted ? answer!.at : null,
    agreedBy: accepted ? answer!.by : null,
    recorded: accepted ? Boolean(answer!.sentAt) : false,
  };
}

/** Saves in the settings that the terms now in force were agreed to, then sends the record (without waiting for it). */
export function agreeToTerms(by: string) {
  fs.mkdirSync(DATA, { recursive: true });
  saveConfig({ termsAgreed: { effective: termsEffective(), at: new Date().toISOString(), by } });
  void sendTermsRecord().catch(() => {});
  return termsStatus();
}

/** This copy of Talqava's random number, made the first time it is needed. */
export function installId(): string {
  const kept = getConfig().installId;
  if (kept) return kept;
  const made = crypto.randomUUID();
  saveConfig({ installId: made });
  return made;
}

/** The version of Talqava that is running. */
export function appVersion(): string {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version ?? "");
  } catch {
    return "";
  }
}

/** Exactly what is sent: nothing more. */
export function termsRecord(answer: Agreed) {
  return { installId: installId(), termsEffective: answer.effective, agreedAt: answer.at, appVersion: appVersion() };
}

let sending = false;
/**
 * Sends the record of the current agreement to talqava.com if it has not gone yet. Called on agreeing, when
 * Talqava starts and every few hours, so one that failed goes when the computer is next online.
 * Returns whether the record is now sent.
 */
export async function sendTermsRecord(post: typeof fetch = fetch): Promise<boolean> {
  const url = TERMS_RECORD_URL();
  const answer = agreed();
  if (!answer?.effective || answer.effective !== termsEffective()) return false;
  if (answer.sentAt) return true;
  if (url === "off" || !/^https?:\/\//.test(url) || sending) return false;
  sending = true;
  try {
    const res = await post(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(termsRecord(answer)),
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
    });
    if (!res.ok) return false;
    // Only marked as sent if the agreement is still the same one: another may have been made meanwhile.
    const now = getConfig().termsAgreed;
    if (now?.at === answer.at) saveConfig({ termsAgreed: { ...now, sentAt: new Date().toISOString() } });
    return true;
  } catch {
    return false;
  } finally {
    sending = false;
  }
}

/** Tries a record not sent yet a minute after Talqava starts, then every three hours. */
export function keepSendingTermsRecord() {
  setTimeout(() => void sendTermsRecord().catch(() => {}), 60_000).unref();
  setInterval(() => void sendTermsRecord().catch(() => {}), 3 * 3600 * 1000).unref();
}
