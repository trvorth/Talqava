// Two floors under everything else an agent may do. Neither replaces approvals; both hold even when the owner has
// told an agent to run without asking.
//
// 1. Commands that are never run. A short list of commands whose damage cannot be undone or that reach past the
//    work at hand: wiping a disk or the home folder, switching the computer off, taking administrator rights,
//    running whatever a web address sends back, reading the computer's saved passwords. They are refused before an
//    approval is even offered, so nobody can wave one through by mistake. It reads the command line only: what a
//    script or a build started by the command goes on to do is not seen, so this is a floor, not a sandbox.
//
// 2. Saved secrets never reach the AI model. If a key, a token or a password that Talqava holds turns up in what a
//    tool returns (a settings file printed out, an error that echoes a request), it is replaced before the model or
//    the session's record sees it.
//
// Both ideas are common to agent tools; the particular lists here are Talqava's own. PicoClaw (MIT) does the same two
// things and was the prompt to add them.
import type { ToolOutput } from "../core/index.ts";
import { getConfig } from "./store.ts";
import { setting } from "../core/brand.ts";
import { heldVaultKey } from "./vault.ts";
import { secretForms } from "../core/tools/http.ts";

/** A command that is never run, with what it would do, in plain words. */
const NEVER: [RegExp, string][] = [
  // Deleting everything: the whole disk, the home folder, or wherever the command happens to be run.
  [/\brm\s+(?:-{1,2}[\w-]+\s+)*["']?(?:\/|~|\$HOME|\$\{HOME\}|\/(?:Users|home|System|Library|etc|var|usr|bin|sbin|opt|Applications|private)|[A-Za-z]:\\?)\/?\*?["']?(?=\s|$|[;&|])|\brm\b[^;&|]*--no-preserve-root\b/i, "delete the whole disk, your home folder or a system folder"],
  [/\brm\s+(?:-[a-z-]*\s+)*-[a-z]*r[a-z]*\s+(?:-[a-z-]*\s+)*["']?\.{1,2}\/?["']?(?:\s|$|;|&|\|)/i, "delete everything in the folder it is run from, or the folder above it"],
  [/\b(?:rd|rmdir)\s+\/s\b.*\b[A-Za-z]:\\?(?:\s|$)|\bformat\s+[A-Za-z]:|\bdel\s+\/[a-z]\s.*\b[A-Za-z]:\\\*?/i, "erase a whole drive"],
  // Disks and partitions.
  [/\bmkfs(?:\.\w+)?\b|\bfdisk\b|\bparted\b|\bdiskutil\s+(?:erase|partition|zero|secureErase|reformat)\w*|\bwipefs\b/i, "erase or re-partition a disk"],
  [/\bdd\b[^|;&]*\bof=\/dev\/|>\s*\/dev\/(?:sd|hd|nvme|disk|rdisk|mmcblk)\w*/i, "write straight over a disk"],
  // Switching the computer off, or stopping everything on it.
  [/(?:^|[;&|]\s*|\bsudo\s+)(?:shutdown|reboot|halt|poweroff)\b|\binit\s+[06]\b|\bsystemctl\s+(?:poweroff|reboot|halt)\b|\bosascript\b.*\b(?:shut down|restart)\b/i, "switch the computer off or restart it"],
  [/:\s*\(\s*\)\s*\{[^}]*:\s*\|\s*:[^}]*\}\s*;\s*:/, "start copies of itself without end until the computer stops"],
  [/\bkill(?:all)?\s+(?:-(?:9|KILL|s\s+KILL)\s+)?-1\b/i, "stop every program you are running"],
  // Administrator rights: an agent has no business taking them, and cannot give the password anyway.
  [/(?:^|[;&|(]\s*|\bthen\s+|\bdo\s+)(?:sudo|doas|pkexec)\b|\bsu\s+(?:-\s*)?(?:root\b|$)/i, "take administrator rights"],
  [/\bch(?:mod|own)\s+(?:-[a-z]*R[a-z]*\s+)[^;&|]*\s["']?(?:\/|~|\$HOME)["']?(?:\s|$|;|&|\|)/i, "change who may use every file on the disk or in your home folder"],
  // Running whatever a web address sends back.
  [/\b(?:curl|wget|fetch)\b[^;&]*\|\s*(?:sudo\s+)?(?:ba|z|k|da|fi)?sh\b|\b(?:ba|z)?sh\s+(?:-c\s+)?["']?\$\(\s*(?:curl|wget)\b|\b(?:ba|z)?sh\s+<\(\s*(?:curl|wget)\b|\biex\b[^;]*\b(?:iwr|irm|invoke-webrequest|invoke-restmethod|downloadstring)\b|\b(?:iwr|irm|invoke-webrequest|invoke-restmethod)\b[^;]*\|\s*iex\b/i, "download a program from the web and run it unseen"],
  [/\bpowershell(?:\.exe)?\b[^;]*\s-e(?:nc(?:odedcommand)?)?\s+[A-Za-z0-9+/=]{20,}/i, "run a hidden, encoded command"],
  // The computer's saved passwords and keys.
  [/\bsecurity\s+(?:find-(?:generic|internet)-password|dump-keychain|export)\b|\bcmdkey\s+\/list\b|\bsecret-tool\s+(?:lookup|search)\b/i, "read the passwords saved on this computer"],
  [/\b(?:cat|less|more|head|tail|cp|scp|base64|xxd|strings|open)\b[^;&|]*(?:\.ssh\/id_[\w-]+(?![\w-])(?!\.pub\b)|\.aws\/credentials\b|\.gnupg\/|\.netrc\b|Login Data\b|Cookies\b.*(?:Chrome|Firefox|Safari))/i, "read private keys or sign-ins kept on this computer"],
  // History that cannot be got back.
  [/\bgit\s+push\b[^;&|]*\s(?:--force(?!-with-lease)\b|-f\b)[^;&|]*\b(?:main|master|production|release)\b|\bgit\s+push\b[^;&|]*\b(?:main|master|production|release)\b[^;&|]*\s(?:--force(?!-with-lease)\b|-f\b)/i, "overwrite the main history of a repository for everyone"],
];

/**
 * The parts of a command line that each run on their own: the steps between ; && || | & and line breaks, what runs
 * inside $( ) and backticks, and the script handed to `sh -c` / `bash -c`. Quotes are respected, so a ; inside a
 * quoted message does not split it. Reading a command in parts follows opencode's bash permission check and
 * OpenHands' command analysis (both MIT); the code is Talqava's own.
 */
export function commandParts(command: string, depth = 0): string[] {
  const parts: string[] = [];
  const inner: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  const push = () => {
    if (current.trim()) parts.push(current.trim());
    current = "";
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (ch === "\\" && quote !== "'") {
      current += ch + (command[i + 1] ?? "");
      i++;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      // $( ) and backticks still run inside double quotes.
      else if (quote === '"' && (ch === "`" || (ch === "$" && command[i + 1] === "("))) {
        const end = closing(command, i);
        inner.push(command.slice(ch === "`" ? i + 1 : i + 2, end));
        current += command.slice(i, end + 1);
        i = end;
        continue;
      }
      current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
    } else if (ch === "`" || (ch === "$" && command[i + 1] === "(" && command[i + 2] !== "(")) {
      const end = closing(command, i);
      inner.push(command.slice(ch === "`" ? i + 1 : i + 2, end));
      current += command.slice(i, end + 1);
      i = end;
    } else if (ch === ";" || ch === "\n" || ch === "|" || (ch === "&" && command[i + 1] !== ">" && command[i - 1] !== ">")) {
      push();
      if ((ch === "|" || ch === "&") && command[i + 1] === ch) i++;
    } else if (ch === ")") {
      // The end of a subshell ends its step.
      push();
    } else if ((ch === "(" || ch === "{" || ch === "}") && !current.trim()) {
      // A subshell or group opening a step: the step starts after it.
    } else current += ch;
  }
  push();
  // The script given to a shell's -c runs as a command line of its own.
  for (const part of parts) {
    const script = /^(?:\w+=\S*\s+)*(?:\S*\/)?(?:ba|z|k|da|fi)?sh\s+(?:-\w+\s+)*-c\s+(["'])([\s\S]*)\1/.exec(part);
    if (script) inner.push(script[2]);
  }
  if (depth < 4) for (const text of inner) parts.push(...commandParts(text, depth + 1));
  return parts;
}

/** Where the $( or ` that starts at `from` ends. */
function closing(text: string, from: number): number {
  if (text[from] === "`") {
    const end = text.indexOf("`", from + 1);
    return end < 0 ? text.length : end;
  }
  let level = 0;
  for (let i = from + 1; i < text.length; i++) {
    if (text[i] === "(") level++;
    else if (text[i] === ")" && --level === 0) return i;
  }
  return text.length;
}

const DOWNLOADS = /\b(?:curl|wget|iwr|invoke-webrequest)\b/i;

/** A file a step downloads, by name, when it saves one. */
function downloadedFile(part: string): string | null {
  if (!DOWNLOADS.test(part)) return null;
  const named = /(?:\s-o\s*|\s-O\s+|\s--output(?:-document)?[=\s]|\s-OutFile\s+|>\s*)["']?([^\s"';&|]+)/i.exec(part);
  // curl's -O takes no name, so what follows it is the address.
  if (named && !/^https?:/i.test(named[1])) return named[1].replace(/^\.\//, "");
  // wget and curl -O keep the name at the end of the address.
  if (/\bwget\b/i.test(part) || /\s-O(?:\s|$)/.test(part)) {
    const url = /https?:\/\/[^\s"']+\/([^\s"'/?#]+)/i.exec(part);
    if (url) return url[1];
  }
  return null;
}

/** Steps that run a downloaded file: a shell given the file, the file itself, or making it runnable. */
const runsFile = (part: string, file: string) => {
  const f = file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^(?:sudo\\s+)?(?:(?:\\S*\\/)?(?:ba|z|k|da|fi)?sh|source|\\.|python3?|node|perl|ruby|pwsh|powershell|chmod\\s+(?:[+\\w]*x\\w*|[0-7]*[1357][0-7]{0,2}))\\s+(?:-\\w+\\s+)*["']?(?:\\.\\/)?${f}["']?(?:\\s|$)|^["']?\\.\\/${f}["']?(?:\\s|$)`, "i").test(part);
};

const REFUSAL = (would: string) => `Refused: this command would ${would}. Talqava never runs it, with or without approval. If the task really needs this, stop and tell the owner what you were trying to do.`;

/** Why a command is never run, in plain words; nothing when it may go on to the usual approval. */
export function refusedCommand(command: unknown): string | null {
  const text = String(command ?? "");
  if (!text.trim()) return null;
  // Looked at as written, again with line breaks and runs of spaces closed up, so spacing tricks change nothing, and
  // then part by part, so a step hidden in $( ), backticks or `sh -c` is judged like any other.
  const flat = text.replace(/\\\r?\n/g, " ").replace(/\s+/g, " ");
  const parts = commandParts(text);
  for (const line of new Set([text, flat, ...parts])) {
    for (const [pattern, would] of NEVER) if (pattern.test(line)) return REFUSAL(would);
  }
  // Downloading a file and then running it is the same as piping the web into a shell, in two steps.
  const fetched: string[] = [];
  for (const part of parts) {
    if (fetched.some((file) => runsFile(part, file))) return REFUSAL("download a program from the web and run it unseen");
    const file = downloadedFile(part);
    if (file) fetched.push(file);
  }
  return null;
}

/** Commands whose real steps cannot be read from the command line: they always ask a person, and are never remembered. */
const UNREADABLE: [RegExp, string][] = [
  [/(?:^|[;&|(`]\s*|\$\(\s*)eval\b/, "it builds the command to run while it runs (eval)"],
  [/\b(?:base64\s+(?:-d|-D|--decode)|xxd\s+-r|openssl\s+(?:enc\s+)?-?base64\s+-d|uudecode|rev\b)[^;&]*\|\s*(?:sudo\s+)?(?:\S*\/)?(?:ba|z|k|da|fi)?sh\b/i, "it decodes hidden text and runs it"],
  [/\b(?:ba|z|k|da|fi)?sh\s+(?:-\w+\s+)*-c\s+["']?\$(?!\()/, "it runs whatever a variable holds"],
  [/\b(?:ba|z|k|da|fi)?sh\s+(?:-\w+\s+)*-c\s+["']?\$\(/, "it runs whatever another command prints"],
  [/\bprintf\s+["'][^"']*\\(?:x[0-9a-f]{2}|[0-7]{3})[^;&]*\|\s*(?:\S*\/)?(?:ba|z|k|da|fi)?sh\b/i, "it spells out hidden text and runs it"],
  [/\b(?:python3?|perl|ruby|node)\s+-\w*[ce]\w*\s+["'][^"']*\b(?:exec|eval|b64decode|decode\(|system\(|child_process|subprocess)\b/i, "it runs code that builds and runs other code"],
  [/\|\s*(?:sudo\s+)?(?:\S*\/)?(?:ba|z|k|da|fi)?sh\s*(?:-s\b[^;&|]*)?$/m, "it pipes text into a shell"],
];

/**
 * Why a command cannot be read from its text alone, or null. Such a command is not refused (it may be fine), but it
 * always asks a person first, even with auto approval or an earlier "always allow", and the answer is not saved.
 */
export function unreadableCommand(command: unknown): string | null {
  const text = String(command ?? "");
  if (!text.trim()) return null;
  for (const line of new Set([text, ...commandParts(text)])) for (const [pattern, why] of UNREADABLE) if (pattern.test(line)) return `This command always asks first: ${why}, so what it really does cannot be read from it.`;
  return null;
}

/** Keys of a saved connection that hold something secret. */
const SECRET_NAME = /token|secret|password|passwd|api[_-]?key|^key$|private|credential/i;
const HIDDEN = "[hidden: a key saved in Talqava]";

/** Every secret Talqava holds, longest first: AI service keys, stored keys, tokens of connected services, sites and bots. */
export function savedSecrets(): string[] {
  const cfg = getConfig() as ReturnType<typeof getConfig> & { telegramChat?: { token?: string }; backup?: { key?: string }; githubToken?: string };
  const found = new Set<string>();
  // Short values are left alone: replacing every "1234" in a result would mangle it, and a secret that short protects nothing.
  const add = (v: unknown) => typeof v === "string" && v.trim().length >= 12 && found.add(v.trim());
  add(cfg.apiKey);
  add(process.env.ANTHROPIC_API_KEY);
  for (const p of cfg.providers ?? []) add(p.apiKey);
  for (const s of Object.values(cfg.secrets ?? {})) add((s as { value?: string }).value);
  for (const c of cfg.connections ?? []) for (const [k, v] of Object.entries(c.values ?? {})) if (SECRET_NAME.test(k)) add(v);
  for (const m of cfg.mcpServers ?? []) add(m.token);
  for (const w of cfg.wordpress ?? []) add(w.password);
  add(cfg.telegramChat?.token);
  add(cfg.backup?.key);
  add(cfg.sessionSecret);
  add(setting("VAULT_KEY"));
  add(heldVaultKey());
  // Every other secret-named setting too, found by walking the whole settings file, so a new one is covered without
  // being listed here: the account session, the SSO client secret, the audit feed's secret, extra AI keys (F119).
  const walk = (v: unknown, secretName: boolean, depth: number): void => {
    if (depth > 6) return;
    if (typeof v === "string") {
      if (secretName) add(v), addKeyFile(v);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, secretName, depth + 1));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, secretName || SECRET_NAME.test(k) || /keys$/i.test(k), depth + 1);
  };
  // A Google service-account file is one long setting: its private key, and each line of it, are hidden on their own (F118).
  const addKeyFile = (v: string) => {
    if (!v.includes("private_key")) return;
    try {
      const pk = (JSON.parse(v) as { private_key?: unknown }).private_key;
      if (typeof pk === "string") add(pk), pk.split("\n").forEach(add);
    } catch {}
  };
  walk(cfg, false, 0);
  for (const p of cfg.providers ?? []) addKeyFile(String(p.apiKey ?? ""));
  return [...found].sort((a, b) => b.length - a.length);
}

/** Text with every saved secret taken out. */
export function withoutSecrets(text: string, secrets = savedSecrets()): string {
  // Each secret in every form a service might echo it back in (URL-encoded, JSON- or HTML-escaped, base64) (F77).
  let out = text;
  for (const s of secrets) for (const form of secretForms(s)) if (out.includes(form)) out = out.split(form).join(HIDDEN);
  return out;
}

/** What a tool returned, with every saved secret taken out before the model or the session's record sees it. */
export function hideSecrets(output: ToolOutput): ToolOutput {
  const secrets = savedSecrets();
  if (!secrets.length) return output;
  if (typeof output === "string") return withoutSecrets(output, secrets);
  if (!Array.isArray(output)) return output;
  return output.map((part) => (part.type === "text" ? { ...part, text: withoutSecrets(part.text, secrets) } : part)) as ToolOutput;
}
