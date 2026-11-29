// The public catalogue: agents other people have shared at github.com/Talqava/catalogue, each one tested there
// before it is listed. This file fetches the catalogue's list, shows what adding an agent would do, and adds it.
//
// Nothing here trusts the catalogue's tests alone. Before an agent is shown in full or added, its file is fetched,
// compared with the fingerprint in the list, read with this app's own reader and put through this app's own
// checks, plus the catalogue's limits (it asks first, it has a spending limit, it runs no commands and uses no
// stored keys). The list is fetched only when the owner asks to see it: the request goes to GitHub.
import crypto from "node:crypto";
import path from "node:path";
import { parse } from "yaml";
import { parseBot } from "../core/index.ts";
import type { Bot } from "../core/index.ts";
import { DATA, readJson, writeJson } from "./store.ts";
import { loadCrew, saveBot } from "./crew.ts";
import { orgs } from "./orgs.ts";
import { checkListing } from "./marketplace.ts";
import type { Listing } from "./marketplace.ts";

/** Where the catalogue is read from. Tests point this at a stand-in. */
const base = () => (process.env.TALQAVA_CATALOGUE || "https://raw.githubusercontent.com/Talqava/catalogue").replace(/\/+$/, "");
const LIST_FILE = path.join(DATA, "catalogue.json");
const ADDED_FILE = path.join(DATA, "catalogue-added.json");
const FRESH_FOR = 60 * 60 * 1000;
const MAX_LIST_BYTES = 2_000_000;
const MAX_FILE_BYTES = 20_000;

/** What an agent from the catalogue may use. Commands, stored keys, the browser and connections are not offered. */
export const CATALOGUE_POWERS = ["web", "files", "memory", "skills", "search", "schedule"];

export interface CatalogueListing {
  /** "<publisher>/<name>", as in the catalogue. */
  id: string;
  file: string;
  title: string;
  category: string;
  summary: string;
  by: string;
  publisher: string;
  madeByTalqava: boolean;
  version: string;
  licence: string;
  will: string[];
  wont: string[];
  canUse: string[];
  spendPerTask: number | null;
  stepsPerTask: number | null;
  sha256: string;
}

export interface CatalogueList {
  listings: CatalogueListing[];
  /** When the catalogue built this list, and the version of Talqava Office it was tested with. */
  built: string | null;
  testedWith: string | null;
  /** When this copy was fetched. */
  fetched: string;
  /** True when GitHub could not be reached and this is the copy kept from last time. */
  kept?: boolean;
}

const text = (value: unknown, most: number) => (typeof value === "string" ? value.trim().slice(0, most) : "");
const lines = (value: unknown) => (Array.isArray(value) ? value.filter((v) => typeof v === "string").map((v) => (v as string).trim().slice(0, 200)).filter(Boolean).slice(0, 20) : []);

/** One row of the list, cleaned. A row that is not usable is left out. */
function clean(row: unknown): CatalogueListing | null {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  const id = text(r.id, 100);
  const file = text(r.file, 120);
  const sha256 = text(r.sha256, 64);
  if (!/^[a-z0-9-]{1,40}\/[a-z0-9-]{3,50}$/.test(id) || file !== `agents/${id}.yaml` || !/^[a-f0-9]{64}$/.test(sha256)) return null;
  const title = text(r.title, 60);
  const summary = text(r.summary, 220);
  if (!title || !summary) return null;
  const publisher = id.split("/")[0];
  return {
    id,
    file,
    title,
    category: text(r.category, 40) || "Other",
    summary,
    by: text(r.by, 60) || publisher,
    publisher,
    madeByTalqava: publisher === "talqava",
    version: text(r.version, 12),
    licence: text(r.licence, 20),
    will: lines(r.will),
    wont: lines(r.wont),
    canUse: lines(r.can_use),
    spendPerTask: typeof r.spend_per_task === "number" ? r.spend_per_task : null,
    stepsPerTask: typeof r.steps_per_task === "number" ? r.steps_per_task : null,
    sha256,
  };
}

async function fetchText(url: string, most: number): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { accept: "application/json, text/plain" }, redirect: "error" });
  } catch {
    throw new Error("The catalogue could not be reached. Check that this computer is online, then try again.");
  }
  if (!res.ok) throw new Error(res.status === 404 ? "That is no longer in the catalogue." : `The catalogue did not answer (GitHub said ${res.status}). Try again in a few minutes.`);
  const body = await res.text();
  if (Buffer.byteLength(body, "utf8") > most) throw new Error("The catalogue sent more than expected, so it was not used.");
  return body;
}

let held: CatalogueList | null = null;

/**
 * The catalogue's list. Fetched from GitHub at most once an hour (or when `again` is true); if GitHub cannot be
 * reached, the copy kept from last time is given, marked as kept. With no copy at all, the reason is thrown.
 */
export async function catalogueList(again = false): Promise<CatalogueList> {
  if (!again && held && Date.now() - Date.parse(held.fetched) < FRESH_FOR) return held;
  try {
    const data = JSON.parse(await fetchText(`${base()}/published/index.json`, MAX_LIST_BYTES)) as Record<string, unknown>;
    if (data?.format !== "talqava-catalogue" || !Array.isArray(data.listings)) throw new Error("The catalogue's list is not in the form this version of Talqava Office reads. Updating Talqava Office may help.");
    const listings = (data.listings as unknown[]).slice(0, 2000).map(clean).filter((l): l is CatalogueListing => l !== null);
    held = { listings, built: text(data.built, 40) || null, testedWith: text(data.tested_with, 40) || null, fetched: new Date().toISOString() };
    writeJson(LIST_FILE, held);
    return held;
  } catch (err) {
    const kept = held ?? readJson<CatalogueList | null>(LIST_FILE, null);
    if (kept?.listings?.length) return { ...kept, kept: true };
    throw err;
  }
}

/** Forgets the copy held in memory. For tests. */
export function forgetCatalogue() {
  held = null;
}

/** Which catalogue agents were added to this team: agent id → the listing and version it came from. */
const added = () => readJson<Record<string, { listing: string; version: string; sha256: string; at: string }>>(ADDED_FILE, {});

/** The id an agent from the catalogue gets on the team: its name, or its name and publisher when that name is taken. */
function teamId(listing: CatalogueListing): string {
  const name = listing.id.split("/")[1];
  const from = added();
  const mine = new Set(loadCrew().bots.map((b) => b.id));
  for (const id of [name, `${name}-${listing.publisher}`]) {
    if (from[id]?.listing === listing.id || !mine.has(id)) return id;
  }
  throw new Error(`You already have agents called "${name}" and "${name}-${listing.publisher}". Rename or remove one before adding this.`);
}

/** Whether this catalogue agent is on the team already, and under which id. */
export function addedAs(listingId: string): string | null {
  const mine = new Set(loadCrew().bots.map((b) => b.id));
  const found = Object.entries(added()).find(([id, from]) => from.listing === listingId && mine.has(id));
  return found ? found[0] : null;
}

interface Checked {
  listing: CatalogueListing;
  bot: Bot;
  about: Listing;
}

/**
 * Fetches one agent's file and proves it is what the list says and something this app would accept:
 * the fingerprint matches, this app's reader accepts it, and this app's checks and the catalogue's limits pass.
 */
async function fetchChecked(listingId: string): Promise<Checked> {
  const list = await catalogueList();
  const listing = list.listings.find((l) => l.id === listingId);
  if (!listing) throw new Error("That agent is not in the catalogue.");
  const source = await fetchText(`${base()}/main/${listing.file}`, MAX_FILE_BYTES);
  if (crypto.createHash("sha256").update(source).digest("hex") !== listing.sha256) {
    throw new Error("This agent's file has changed since the catalogue last tested it, so it was not added. Try again in a few minutes, once the new version has been tested.");
  }
  const bot = parseBot(listing.id.split("/")[1], source, "starter");
  const raw = ((parse(source) as { listing?: Record<string, unknown> })?.listing ?? {}) as Record<string, unknown>;
  const about: Listing = {
    category: listing.category,
    by: listing.by,
    summary: listing.summary,
    featured: false,
    will: lines(raw.will).slice(0, 6),
    wont: lines(raw.wont).slice(0, 6),
    title: text(raw.title, 50) || bot.name,
    reportsTo: null,
    version: text(raw.version, 12),
    changes: lines(raw.changes),
    licence: text(raw.licence ?? raw.license, 20),
    // Only Talqava's own folder in the catalogue is "Made by Talqava"; everything else is the community's.
    trust: listing.madeByTalqava ? "talqava" : "community",
  };
  const problems = checkListing({ bot: { ...bot, title: about.title }, listing: about });
  for (const power of bot.powers) if (!CATALOGUE_POWERS.includes(power)) problems.push(`${bot.name}: an agent from the catalogue may not use "${power}".`);
  if (bot.model) problems.push(`${bot.name}: an agent from the catalogue must use the model you chose, not one it names.`);
  if (!bot.budget?.steps) problems.push(`${bot.name}: it needs a limit on steps per task.`);
  if (problems.length) throw new Error(`This agent did not pass Talqava Office's own checks, so it was not added. ${problems.join(" ")}`);
  return { listing, bot: { ...bot, title: about.title }, about };
}

export interface CataloguePreview {
  id: string;
  name: string;
  title: string;
  department: string;
  summary: string;
  by: string;
  madeByTalqava: boolean;
  version: string;
  licence: string;
  will: string[];
  wont: string[];
  powers: string[];
  asksFirst: boolean;
  spendPerTask: number | null;
  steps: number;
  instructions: string;
  /** The id it would have, or has, on the team. */
  teamId: string;
  onTeam: boolean;
}

/** Before adding: everything about the agent, read from its own file. Nothing changes. */
export async function previewCatalogue(listingId: string): Promise<CataloguePreview> {
  const { listing, bot, about } = await fetchChecked(listingId);
  const have = addedAs(listing.id);
  return {
    id: listing.id,
    name: bot.name,
    title: about.title,
    department: about.category,
    summary: about.summary,
    by: about.by,
    madeByTalqava: listing.madeByTalqava,
    version: about.version,
    licence: about.licence,
    will: about.will,
    wont: about.wont,
    powers: bot.powers,
    asksFirst: bot.approvals === "ask",
    spendPerTask: bot.budget?.spend ?? null,
    steps: bot.budget?.steps ?? 0,
    instructions: bot.instructions.trim(),
    teamId: have ?? teamId(listing),
    onTeam: Boolean(have),
  };
}

/**
 * Adds an agent from the catalogue to the team: a copy saved as the owner's own agent, in the group for its kind
 * of work. One they already added is left as it is, so their edits are never replaced.
 */
export async function addFromCatalogue(listingId: string): Promise<{ bot: Bot; already: boolean }> {
  const { listing, bot, about } = await fetchChecked(listingId);
  const have = addedAs(listing.id);
  if (have) {
    const mine = loadCrew().bots.find((b) => b.id === have)!;
    orgs.welcome(mine, { title: about.title, department: about.category });
    return { bot: mine, already: true };
  }
  const id = teamId(listing);
  orgs.active(); // the organization exists before the agent does, so the agent arrives with its title
  const saved = saveBot(id, {
    name: bot.name,
    type: bot.type,
    title: about.title,
    governance: bot.governance,
    character: bot.character,
    instructions: bot.instructions,
    model: "default",
    powers: bot.powers,
    // Whatever the file says, an agent from the catalogue asks before it changes anything.
    approvals: "ask-before-changes",
    budget: bot.budget,
    group: about.category,
  });
  writeJson(ADDED_FILE, { ...added(), [id]: { listing: listing.id, version: about.version, sha256: listing.sha256, at: new Date().toISOString() } });
  orgs.welcome(saved, { title: about.title, department: about.category });
  return { bot: saved, already: false };
}
