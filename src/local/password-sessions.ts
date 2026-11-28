// Sessions for an installation protected by the one password.
//
// Signing in gives the browser a random value of its own. Only a fingerprint of it is kept, with the day it runs out,
// so the file cannot be used to sign in. Signing out forgets that one value, which ends that session at once; it used
// to be one fixed value for everyone, valid for thirty days whether or not anyone had signed out.
import crypto from "node:crypto";
import path from "node:path";
import { DATA, readJson, writeJson } from "./store.ts";

const DAYS = 30;
const MOST = 50;
const file = () => path.join(DATA, "password-sessions.json");
const print = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
interface Kept {
  print: string;
  until: number;
}

function load(now = Date.now()): Kept[] {
  const all = readJson<Kept[]>(file(), []);
  return Array.isArray(all) ? all.filter((s) => s && typeof s.print === "string" && s.until > now) : [];
}

export const passwordSessions = {
  /** A new session: the value to give the browser. The oldest are dropped past fifty. */
  start(now = Date.now()): string {
    const token = crypto.randomBytes(32).toString("hex");
    writeJson(file(), [...load(now), { print: print(token), until: now + DAYS * 86_400_000 }].slice(-MOST));
    return token;
  },
  /** Whether this value is a session that has neither run out nor been signed out. */
  has(token: string | undefined, now = Date.now()): boolean {
    if (!token) return false;
    const wanted = Buffer.from(print(token));
    return load(now).some((s) => s.print.length === wanted.length && crypto.timingSafeEqual(Buffer.from(s.print), wanted));
  },
  /** Signing out: this value stops working at once. */
  end(token: string | undefined): void {
    if (!token) return;
    const wanted = print(token);
    writeJson(file(), load().filter((s) => s.print !== wanted));
  },
  /** How long a session lasts, in seconds, for the cookie. */
  seconds: DAYS * 86_400,
};
