// The app contract: what every Talqava app says about itself before it can be added.
//
// An app is a folder with a talqava-app.json at its top. Office reads it to show, before anything changes, what the
// app keeps, what it may use and who made it; and it keeps the app to the permissions it lists, whatever its code
// asks for. Nothing here depends on Office, so app makers can check a manifest on their own computer.

/** What an app may ask Office for. Anything not listed here is refused. */
export const PERMISSIONS = {
  "contacts.read": "See the people and companies in Contacts",
  "contacts.write": "Add, change and remove people and companies in Contacts, and write notes about them",
  "sales.read": "See the deals in your sales pipeline",
  "sales.write": "Add, change and remove deals",
  "files.read": "See your documents, notes, pages and files",
  "files.write": "Make and change documents, notes, pages and files",
  "team.ask": "Hand work to your team. You see the task and say yes before it starts",
} as const;
export type Permission = keyof typeof PERMISSIONS;

export interface Manifest {
  /** Lower case letters, digits and dashes, starting with a letter. Never changes once an app is published. */
  id: string;
  /** The short name on the Apps page, e.g. "Contacts". */
  name: string;
  /** The full name, e.g. "Talqava Contacts". */
  full?: string;
  /** major.minor.patch. A higher version replaces a lower one; what the app holds is kept. */
  version: string;
  /** One sentence: what the app is for. */
  about: string;
  /** The name of one of Office's icons. */
  glyph?: string;
  /** Who made it, and the licence its code is under. */
  maker: string;
  licence: string;
  /** Where its code can be read. */
  source?: string;
  /** In plain words, shown before the app is added. */
  keeps: string;
  uses: string;
  team: string;
  permissions: Permission[];
  /**
   * How the app draws its screens. "frame": its own page, entry, in a sealed frame that can reach nothing but Office,
   * and Office only for what permissions allow. "office": Office draws them; only Talqava's own apps may say this,
   * while their screens move out of Office.
   */
  screens: "frame" | "office";
  /**
   * The page Office opens in the frame, when screens is "frame". An "office" app may name one too, for the screens
   * that have already moved into it; Office draws the rest.
   */
  entry?: string;
  /** The oldest Office it works with. */
  office?: string;
  /** For an "office" app with an entry: which of Office's own screens it now draws in its frame. */
  frames?: Frame[];
}

/** Office's screens that have moved, or are moving, into an app's own frame. */
export const FRAMES = ["notes", "docs", "library", "workspace", "sheets", "slides", "office"] as const;
export type Frame = (typeof FRAMES)[number];

const ID = /^[a-z][a-z0-9-]{1,30}$/;
const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}(\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}){0,4}$/;
const words = (v: unknown, most: number) => typeof v === "string" && v.trim().length > 0 && v.length <= most;

/** The problems with a manifest, in plain sentences; none means it is fine. */
export function manifestProblems(m: any): string[] {
  const out: string[] = [];
  if (!m || typeof m !== "object") return ["talqava-app.json is not a JSON object."];
  if (typeof m.id !== "string" || !ID.test(m.id)) out.push("id must be 2 to 31 lower case letters, digits or dashes, starting with a letter.");
  if (typeof m.version !== "string" || !VERSION.test(m.version)) out.push("version must look like 1.0.0.");
  for (const [key, most] of [["name", 40], ["about", 200], ["maker", 80], ["licence", 40], ["keeps", 300], ["uses", 300], ["team", 300]] as const) if (!words(m[key], most)) out.push(`${key} must be words, at most ${most} letters.`);
  for (const key of ["full", "glyph", "source", "office"]) if (m[key] !== undefined && !words(m[key], 200)) out.push(`${key}, when given, must be words.`);
  if (m.source !== undefined && !/^https:\/\//.test(m.source)) out.push("source must be an https address.");
  if (!Array.isArray(m.permissions)) out.push("permissions must be a list; an app that needs none lists none: [].");
  else for (const p of m.permissions) if (!Object.hasOwn(PERMISSIONS, p)) out.push(`"${p}" is not a permission. The permissions are: ${Object.keys(PERMISSIONS).join(", ")}.`);
  if (m.screens !== "frame" && m.screens !== "office") out.push('screens must be "frame" or "office".');
  if ((m.screens === "frame" || m.entry !== undefined) && (typeof m.entry !== "string" || !FILE.test(m.entry) || !m.entry.endsWith(".html"))) out.push("entry must name the app's .html page.");
  if (m.frames !== undefined && (m.screens !== "office" || !m.entry || !Array.isArray(m.frames) || m.frames.some((f: unknown) => !FRAMES.includes(f as Frame)))) out.push(`frames, when given, lists Office screens an "office" app with an entry now draws: ${FRAMES.join(", ")}.`);
  if (m.office !== undefined && !VERSION.test(m.office)) out.push("office, when given, must look like 0.1.0.");
  return out;
}

/** Throws the first problem, or gives the manifest back typed. */
export function checkManifest(m: unknown): Manifest {
  const problems = manifestProblems(m);
  if (problems.length) throw new Error(`This app's talqava-app.json is not right: ${problems.join(" ")}`);
  return m as Manifest;
}

/** Compares two versions: below zero when a is older. */
export function compareVersions(a: string, b: string): number {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** Whether a name is fine as a file inside a package. */
export const fileNameOk = (name: string) => FILE.test(name) && !name.split("/").some((p) => p === "." || p === "..");
