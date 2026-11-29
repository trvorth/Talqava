// The Talqava window. No framework: small helpers that build DOM nodes.
// Layout: a top bar (repository, command box, spending, settings) over a body
// that each view fills: home base, a quest, a bot, chats, and the other pages.
import { setRunning, summarize } from "/messages.js";
import { homeView, openCoreQuest, peopleView, renderHome } from "/workdesk.js";
import { botView } from "/agent.js";
import { projectView, projectsView } from "/projects.js";
import { createTask, openTask, refreshTasks, tasksView } from "/tasks.js";
import { chatView, connect, conversationPane, renderChatList, sessionsView, submit } from "/sessions.js";
import { docsView, guideFor, notesView, officeView, openPage, securityView, setupView, setupWanted, sheetsView, showGuide, showWelcome, slidesView, workspaceView } from "/workspace.js";
import { integrationsView } from "/connections.js";
import { settingsView } from "/settings.js";
import { teamView } from "/organization.js";
import { LABEL_WORDS, inboxView, loadPageSuggestions, mailMessages, renderInbox, syncInboxCount } from "/mailbox.js";
import { libraryView } from "/speech.js";
import { marketBotView, marketView } from "/marketplace.js";
import { skillsView } from "/skills.js";
import { memoryView } from "/memory.js";
import { jobsView, usageView } from "/schedules.js";

import { appOf, appsView, contactsView, hasApp } from "/apps.js";
import { NAMES, basename, money, plainStep, shortWhen, when } from "/words.js";

export const app = document.getElementById("app");
export const state: any = {
  config: null,
  convs: [],
  quests: [],
  crew: null,
  view: "sessions", // The app opens on Home: the box to ask for something, and everything asked for
  convId: null,
  botId: null,
  quest: null,
  running: false,
  source: null,
  selectedBot: null,
  project: "",
  spaces: [],
  space: "", // the space chats are shown and started in; "" is General
};
export const ui: any = {}; // live nodes of the open view
/** Small pieces of state that belong to one function each: a timer, or whether it is already under way. */
export const flags: any = {};

try {
  state.project = localStorage.getItem("talqava.project") || "";
  state.selectedBot = localStorage.getItem("talqava.bot");
  state.space = localStorage.getItem("talqava.space") || "";
} catch {}
export const remember = (key, value) => {
  try {
    localStorage.setItem(key, value ?? "");
  } catch {}
};

// ---------- helpers ----------
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value;
    else if (key === "style") node.setAttribute("style", value);
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, "");
    else if (value !== false && value != null) node.setAttribute(key, value);
  }
  // Children may be nested lists of any depth (a list inside a conditional inside a list).
  for (const child of children.flat(Infinity)) {
    if (child != null && child !== false) node.append(child);
  }
  return node;
}


// ---------- the Talqava logo ----------
// The mark: a white bar (the layer Talqava adds on top) over a green cursor (work under way), on a black tile.
// The wordmark: TALQAVA drawn as strokes as thick as the bar. Both follow the brand guide; colours are fixed.
const LOGO_WORD = "M0 4H40M20 0V56M58 56V16A12 12 0 0 1 70 4H78A12 12 0 0 1 90 16V56M58 32H90M112 0V52H148M178 4H186A12 12 0 0 1 198 16V40A12 12 0 0 1 186 52H178A12 12 0 0 1 166 40V16A12 12 0 0 1 178 4ZM188 42L202 56M220 56V16A12 12 0 0 1 232 4H240A12 12 0 0 1 252 16V56M220 32H252M274 0V28L290 48L306 28V0M328 56V16A12 12 0 0 1 340 4H348A12 12 0 0 1 360 16V56M328 32H360";
function brandLogo({ mark = 26, word = 12, cursor = true }: any = {}) {
  const node = h("span", { class: "logo", "aria-hidden": "true" });
  node.innerHTML =
    `<svg class="logo-mark" viewBox="0 0 64 64" width="${mark}" height="${mark}"><rect width="64" height="64" rx="16" fill="#0A0A0A"/><rect x="0.5" y="0.5" width="63" height="63" rx="15.5" fill="none" stroke="#2A2A2A"/><rect x="14" y="16" width="36" height="8" fill="#F2F2F2"/><rect x="27" y="28" width="10" height="20" fill="#00D26A"/></svg>` +
    (word ? `<svg class="logo-word" viewBox="0 0 364 56" width="${(word * 364) / 56}" height="${word}"><path d="${LOGO_WORD}" fill="none" stroke="currentColor" stroke-width="8" stroke-linejoin="miter" stroke-miterlimit="2"/></svg>` : "");
  if (word && cursor) node.append(h("span", { class: "cursor" }));
  return node;
}

export async function api(method, path, body?) {
  if (method !== "GET" && method !== "DELETE") body ??= {}; // the server only accepts JSON writes
  const res = await fetch(`/api/${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "login") {
    showLogin();
    throw new Error("Sign in first.");
  }
  // A sensitive change asks for the password again; once given, the change is made.
  if (res.status === 403 && data.confirm && !flags.apiConfirming) {
    flags.apiConfirming = true;
    try {
      await askPasswordAgain();
    } finally {
      flags.apiConfirming = false;
    }
    return api(method, path, body);
  }
  // A Marketplace item that is not approved yet: an owner or administrator can approve it on the spot and carry on.
  if (res.status === 403 && data.approve && !flags.apiApproving && confirm(`${data.error}\n\nApprove it for this organization and add it now? Only owners and administrators can.`)) {
    flags.apiApproving = true;
    try {
      await api("PUT", "settings", { guardrails: { approveListing: data.approve } });
    } finally {
      flags.apiApproving = false;
    }
    return api(method, path, body);
  }
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status}).`), { status: res.status });
  // A step that needs two people: the first yes is noted, and the screen says it waits for a second person.
  if (data.waiting && data.message && /\/approvals\//.test(path)) toast(data.message);
  // Where two administrators must agree, a security change is set aside instead of made: say so, plainly.
  if (res.status === 202 && data.waiting) throw Object.assign(new Error(data.message), { waiting: true });
  return data;
}

/** Asks the signed-in person to type their password (and code, if they use one) before a sensitive change. */
function askPasswordAgain() {
  return new Promise<any>((resolve, reject) => {
    const dialog = h("dialog", { class: "aidialog" });
    const pw = h("input", { type: "password", placeholder: "Your password", autocomplete: "current-password", "aria-label": "Your password" });
    const code = h("input", { inputmode: "numeric", placeholder: "6-digit code (if you use a second step)", autocomplete: "one-time-code", maxlength: 7, "aria-label": "Code from your authenticator app" });
    const status = h("p", { class: "note", role: "status" });
    const close = (fn, value?) => (dialog.close(), dialog.remove(), fn(value));
    const form = h("form", { class: "form" }, pw, state.me?.person?.secondStep ? code : null, status, h("div", { class: "row" }, h("button", { class: "primary" }, "Continue"), h("button", { type: "button", class: "plain", onclick: () => close(reject, new Error("Cancelled: the change was not made.")) }, "Cancel")));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const res = await fetch("/api/me/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw.value, code: code.value }) });
      if (res.ok) return close(resolve);
      status.textContent = (await res.json().catch(() => ({}))).error || "That did not work.";
      status.className = "note bad";
    });
    fill(dialog, h("h3", {}, "Type your password again"), h("p", { class: "note" }, "This change affects everyone's security, so Talqava checks it is really you. You will not be asked again for a few minutes."), form);
    dialog.addEventListener("cancel", () => close(reject, new Error("Cancelled: the change was not made.")));
    document.body.append(dialog);
    dialog.showModal();
    pw.focus();
  });
}

/** Replaces a node's children; lists are flattened and empty values skipped. */
export function fill(node, ...children) {
  node.replaceChildren(...children.flat(Infinity).filter((child) => child != null && child !== false));
  return node;
}

// Runs an action and shows any failure next to where it happened.
export async function attempt(fn, where?) {
  try {
    return await fn();
  } catch (err) {
    const box = h("div", { class: "banner error" }, (err as Error).message);
    (where || ui.log || ui.body || app).append(box);
    setTimeout(() => box.remove(), 8000);
  }
}

/** A short message at the bottom of the window that goes away by itself. */
/** A short note at the bottom of the window. With an action ({ label, run }), it stays longer and offers a button, such as Undo. */
export function toast(text, action: any = null) {
  document.querySelector(".toast")?.remove();
  const box = h("div", { class: "toast", role: "status" }, text, action ? h("button", { class: "plain small toastact", onclick: () => (box.remove(), Promise.resolve(action.run()).catch((err) => toast(err.message))) }, action.label) : null);
  document.body.append(box);
  setTimeout(() => box.remove(), action ? 12_000 : 6000);
}


// A failure nobody was waiting on is written to the console, where a problem report can pick it up, not lost.
window.addEventListener("unhandledrejection", (e) => console.error("Talqava: something failed in the background:", e.reason));

// ---------- sign-in ----------
export async function showLogin() {
  state.source?.close();
  clearInterval(flags.bootTimer);
  if (flags.loginOpen && document.querySelector("form.login")) return; // already showing; keep what is typed
  flags.loginOpen = true;
  // With people set up, each person signs in with their email; otherwise there is one password.
  const how = await fetch("/api/login").then((r) => r.json()).catch(() => ({ people: false }));
  const email = h("input", { type: "email", placeholder: "Email", autocomplete: "username", "aria-label": "Email" });
  const password = h("input", { type: "password", placeholder: "Password", autocomplete: "current-password", "aria-label": "Password" });
  const code = h("input", { inputmode: "numeric", placeholder: "6-digit code from your authenticator app", autocomplete: "one-time-code", maxlength: 7, "aria-label": "Code from your authenticator app", hidden: true });
  const form = h(
    "form",
    {
      class: "login",
      onsubmit: async (e) => {
        e.preventDefault();
        await attempt(async () => {
          const r = await api("POST", "login", how.people ? { email: email.value, password: password.value, ...(code.hidden ? {} : { code: code.value }) } : { password: password.value });
          if (r.needsCode) {
            code.hidden = false;
            code.focus();
            return;
          }
          if (r.setUpSecondStep) state.view = "security";
          boot();
        }, form);
      },
    },
    h("div", { class: "brand", role: "img", "aria-label": "Talqava Office" }, brandLogo({ mark: 48, word: 18 })),
    how.sso ? h("a", { class: "button primary ssobutton", href: "/api/sso/start" }, "Sign in with your company account") : null,
    how.sso ? h("p", { class: "note small" }, how.ssoOnly ? "Passwords are switched off. The owner can still sign in with theirs below." : "Or sign in with your email and password:") : null,
    how.people ? email : null,
    password,
    code,
    h("button", { class: how.sso ? "" : "primary" }, "Sign in"),
  );
  fill(app, form);
  (how.people ? email : password).focus();
}

// ---------- start-up and refreshing ----------
// A Claude model with no key cannot run; a local model needs none.
export const needsKey = (c) => c.model.startsWith("anthropic/") && !c.hasApiKey;

export async function boot() {
  try {
    // The settings and who is signed in are asked for side by side.
    [state.config, state.me] = await Promise.all([api("GET", "state"), api("GET", "me").catch(() => null)]);
    // Whether this copy of Talqava can write out speech: asked once, since it cannot change while the app runs.
    state.canSpeak = Boolean(state.config.speech);
  } catch {
    return;
  }
  document.title = "Talqava Office";
  if (state.me?.mustSetUpSecondStep) state.view = "security";
  if (!state.config.projects.includes(state.project)) state.project = "";
  await Promise.all([loadCrew(), loadQuests(), refreshList(), loadTemplates(), loadSpaces(), loadOrgs(), loadProblems()]);
  // A first run (no AI model, or nobody on the team yet) opens as a short set-up chat, until it is finished or skipped.
  if (!state.me?.mustSetUpSecondStep && state.view === "start" && setupWanted()) state.view = "setup";
  render();
  clearInterval(flags.bootTimer);
  // One heartbeat keeps every part of the window current.
  flags.bootTimer = setInterval(tick, 2000);
}

export async function loadCrew() {
  try {
    state.crew = await api("GET", `crew${state.project ? `?project=${encodeURIComponent(state.project)}` : ""}`);
  } catch {
    state.crew ??= { bots: [], problems: [], branch: null };
  }
  if (!state.crew.bots.some((b) => b.id === state.selectedBot)) state.selectedBot = state.crew.bots[0]?.id ?? null;
}

/** Spaces keep one client's or project's memory and chats apart; "" is General. */
export async function loadSpaces() {
  try {
    state.spaces = await api("GET", "spaces");
  } catch {}
  if (!state.spaces.some((s) => s.id === state.space)) state.space = "";
}
export const spaceName = (id) => state.spaces.find((s) => s.id === id)?.name || "General";
export function setSpace(id) {
  state.space = id || "";
  remember("talqava.space", state.space);
}

/** Organizations: the bots in roles, with titles, departments and managers. */
export async function loadOrgs() {
  try {
    state.orgs = await api("GET", "orgs");
  } catch {
    state.orgs ??= { active: "", orgs: [] };
  }
}
export const activeOrg = () => state.orgs?.orgs.find((o) => o.id === state.orgs.active) ?? state.orgs?.orgs[0] ?? { id: "", name: "", mission: "", members: [] };
export const roleOf = (botId) => activeOrg().members.find((m) => m.bot === botId);

async function loadTemplates() {
  try {
    state.templates = await api("GET", "quest-templates");
  } catch {
    state.templates = [];
  }
}

export async function loadQuests() {
  try {
    state.quests = await api("GET", "quests");
  } catch {}
}

export async function refreshList() {
  // Chats, and chats and tasks together for the one list of sessions: asked for side by side, not one after the other.
  await Promise.all([
    api("GET", "conversations").then((convs) => (state.convs = convs)).catch(() => {}),
    api("GET", "sessions").then((sessions) => (state.sessions = sessions)).catch(() => {}),
  ]);
}

/** What has stopped working (a connection, an AI service), so the account button can say so before anything is opened. */
export async function loadProblems() {
  const had = (state.serviceProblems ?? []).length;
  state.serviceProblems = await api("GET", "gateway/problems").catch(() => state.serviceProblems ?? []);
  if ((state.serviceProblems ?? []).length !== had) renderRail();
}

let ticks = 0;
let ticking = false;
/** The regular look for news. A look that is still going when the next is due is not joined by a second one. */
export async function tick() {
  if (document.hidden || ticking) return;
  ticking = true;
  try {
    await look();
  } finally {
    ticking = false;
  }
}
export async function look() {
  ticks++;
  const before = questSignature();
  await loadQuests();
  if (ticks % 3 === 0) await Promise.all([refreshList(), loadPageSuggestions()]);
  if (ticks % 15 === 0) await loadProblems();
  renderSpent();
  syncInboxCount();
  if (questSignature() !== before) {
    if (state.view === "home") renderHome();
    if (state.view === "quest") refreshQuest();
    if (state.view === "inbox") renderInbox();
  }
  if (state.view === "chat" && ticks % 3 === 0) renderChatList();
  if (state.view === "tasks") refreshTasks();
}

const questSignature = () =>
  JSON.stringify(state.quests.map((q) => [q.id, q.status, q.steps, q.outcome, q.approvals.length, q.activity?.output?.length ?? 0, q.checking, q.check?.at, q.template?.tries]));

/** Kept for the pages that call it after saving settings. */
export function renderSide() {
  renderTop();
}

// ---------- the window frame ----------
// One layout for every page: a navigation rail on the left, and beside it a
// top bar (search and page tools) over the page itself.
/** The brand video (soft green light over a fine grid) behind a welcome or empty screen. Returns the elements to put first in a `.hero`. */
export function heroVideo() {
  const theme = () => (document.documentElement.dataset.theme === "light" ? "light" : "dark");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const poster = h("img", { class: "heroposter", src: `/media/brand-loop-${theme()}.jpg`, alt: "", "aria-hidden": "true" });
  if (still) return [poster];
  const video = h("video", { class: "herovideo", src: `/media/brand-loop-${theme()}.webm`, poster: `/media/brand-loop-${theme()}.jpg`, autoplay: "", muted: "", loop: "", playsinline: "", "aria-hidden": "true", tabindex: "-1" });
  video.muted = true; // set as a property too, which is what lets it start on its own
  video.addEventListener("loadeddata", () => (poster.hidden = true));
  return [poster, video];
}
// When the theme changes, every brand video on screen switches with it.
window.addEventListener("talqava-theme", () => {
  const t = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  for (const v of document.querySelectorAll<HTMLVideoElement>(".herovideo")) (v.src = `/media/brand-loop-${t}.webm`), (v.poster = `/media/brand-loop-${t}.jpg`), v.play?.().catch(() => {});
  for (const i of document.querySelectorAll<HTMLImageElement>(".heroposter")) i.src = `/media/brand-loop-${t}.jpg`;
});

function render() {
  ui.rail = h("nav", { class: "rail", "aria-label": "Main" });
  ui.top = h("header", { class: "top" });
  ui.tabs = h("nav", { class: "areatabs", "aria-label": "Parts of this area", hidden: true });
  ui.body = h("div", { class: "body" });
  fill(app, ui.rail, h("div", { class: "main" }, ui.top, ui.tabs, ui.body));
  renderTop();
  renderAreaTabs();
  renderBody();
}

/** Areas of the app that have several parts: the menu shows the area once, and its parts are tabs across the top. */
const AREAS = {
  // Automations has its own place on the rail, so it is not a tab of Tasks.
  // Tasks is all the work: what was handed out, what repeats by itself, and the same work grouped by project.
  tasks: { name: "Tasks", views: [["tasks", "Tasks"], ["jobs", "Repeating"], ["projects", "By project"]], also: { project: "projects" } },
  // Team is who does the work and what they know. What they know is one tab, Knowledge, with two parts: what is
  // remembered (Memory) and how things are done (Skills).
  team: { name: "Team", views: [["people", "People"], ["home", "Work in progress"], ["memory", "What they know"]], also: { market: "people", team: "people", quest: "home", bot: "people", marketbot: "market", skills: "memory" } },
  contacts: { name: "Contacts", views: [["contacts", "Contacts"]] },
  files: { name: "Files", views: [["office", "All files"], ["docs", "Documents"], ["sheets", "Sheets"], ["slides", "Slides"], ["notes", "Notes"], ["workspace", "Workspace"], ["library", "Library"]] },
  more: { name: "Account", views: [["integrations", "Connections"], ["security", "Security"], ["audit", "Activity log"], ["usage", "Usage"], ["settings", "Settings"]] },
};
/**
 * Parts of Talqava that are set aside: built, but shown only when the owner switches them on under Settings › Labs.
 * Nothing is deleted when one is off; what was made with it is kept.
 */
export const LABS = [
  ["office", "Sheets and Slides", "Spreadsheets that calculate and presentation decks, under Files.", "Talqava Sheets and Talqava Slides"],
  ["org", "Organization designer", "Example structures to copy, how you run the organization, and each position's goals and decisions.", "Talqava Company"],
  ["company", "Company features", "People with their own sign-in and roles, single sign-on, and rules for sensitive information, under Security.", "Talqava Company"],
  ["templates", "The full marketplace", "Ready-made teams, company templates, playbooks and every agent by category, where Add someone shows a short list."],
  ["git", "Git repositories", "Let agents work on code in repositories on this computer, under Connections.", "Talqava Code"],
  ["goals", "Goals", "Measurable goals for the organization and each group, and which projects serve them, under Tasks.", "Talqava Projects"],
  ["projects", "Projects", "A card for each piece of work, with its tasks, files and chats kept together, as a tab of Tasks.", "Talqava Projects"],
  ["desk", "Work in progress page", "The older control-room page under Team: every running task, the week's figures by department, and ready-made tasks."],
  ["chart", "Organization chart views", "The extra views of who reports to whom: the chart, the list, access and the organization's memory.", "Talqava Company"],
];
export const lab = (id) => (state.config?.labs ?? []).includes(id);
/** Pages that belong to a set-aside part. */
const LAB_VIEWS = { sheets: "office", slides: "office", home: "desk", projects: "projects" };
const viewShown = (view) => !LAB_VIEWS[view] || lab(LAB_VIEWS[view]) || (view === "projects" && Boolean(state.projectsInUse));
/**
 * Pages that are part of one place and have no tab of their own: documents, notes, workspace pages and the library
 * are all reached from Files, which lists them together. Their own pages still open, with Files marked as where you are.
 */
const FOLDED = { docs: "office", notes: "office", workspace: "office", library: "office", sheets: "office", slides: "office" };

/** The tab a page belongs under: itself, or the page it was opened from (a task under Agents, a project under Projects). */
export const tabOf = (area, view) => AREAS[area].also?.[view] ?? view;
export const areaOf = (view) => (view === "quest" && ui.questFrom === "sessions" ? null : Object.keys(AREAS).find((a) => AREAS[a].views.some(([v]) => v === view) || AREAS[a].also?.[view]) ?? null);
/** The part of an area last open, so the menu returns there. */
const lastIn = (area) => {
  try {
    const v = localStorage.getItem(`talqava.area.${area}`);
    return AREAS[area].views.some(([x]) => x === v) && viewShown(v) && !FOLDED[v as string] ? v : AREAS[area].views[0][0];
  } catch {
    return AREAS[area].views[0][0];
  }
};
export function renderAreaTabs() {
  if (!ui.tabs) return;
  const area = areaOf(state.view);
  ui.tabs.hidden = !area;
  if (!area) return fill(ui.tabs);
  const at = tabOf(area, state.view);
  try {
    localStorage.setItem(`talqava.area.${area}`, at);
  } catch {}
  // Inside an app, the bar says which app this is and leads back to Apps.
  const app = appOf(state.view);
  if (app) return (ui.tabs.hidden = false), ui.tabs.setAttribute("aria-label", app.name), fill(ui.tabs, h("button", { class: "plain appback", onclick: () => go("apps") }, "Apps"), h("span", { class: "appsep", "aria-hidden": "true" }, "/"), h("button", { class: `areatab ${state.view === app.view ? "on" : ""}`, onclick: () => go(app.view) }, app.name));
  // A place with one page has no tabs to choose between, so the bar is left out.
  if (AREAS[area].views.filter(([v]) => !FOLDED[v] && viewShown(v)).length < 2) return (ui.tabs.hidden = true), fill(ui.tabs);
  ui.tabs.setAttribute("aria-label", `Parts of ${AREAS[area].name}`);
  fill(ui.tabs, AREAS[area].views.filter(([v]) => !FOLDED[v] && viewShown(v)).map(([v, label]) => h("button", { class: `areatab ${(FOLDED[at] ?? at) === v ? "on" : ""}`, "aria-current": (FOLDED[at] ?? at) === v ? "page" : null, onclick: () => go(v) }, label)));
}

// Line icons for the rail, drawn on a 20 px grid.
// The app's icons, drawn as lines. An entry that starts with "<" is from Lucide (lucide.dev), on its 24-unit grid:
// Copyright (c) Lucide Icons and Contributors, ISC licence; see THIRD_PARTY_NOTICES.md. The rest are Talqava's own,
// on a 20-unit grid.
const ICONS = {
  new: "M10 4.5v11M4.5 10h11",
  search: "M9 14.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM13 13l3.5 3.5",
  usage: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  chat: '<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/>',
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  team: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M16 3.128a4 4 0 0 1 0 7.744"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>',
  home: "M5 7.5h10a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 14V9A1.5 1.5 0 0 1 5 7.5zM10 7.5V4.5M7.5 11.5v.01M12.5 11.5v.01",
  market: '<path d="M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5"/><path d="M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244"/><path d="M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05"/>',
  memory: '<path d="M12 18V5"/><path d="M15 13a4.17 4.17 0 01-3-4 4.17 4.17 0 01-3 4"/><path d="M17.707 6.294A3 3 0 1012 5a3 3 0 10-5.707 1.294"/><path d="M17.996 5.125a4 4 0 012.526 5.77"/><path d="M18 18a4 4 0 002-7.465"/><path d="M19.967 17.482a4 4 0 11-7.967.517 4 4 0 11-7.967-.517"/><path d="M6 18a4 4 0 01-2-7.465"/><path d="M6.004 5.125a4 4 0 00-2.526 5.77"/>',
  skills: '<path d="M13 5h8"/><path d="M13 12h8"/><path d="M13 19h8"/><path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/>',
  jobs: '<path d="M16 2v3"/><path d="M17 15.5v1.7l1 .625"/><path d="M21 8.936V5a2 2 0 00-2-2H5a2 2 0 00-2 2v14a2 2 0 002 2h3.935"/><path d="M3 9h9.873"/><path d="M8 2v3"/><circle cx="17" cy="17" r="5"/>',
  settings: '<path d="M14 17H5"/><path d="M19 7h-9"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
  integrations: '<path d="M12 22v-5"/><path d="M15 8V2"/><path d="M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1z"/><path d="M9 8V2"/>',
  security: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  audit: '<path d="M15 12h-5"/><path d="M15 8h-5"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/><path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3"/>',
  workspace: "M5.5 3.5h6l3 3v10h-9zM11.5 3.5v3h3M7.5 10h5M7.5 12.5h5M7.5 7.5h2",
  tasks: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M8 7v7"/><path d="M12 7v4"/><path d="M16 7v9"/>',
  docs: "M6 3.5h5.5l3 3V15A1.5 1.5 0 0 1 13 16.5H6A1.5 1.5 0 0 1 4.5 15V5A1.5 1.5 0 0 1 6 3.5zM11.5 3.5v3h3M7 9.5h6M7 12h6M7 14.5h3.5",
  notes: "M5 4.5h10v7.5l-3.5 3.5H5zM15 12h-3.5v3.5M7.5 7.5h5M7.5 10h3",
  sheets: "M4.5 4.5h11v11h-11zM4.5 8h11M4.5 11.5h11M8.5 4.5v11M12 8v7.5",
  office: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  // A house that fills its square, as the other icons on the strip do.
  start: "M2.5 9L10 2.5 17.5 9v7.5a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1zM7.5 17.5v-6h5v6",
  slides: "M3.5 5h13v8.5h-13zM10 13.5v3M7 16.5h6M7 8.5h6",
  projects: "M3 6.5a1.5 1.5 0 0 1 1.5-1.5h3l1.5 1.5h6.5A1.5 1.5 0 0 1 17 8v6.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5z",
  guide: '<path d="M12 5v16"/><path d="M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z"/>',
  // A megaphone, drawn for Talqava: product news.
  news: "M3.5 8.5v3H6l6 3.5V5L6 8.5zM6 11.5l1 4h2M14.5 8a2.5 2.5 0 0 1 0 4",
  // A card with a person on it: Contacts.
  contacts: "M4 4.5h12v11H4zM10 8.2a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2zM7 14c.5-1.2 1.6-1.8 3-1.8s2.5.6 3 1.8",
  // Four tiles: the apps.
  apps: "M2.5 2.5h6v6h-6zM11.5 2.5h6v6h-6zM2.5 11.5h6v6h-6zM11.5 11.5h6v6h-6z",
  library: "M3.5 6A1.5 1.5 0 0 1 5 4.5h3l1.5 2H15A1.5 1.5 0 0 1 16.5 8v6A1.5 1.5 0 0 1 15 15.5H5A1.5 1.5 0 0 1 3.5 14zM7 10.5h6M7 12.8h4",
};
export const icon = (name) => {
  const node = h("span", { class: "ico", "aria-hidden": "true" });
  const art = ICONS[name] ?? "";
  // Both grids come out with lines of the same weight at this size.
  node.innerHTML = art.startsWith("<")
    ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${art}</svg>`
    : `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${art}"/></svg>`;
  return node;
};

function renderRail() {
  if (!ui.rail) return;
  const v = state.view;
  const area = areaOf(v);
  // A rail of places, each with its word under its icon, so nothing has to be guessed or pointed at. The account
  // and everything about the app sit at its foot.
  const item = (view, label, on, glyph = view, cls = "", run = () => go(view)) => h("button", { class: `railitem ${cls} ${on ? "on" : ""}`, onclick: run, "aria-current": on ? "page" : null }, icon(glyph), h("span", { class: "raillabel" }, label));
  const inbox = item("inbox", "Inbox", v === "inbox");
  ui.inboxCount = h("span", { class: "count", hidden: true });
  inbox.append(ui.inboxCount);
  // What is in motion right now is counted on the Inbox; the list itself is on the home page.
  ui.recent = h("div", { hidden: true });
  const me = state.me?.person?.name || "";
  const initials = (me || activeOrg().name || "You").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "Y";
  const wrong = (state.serviceProblems ?? []).length;
  const account = h("button", { class: `acctbutton ${wrong ? "alert" : ""}`, "aria-label": wrong ? "Account, connections and settings. A connection needs you." : "Account, connections and settings", "aria-haspopup": "menu", "aria-expanded": "false", "data-tip": "Account and settings", onclick: (e) => accountMenu(e.currentTarget) }, initials);
  fill(
    ui.rail,
    h("button", { class: "plain brand", onclick: () => go("start"), title: "Home", "aria-label": "Talqava, home" }, brandLogo({ mark: 30, word: 0 })),
    h(
      "div",
      { class: "railgroup" },
      item("sessions", "Home", v === "sessions" || v === "chat" || v === "setup" || (v === "quest" && ui.questFrom === "sessions"), "start"),
      item(lastIn("tasks"), "Tasks", area === "tasks", "tasks"),
      item("people", "Team", area === "team", "team"),
      item("apps", "Apps", v === "apps" || Boolean(appOf(v)), "apps"),
    ),
    h(
      "div",
      { class: "railgroup railend" },
      inbox,
      account,
    ),
  );
  syncInboxCount();
}

/** The account menu at the foot of the rail: connections, security, the activity log, settings, the look, and help. */
function accountMenu(anchor) {
  const open: any = document.querySelector(".acctmenu");
  if (open) return open.close();
  const me = state.me?.person;
  const org = activeOrg();
  const menu = h("div", { class: "acctmenu", role: "menu", "aria-label": "Account" });
  const away = (e) => !menu.contains(e.target) && e.target !== anchor && menu.close();
  const key = (e) => e.key === "Escape" && (menu.close(), anchor.focus());
  menu.close = () => (menu.remove(), anchor.setAttribute("aria-expanded", "false"), document.removeEventListener("pointerdown", away, true), document.removeEventListener("keydown", key, true));
  const row = (glyph, label, run) => h("button", { class: "acctrow", role: "menuitem", onclick: () => (menu.close(), run()) }, icon(glyph), h("span", { class: "grow" }, label));
  const look = h("div", { class: "acctlook", role: "radiogroup", "aria-label": "Appearance" });
  const drawLook = () =>
    fill(
      look,
      [["light", "Light"], ["dark", "Dark"], ["system", "Match my computer"]].map(([id, label]) => {
        const on = (window.talqavaTheme?.choice ?? "light") === id;
        return h("button", { class: on ? "on" : "", role: "radio", "aria-checked": String(on), onclick: () => (window.talqavaTheme?.set(id), drawLook()) }, label);
      }),
    );
  drawLook();
  const initials = anchor.textContent;
  fill(
    menu,
    h("div", { class: "accthead" }, h("span", { class: "acctavatar", "aria-hidden": "true" }, initials), h("div", { class: "who" }, h("b", {}, me?.name || org.name || "You"), h("span", {}, me ? `${state.me.role.name}${org.name ? `, ${org.name}` : ""}` : "On this computer"))),
    h("div", { class: "acctsep" }),
    // From the menu, Connections opens on its list, not on the service last looked at.
    row("integrations", "Connections", () => ((ui.integration = null), go("integrations"))),
    row("security", "Security", () => go("security")),
    row("audit", "Activity log", () => go("audit")),
    row("usage", "Usage", () => go("usage")),
    row("settings", "Settings", () => go("settings")),
    h("div", { class: "acctsep" }),
    h("div", { class: "acctlabel" }, "Look"),
    look,
    h("div", { class: "acctsep" }),
    // Help opens the guide for the page you are on; the welcome can be seen again from here.
    row("guide", guideFor(state.view) ? "Help with this page" : "Help", () => showGuide(guideFor(state.view) ?? "getting-started")),
    row("new", "Show the welcome again", () => showWelcome()),
    // Product news. A plain link, so the Mac app hands it to the owner's own browser.
    h("a", { class: "acctrow", role: "menuitem", href: "https://x.com/talqava", target: "_blank", rel: "noopener", onclick: () => menu.close() }, icon("news"), h("span", { class: "grow" }, "Follow us on X")),
    me ? row("security", "Sign out", () => attempt(async () => (await api("POST", "logout"), (state.me = null), showLogin()))) : null,
  );
  document.body.append(menu);
  anchor.setAttribute("aria-expanded", "true");
  document.addEventListener("pointerdown", away, true);
  document.addEventListener("keydown", key, true);
  menu.querySelector(".acctrow")?.focus();
}

/** Under the menu: the few things in motion right now, so the owner can step back into them. */
export function renderRecent() {
  if (!ui.recent) return;
  let live: any[] = [];
  try {
    live = mailMessages().filter((m) => m.label === "needs" || m.label === "failed" || m.label === "working").slice(0, 5);
  } catch {}
  fill(
    ui.recent,
    live.length ? h("div", { class: "raillabel" }, "Right now") : null,
    live.map((m) => h("button", { class: `railitem recentitem ${m.label}`, title: `${LABEL_WORDS[m.label]}: ${m.subject}`, onclick: () => ((ui.mailOpen = m.id), go("inbox")) }, h("span", { class: "recentdot", "aria-hidden": "true" }), h("span", { class: "grow" }, m.subject))),
  );
}

export function go(view, id: any = null) {
  ui.wsFlush?.();
  // There is one place to ask: a new session. What used to be a separate home page leads there.
  if (view === "start") (view = "sessions"), (id = null);
  // A count, kept on this computer only and sent nowhere, of which pages get opened: what the owner can look at
  // under Settings to see what they use.
  try {
    const uses = JSON.parse(localStorage.getItem("talqava.uses") ?? "{}");
    uses.since ??= new Date().toISOString();
    uses.pages = { ...(uses.pages ?? {}), [view]: (uses.pages?.[view] ?? 0) + 1 };
    localStorage.setItem("talqava.uses", JSON.stringify(uses));
  } catch {}
  // A task opened from the list of sessions stays part of Sessions; opened from anywhere else, it belongs to Team.
  if (view !== "quest") ui.questFrom = null;
  if (!["workspace", "docs", "notes", "sheets", "slides"].includes(view)) (ui.wsEditor?.destroy(), (ui.wsEditor = null), (ui.wsFlush = null));
  state.view = view;
  state.convId = view === "chat" || view === "quest" ? id : null;
  state.botId = view === "bot" ? id : null;
  state.marketId = view === "marketbot" ? id : null;
  if (view === "project") state.projectId = id;
  closePalette();
  document.body.classList.remove("menuopen"); // on a narrow window the menu slides away once a page is chosen
  renderTop();
  renderAreaTabs();
  renderBody();
  enterPage();
}

/** Plays the page's short entrance once. It is taken off again, so later refreshes of the same page do not replay it. */
function enterPage() {
  const body = ui.body;
  if (!body) return;
  body.classList.remove("enter");
  void body.offsetWidth; // restart the animation
  body.classList.add("enter");
  clearTimeout(flags.enterTimer);
  flags.enterTimer = setTimeout(() => body.classList.remove("enter"), 700);
}


export function renderBody() {
  state.source?.close();
  state.source = null;
  ui.log = null;
  ui.body.className = "body";
  const views = { sessions: sessionsView, people: peopleView, usage: usageView, setup: setupView, home: homeView, quest: questView, bot: botView, chat: chatView, memory: memoryView, skills: skillsView, jobs: jobsView, settings: settingsView, market: marketView, marketbot: marketBotView, inbox: inboxView, team: teamView, integrations: integrationsView, library: libraryView, audit: auditView, workspace: workspaceView, tasks: tasksView, projects: projectsView, project: projectView, security: securityView, office: officeView, apps: appsView, contacts: contactsView, slides: slidesView, docs: docsView, notes: notesView, sheets: sheetsView };
  (views[state.view] || homeView)();
}

export function renderTop() {
  if (!ui.top) return;
  const c = state.config;
  const repo = h(
    "select",
    {
      "aria-label": "Repository",
      onchange: async (e) => {
        state.project = e.target.value;
        remember("talqava.project", state.project);
        await loadCrew();
        renderTop();
        if (state.view === "home") renderHome();
      },
    },
    h("option", { value: "" }, "no repository"),
    c.projects.map((p) => h("option", { value: p, selected: p === state.project }, basename(p))),
  );
  ui.spent = h("div", { class: "spent" });
  const bots = ["home", "quest"].includes(state.view); // the repository and quest spending belong to the bots' work pages
  const repos = bots && (lab("git") || c.projects.length > 0); // the repository picker is part of Git, which is set aside unless in use
  renderRail();
  fill(ui.top,
    h("button", { class: "menubtn", "aria-label": "Menu", "aria-expanded": String(document.body.classList.contains("menuopen")), onclick: () => document.body.classList.toggle("menuopen") }, h("span", { "aria-hidden": "true" }, "☰")),
    ...[
      repos
        ? h(
            "div",
            { class: "repo", title: state.project || "Tasks work in the workspace folder. Connect repositories under Connections → Git." },
            h("span", { class: "repolabel" }, "Repository"),
            repo,
            state.project && state.crew?.branch ? [h("span", { class: "on" }, "on"), state.crew.branch] : null,
          )
        : null,
      paletteBox(),
      bots ? ui.spent : null,
    ].filter(Boolean),
  );
  renderSpent();
}

function renderSpent() {
  syncInboxCount();
  if (!ui.spent) return;
  const today = new Date().toDateString();
  const spent = state.quests.filter((q) => new Date(q.createdAt).toDateString() === today).reduce((sum, q) => sum + (q.cost || 0), 0);
  // Nothing spent, nothing said.
  if (spent < 0.005) return fill(ui.spent);
  fill(ui.spent, "Spent today on agents", h("b", {}, money(spent)));
}

// ---------- the command box ----------
/** Pages that are set aside are left out of the box too, unless their part is switched on (or, for projects, in use). */
const COMMAND_LABS = { Contacts: "app", Sheets: "office", Slides: "office", Projects: "projects", Organization: "org", "Security: people and sign-in": "company", "Security: sensitive information": "company" };
const commandShown = (name) => !COMMAND_LABS[name] || lab(COMMAND_LABS[name]) || (name === "Projects" && Boolean(state.projectsInUse)) || (name === "Organization" && lab("chart")) || (name === "Contacts" && hasApp("contacts"));
const COMMANDS: [string, () => void][] = [
  ["Home", () => go("start")],
  ["New session", () => go("chat")],
  ["Inbox", () => go("inbox")],
  ["Tasks", () => go("tasks")],
  ["Projects", () => go("projects")],
  ["Repeating work", () => go("jobs")],
  ["Usage", () => go("usage")],
  ["Team", () => go("people")],
  ["Create an agent", () => go("bot", "new")],
  ["Organization", () => go("team")],
  ["Add someone to the team", () => go("market")],
  ["Apps", () => go("apps")],
  ["Files", () => go("office")],
  ["Contacts", () => go("contacts")],
  ["Documents", () => go("docs")],
  ["Sheets", () => go("sheets")],
  ["Slides", () => go("slides")],
  ["Notes", () => go("notes")],
  ["Workspace (pages)", () => go("workspace")],
  ["Library (files)", () => go("library")],
  ["Memory", () => go("memory")],
  ["Skills", () => go("skills")],
  ["Security: people and sign-in", () => ((ui.securityTab = "people"), go("security"))],
  ["Security: sensitive information", () => ((ui.securityTab = "info"), go("security"))],
  ["Security: rules for agents (guardrails)", () => ((ui.securityTab = "agents"), go("security"))],
  ["Security: alerts, reviews and retention", () => ((ui.securityTab = "watching"), go("security"))],
  ["Security: backups", () => ((ui.securityTab = "backups"), go("security"))],
  ["Activity log", () => go("audit")],
  ["Connections: AI models", () => ((ui.integration = "ai-models"), go("integrations"))],
  ["Connections: connectors", () => ((ui.integration = "mcp"), go("integrations"))],
  ["Settings", () => go("settings")],
  ["User guide", () => showGuide(guideFor(state.view) ?? "getting-started")],
];

/** What "find anything" turned up for the words in the box, fetched a moment after typing stops. */
const FOUND_WORDS = { page: "Page", doc: "Document", sheet: "Sheet", deck: "Slides", note: "Note", library: "Library", task: "Task", chat: "Chat", agent: "Agent" };
function openFound(r) {
  if (["page", "doc", "sheet", "deck", "note"].includes(r.kind)) return openPage(r.id);
  if (r.kind === "task") return openTask(r.id);
  if (r.kind === "chat") return go("chat", r.id);
  if (r.kind === "agent") return go("bot", r.id);
  return go("library");
}
function findSoon(box) {
  clearTimeout(flags.findTimer);
  const text = ui.palette?.value.trim() ?? "";
  if (text.length < 2 || text.startsWith("@")) return (ui.found = null);
  if (ui.found?.query === text) return;
  flags.findTimer = setTimeout(async () => {
    const r = await api("GET", `find?q=${encodeURIComponent(text)}`).catch(() => null);
    if (!r || (ui.palette?.value.trim() ?? "") !== text) return;
    ui.found = r;
    if (document.activeElement === ui.palette) openPalette(box);
  }, 220);
}

function paletteBox() {
  ui.palette = h("input", { type: "text", placeholder: paletteHint(), "aria-label": "Find anything, ask something, or give an agent a task", autocomplete: "off" });
  ui.paletteList = null;
  ui.paletteAt = 0;
  const box = h("div", { class: "palette" }, ui.palette, h("span", { class: "keys" }, navigator.platform.includes("Mac") ? "⌘K" : "Ctrl K"));
  ui.palette.addEventListener("input", () => (findSoon(box), openPalette(box)));
  ui.palette.addEventListener("focus", () => openPalette(box));
  ui.palette.addEventListener("blur", () => setTimeout(closePalette, 150));
  ui.palette.addEventListener("keydown", (e) => {
    const items = paletteItems();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      ui.paletteAt = (ui.paletteAt + (e.key === "ArrowDown" ? 1 : -1) + items.length) % Math.max(items.length, 1);
      openPalette(box);
    } else if (e.key === "Enter") {
      e.preventDefault();
      items[ui.paletteAt]?.run();
    } else if (e.key === "Escape") {
      ui.palette.blur();
    }
  });
  return box;
}

export function paletteHint() {
  const bot = state.crew?.bots.find((b) => b.id === state.selectedBot);
  if (state.view === "home" && bot) return `Assign a task to ${bot.name}, or type @name, or a command`;
  return "Find a file, a task, a session or a page";
}

function paletteItems() {
  const text = ui.palette?.value.trim() ?? "";
  const bots = state.crew?.bots ?? [];
  const items: any[] = [];
  const mention = /^@([\w-]+)\s*(.*)$/s.exec(text);
  // Plain text starts a chat; bots are sent only from the bots page or with @name.
  const botFirst = state.view === "home";
  if (text && !mention) items.push({ label: "Ask in a new chat", what: text, run: () => startChatWith(text) });
  const target = mention ? bots.find((b) => b.id === mention[1].toLowerCase() || b.name.toLowerCase().startsWith(mention[1].toLowerCase())) : botFirst ? bots.find((b) => b.id === state.selectedBot) : null;
  const task = mention ? mention[2].trim() : text;
  if (task && target) items[botFirst && !mention ? "unshift" : "push"]({ label: `Assign to ${target.name}`, what: task, bot: target, run: () => sendQuest(target, task) });
  if (task && !mention && botFirst) {
    for (const bot of bots.filter((b) => b !== target).slice(0, 5)) items.push({ label: `Assign to ${bot.name} instead`, what: roleLine(bot, roleOf(bot.id)?.title), bot, run: () => sendQuest(bot, task) });
  }
  const needle = text.toLowerCase();
  const commands = [
    ...COMMANDS.filter(([name]) => commandShown(name)),
    ...(state.templates ?? []).map((t) => [`Standard task: ${t.name}`, () => (go("home"), openCoreQuest(t.id))]),
    ...bots.map((b) => [`Edit ${b.name}`, () => go("bot", b.id)]),
  ];
  // What was found for these words, across files, pages, the library, tasks, chats and agents.
  if (ui.found?.query === text) for (const r of ui.found.results) items.push({ label: r.title, what: `${FOUND_WORDS[r.kind] ?? ""}${r.note ? `, ${r.note}` : ""}`, run: () => openFound(r) });
  for (const [label, run] of commands) if (!needle || label.toLowerCase().includes(needle)) items.push({ label, what: needle ? "Go to" : "", run });
  return items.slice(0, needle ? 24 : 12);
}

function openPalette(box) {
  const items = paletteItems();
  ui.paletteAt = Math.min(ui.paletteAt, Math.max(items.length - 1, 0));
  ui.paletteList?.remove();
  if (!items.length) return;
  ui.paletteList = h(
    "ul",
    { role: "listbox" },
    items.map((item, i) =>
      h(
        "li",
        { class: i === ui.paletteAt ? "on" : "", role: "option", onmousedown: (e) => (e.preventDefault(), item.run()) },
        item.bot ? keycap(item.bot, 22, "", item.bot.type) : null,
        h("span", {}, item.label),
        item.what ? h("span", { class: "what" }, item.what) : null,
      ),
    ),
  );
  box.append(ui.paletteList);
}

function closePalette() {
  ui.paletteList?.remove();
  ui.paletteList = null;
  ui.paletteAt = 0;
}

/** Opens a new chat and sends the text as its first message. */
function startChatWith(text) {
  ui.palette.value = "";
  ui.palette.blur();
  go("chat");
  ui.input.value = text;
  submit();
}

/**
 * Starts a task, first checking (for free, on this computer) that it has what it needs. When something is
 * missing, says what and how to fix it, instead of letting agents spend money finding out.
 * Resolves to the new task, or null when it was not started.
 */
export async function startTask(payload) {
  const reply = await createTask({ owner: payload.bot, title: payload.title, description: payload.text, project: payload.project, anyway: payload.anyway });
  if (!reply) return null;
  // Started: the run, to follow. Waiting its turn: the task, marked as queued.
  return reply.quest ?? { id: null, queued: reply.item };
}

export function needsDialog(needs, repositories) {
  return new Promise<any>((resolve) => {
    const dialog = h("dialog", { class: "needs" });
    const done = (value) => (dialog.close(), dialog.remove(), resolve(value));
    const goFix = (need) => {
      done(null);
      if (need.fix === "integrations-git") return ((ui.integration = "git"), go("integrations"));
      if (need.fix === "integrations-openrouter") return ((ui.integration = "openrouter"), go("integrations"));
      if (need.fix === "integrations-ai-models") return ((ui.integration = "ai-models"), go("integrations"));
      go("settings");
    };
    const canSkip = needs.every((n) => n.canSkip);
    fill(
      dialog,
      h("div", { class: "label" }, "Before this task starts"),
      h("h2", {}, needs.length === 1 ? needs[0].title : "A few things are missing"),
      h("p", { class: "note" }, "Nothing has been spent. Agents have not started, so this costs nothing."),
      needs.map((n) =>
        h(
          "div",
          { class: "needrow" },
          needs.length > 1 ? h("b", {}, n.title) : null,
          h("p", {}, n.detail),
          n.fix === "choose-repository"
            ? h("div", { class: "row wrap" }, repositories.map((p) => h("button", { class: "primary", onclick: () => done({ project: p }) }, basename(p))))
            : n.fix === "connect-service"
              ? h("div", { class: "row" }, h("button", { class: "primary", onclick: () => done({ connect: n.service }) }, n.title))
              : h("div", { class: "row" }, h("button", { class: "primary", onclick: () => goFix(n) }, n.fix === "integrations-git" ? "Connect a repository" : n.fix === "integrations-openrouter" ? "Connect OpenRouter" : n.fix === "integrations-ai-models" ? "Open AI models" : "Open Settings")),
        ),
      ),
      h("div", { class: "row end" }, h("button", { class: "plain", onclick: () => done(null) }, "Cancel"), canSkip ? h("button", { onclick: () => done({ anyway: true }) }, "Start anyway") : null),
    );
    dialog.addEventListener("cancel", (e) => (e.preventDefault(), done(null)));
    document.body.append(dialog);
    dialog.showModal();
  });
}

export async function sendQuest(bot, text) {
  await attempt(async () => {
    const quest = await startTask({ bot: bot.id, text, project: state.project || undefined });
    if (!quest) return;
    ui.palette.value = "";
    ui.palette.blur();
    await loadQuests();
    quest.id ? go("quest", quest.id) : openTask(quest.queued.id);
  });
}

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    ui.palette?.focus();
  }
});

// ---------- agents' tiles (drawn further down) and the app's accent ----------
// Initials an agent shows when its tile uses them, by the kind of work, when none are set.
const LEGENDS = { scout: "?", scribe: "Aa", maker: "</>", keeper: "zz", counter: "#", spark: "!" };
// The colours offered for the app's own accent, a per-viewer choice.
export const NEON = {
  green: ["Green", "#00d26a"],
  cyan: ["Cyan", "#2ef2ff"],
  magenta: ["Magenta", "#ff3df5"],
  lime: ["Lime", "#b4ff39"],
  amber: ["Amber", "#ffb020"],
  violet: ["Violet", "#a78bff"],
  pink: ["Pink", "#ff4f9a"],
  yellow: ["Yellow", "#f5ff3b"],
  mint: ["Mint", "#3dffc0"],
};
/** Inline style that hands a bot's colour to its row or card (used as var(--bot) in style.css). */
export const botStyle = (bot) => {
  const [, onDark, onLight] = tintOf(bot);
  return `--bot: ${onDark}; --bot-l: ${onLight}`;
};

// The app's own accent, a per-viewer choice kept in this browser.
// Dark neon green unless the person picks another.
const DEFAULT_ACCENT = "green";
let accentName = DEFAULT_ACCENT;
try {
  const saved = localStorage.getItem("talqava.accent") ?? "";
  accentName = NEON[saved] ? saved : DEFAULT_ACCENT;
} catch {}
export function applyAccent(name) {
  accentName = NEON[name] ? name : DEFAULT_ACCENT;
  document.documentElement.style.setProperty("--accent", NEON[accentName][1]);
  remember("talqava.accent", accentName);
}
applyAccent(accentName);
/** The name of the accent colour in use. */
export const currentAccent = () => accentName;

/** A row of neon swatches; `onpick` gets the colour's name. */
export function swatches(current, onpick, label) {
  return h(
    "div",
    { class: "swatches", role: "group", "aria-label": label },
    Object.entries(NEON).map(([name, [title, hex]]) =>
      h("button", {
        type: "button",
        class: `swatch ${name === current ? "on" : ""}`,
        style: `--swatch: ${hex}`,
        title,
        "aria-label": title,
        "aria-pressed": String(name === current),
        onclick: () => onpick(name),
      }),
    ),
  );
}
const escapeXml = (text) => String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string);
export const legendOf = (character, type) => [...String(character?.legend || LEGENDS[type] || "?")].slice(0, 3).join("");
/** How an agent's name and role read in two lines: the name, then its title, or its department when the name is the title. */
export const roleLine = (bot, title) => {
  const t = title || bot?.title || "";
  return t && t.toLowerCase() !== String(bot?.name ?? "").toLowerCase() ? t : bot?.group || t;
};

// Each agent is a tile drawn from the logo: a black rounded tile, its role as a
// white line symbol, and a cursor block in its department's colour. The cursor
// turns signal green while the agent works, amber while it waits on you, and red
// when it is stuck, as the logo's cursor shows work in progress.

/** Department colours: [name, on the black tile and in dark theme, as text in light theme]. Calm, told apart by lightness too; green, amber and red stay for status. */
export const TINTS = {
  executive: ["Executive", "#E6E6E6", "#2B2B2B"],
  finance: ["Finance", "#2CC5B5", "#0E7A70"],
  sales: ["Sales", "#6AA6FF", "#1F5BC7"],
  marketing: ["Marketing", "#B39BFF", "#6446D0"],
  operations: ["Operations", "#9DB8C8", "#3E6680"],
  technology: ["Technology", "#5CD6EA", "#0B7488"],
  people: ["People", "#F2A0C2", "#A8396A"],
  legal: ["Legal", "#D6C39B", "#7A6536"],
  customers: ["Customers", "#F5B38A", "#9A4E1C"],
  research: ["Research", "#C9D46A", "#5F6A12"],
  product: ["Product", "#D69BEA", "#84389E"],
  neutral: ["Other", "#B8B8B8", "#5E625E"],
};
/** Which colour a department takes, by the words in its name. */
const TINT_WORDS: [RegExp, string][] = [
  [/exec|leader|chief|board|founder|management|general|strategy|oversight|audit/i, "executive"],
  [/financ|account|book|payroll|billing|tax/i, "finance"],
  [/sales|business dev|revenue|partnership/i, "sales"],
  [/market|brand|communic|content|social|pr\b|creative|design|writing/i, "marketing"],
  [/oper|supply|logistic|procure|facilit|kitchen|production|admin/i, "operations"],
  [/tech|engineer|it\b|develop|software|security|data|devops/i, "technology"],
  [/people|human|hr\b|talent|recruit/i, "people"],
  [/legal|complian|risk|contract|professional|practice/i, "legal"],
  [/nonprofit|non-profit|charit|fundrais|donor|volunteer|grant/i, "people"],
  [/customer|support|service|success|guest|client/i, "customers"],
  [/research|insight|intelligence|analy/i, "research"],
  [/product|project/i, "product"],
];
const tintOfDepartment = (department) => TINT_WORDS.find(([re]) => re.test(String(department ?? "")))?.[1] ?? "neutral";

/** The white symbols, drawn on a 24-unit grid with 1.7-unit strokes. */
export const SYMBOLS = {
  flag: ["Leadership", "M6 21V4M6 4h11l-2 4 2 4H6"],
  chart: ["Numbers", "M4 20h16M7 16v-4M12 16V8M17 16V9"],
  ledger: ["Books", "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11M9 8h6"],
  receipt: ["Invoices", "M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21zM9 8h6M9 12h6M9 16h3"],
  code: ["Code", "M8.5 8l-4 4 4 4M15.5 8l4 4-4 4M13.2 5.5l-2.4 13"],
  shield: ["Security", "M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"],
  pen: ["Writing", "M15 5l4 4L8 20H4v-4zM13 7l4 4"],
  megaphone: ["Promotion", "M4 10v4h3l8 4V6l-8 4H4zM18 9.5a3.5 3.5 0 0 1 0 5M7 14l1.2 5h2.4L9.6 15"],
  envelope: ["Email", "M4 6h16v12H4zM4 7l8 6 8-6"],
  target: ["Sales", "M12 21a9 9 0 1 1 9-9M12 16a4 4 0 1 1 4-4M12 12l7-7M15 5h4v4"],
  chat: ["Customers", "M5 5h14v10H10l-4 4v-4H5zM9 10h6"],
  people: ["People", "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5M16 5.2a3 3 0 0 1 0 5.6M17.5 14c2 .6 3 2.4 3 5"],
  scales: ["Legal", "M12 4v16M8 20h8M5 7h14M5 7l-2.6 6a2.8 2.8 0 0 0 5.2 0L5 7zM19 7l-2.6 6a2.8 2.8 0 0 0 5.2 0L19 7z"],
  search: ["Research", "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.2 15.2L20 20"],
  check: ["Quality", "M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6zM9 12l2 2 4-4"],
  layers: ["Product", "M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4"],
  calendar: ["Planning", "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"],
  flow: ["Operations", "M4 5h5v5H4zM15 14h5v5h-5zM9 7.5h3.5A2.5 2.5 0 0 1 15 10v4"],
  initials: ["Initials", ""],
};
/** A symbol from the words in the role, most specific first; then the department's. */
const SYMBOL_WORDS: [RegExp, string][] = [
  [/chief|general manager|ceo|founder|director|executive assistant/i, "flag"],
  [/book|ledger|reconcil/i, "ledger"],
  [/payable|receivable|billing|invoice|payroll|time and billing/i, "receipt"],
  [/security|it and/i, "shield"],
  [/quality|safety|health|qa\b|fact check|risk check|conflict/i, "check"],
  [/developer|engineer|release|devops|programm/i, "code"],
  [/email/i, "envelope"],
  [/writer|editor|content|copy|notes|design/i, "pen"],
  [/seo|advertis|social|marketing|merchandis|listing|outreach|brand|communic/i, "megaphone"],
  [/sales|account exec|prospect|lead finder|business dev|deal/i, "target"],
  [/support|customer|guest|returns|refund|intake|success|client/i, "chat"],
  [/recruit|people|human|hr\b|benefit|talent/i, "people"],
  [/legal|contract|complian|counsel/i, "scales"],
  [/research|analyst|intelligence|briefing|reporting|requirements|data/i, "search"],
  [/financ|controller|costing|cash|budget|counter/i, "chart"],
  [/product manager|product owner/i, "layers"],
  [/project|schedul|planner|production|calendar/i, "calendar"],
  [/oper|coordinat|procure|inventory|fulfil|supply|logistic/i, "flow"],
];
const symbolFor = (text) => SYMBOL_WORDS.find(([re]) => re.test(String(text ?? "")))?.[1];

/** What a tile shows for one agent: its symbol, its colour and its initials. Accepts an agent, or just its look. */
export function tileOf(subject) {
  const bot = subject?.character ? subject : { character: subject ?? {} };
  const character = bot.character ?? {};
  const role = (bot.id && roleOf(bot.id)) || null;
  const title = role?.title ?? bot.title ?? bot.listing?.title ?? bot.name ?? "";
  // On the chart, the agent's department; in the marketplace, its listed category; else the kind of work it does.
  const department = role?.department ?? bot.listing?.category ?? bot.group ?? "";
  const tint = TINTS[character.tint] ? character.tint : tintOfDepartment(department || title);
  const symbol = SYMBOLS[character.symbol] ? character.symbol : symbolFor(title) ?? symbolFor(bot.name) ?? symbolFor(department) ?? "initials";
  return { tint, symbol, legend: legendOf(character, bot.type) };
}
const tintOf = (subject) => TINTS[tileOf(subject).tint];

/**
 * An agent's tile. Moods: "" (at rest), working (green cursor, blinking), waiting (amber cursor and a dashed
 * frame), done (a green tick), stuck (red cursor and a cross), asleep (dimmed). The name `keycap` is kept
 * because the whole app calls it; pass the agent itself, so its role and department pick the tile.
 */
export function keycap(subject, size = 40, mood = "", _extra3?) {
  const t = tileOf(subject);
  const [, tileColour] = TINTS[t.tint];
  const cursor = mood === "working" ? "#00D26A" : mood === "waiting" ? "#FFB020" : mood === "stuck" ? "#FF6B6B" : tileColour;
  const small = size < 28;
  const path = SYMBOLS[t.symbol]?.[1];
  const legend = escapeXml(t.legend);
  const n = [...t.legend].length;
  const mark = path
    ? `<g class="t-symbol" transform="translate(12 8.5)" fill="none" stroke="#F2F2F2" stroke-width="${small ? 2.4 : size < 48 ? 1.9 : 1.7}" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></g>`
    : `<text class="t-symbol" x="24" y="27.5" text-anchor="middle" font-family="JetBrains Mono, ui-monospace, Menlo, monospace" font-weight="700" font-size="${n === 1 ? 17 : n === 2 ? 14 : 11}" fill="#F2F2F2">${legend}</text>`;
  const badge =
    mood === "done" && !small
      ? `<circle cx="41" cy="7" r="6" fill="#00D26A" stroke="var(--panel, #fff)" stroke-width="1.5"/><path class="k-tick" d="M38.4 7.2l1.8 1.8 3.4-3.6" fill="none" stroke="#04210F" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="8"/>`
      : mood === "stuck" && !small
        ? `<circle cx="41" cy="7" r="6" fill="#FF6B6B" stroke="var(--panel, #fff)" stroke-width="1.5"/><path d="M38.8 4.8l4.4 4.4M43.2 4.8l-4.4 4.4" stroke="#2B0505" stroke-width="1.6" stroke-linecap="round"/>`
        : "";
  const frame = mood === "waiting" ? `<rect class="k-march" x="0.5" y="0.5" width="47" height="47" rx="12.5" fill="none" stroke="#FFB020" stroke-width="1.4" stroke-dasharray="3 2.6"/>` : "";
  const svg =
    `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 48 48">${frame}` +
    `<rect class="t-tile" x="2" y="2" width="44" height="44" rx="11" fill="#0A0A0A" stroke="#2A2A2A" stroke-width="${small ? 2 : 1}"/>${mark}` +
    `<rect class="t-cursor" x="${small ? 16 : 18}" y="${small ? 33.5 : 34.5}" width="${small ? 16 : 12}" height="${small ? 6 : 5}" rx="1" fill="${cursor}"/>${badge}</svg>`;
  const node = h("span", { class: `keychar tile ${mood ? `k-${mood}` : "k-idle"}`, style: `--bot: ${tileColour}` });
  node.innerHTML = svg;
  return node;
}

export const isLive = (q) => q.status === "running" || q.status === "waiting";
// "done" (the tick) only for a result that passed its check.
export const mood = (q) =>
  q?.status === "waiting" ? "waiting" : q?.status === "running" || q?.checking ? "working" : q?.status === "failed" || (q?.check && !q.check.passed) ? "stuck" : q?.check?.passed ? "done" : "";

/** How a quest stands: a glyph and a word or two, and whether it needs attention. */
export function standing(q) {
  if (q.status === "waiting") return ["◌ Waiting on you", "loud"];
  if (q.status === "asking" && q.plan?.status === "proposed") return ["◌ Plan to approve", "loud"];
  if (q.status === "asking") return ["? Needs your answer", "loud"];
  if (q.status === "running") return q.template?.tries ? [`● Fixing, try ${q.template.tries} of ${q.template.maxTries}`, "loud"] : ["● Working", "loud"];
  if (q.checking) return ["◌ Checking the result", "loud"];
  if (q.check && !q.check.passed && q.status === "done") return ["✕ Check failed", "loud"];
  if (q.branch && !q.outcome && q.changedFiles === 0 && q.status === "done") return ["✓ Done, no changes", ""];
  if (q.branch && !q.outcome && q.status !== "failed") return [q.check?.passed ? "✓ Checked, ready for review" : "→ Ready for review", "loud"];
  if (q.outcome === "accepted") return ["✓ Changes kept", ""];
  if (q.outcome === "undone") return ["↶ Undone", ""];
  if (q.resumedAt && q.status === "done") return ["↺ Done after restart", ""];
  if (q.check?.passed && q.status === "done") return ["✓ Checked", ""];
  return { done: ["✓ Done", ""], stopped: ["■ Stopped", ""], budget: ["■ Hit its budget", ""], failed: ["✕ Failed", "loud"] }[q.status] || [q.status, ""];
}

export function modelChip(info) {
  if (!info?.kind) return h("span", { class: "chip bad", title: info?.label || "" }, "No model");
  if (info.kind === "anthropic") return h("span", { class: "chip", title: info.label }, "Claude, key");
  return h("span", { class: "chip", title: info.label }, info.free ? "Local" : "Your key");
}

export const POWER_NAMES = {
  web: "Search the web and read pages",
  memory: "Remember things between tasks",
  skills: "Follow saved procedures",
  search: "Look through past chats",
  files: "Read and write files",
  shell: "Run commands on this computer",
  api: "Use web services with a saved key",
  schedule: "Set up repeating work",
  browser: "Use a browser (no longer available)",
  connectors: "Use your connected services",
};

// ---------- the inbox ----------
// One place for what needs the person, what is being worked on and what got
// done, across chats and bots.
const RECENT = 3 * 24 * 3600 * 1000;
export function inboxItems() {
  const quests = state.quests ?? [];
  const needs: any[] = [];
  for (const q of quests) {
    const recent = Date.now() - new Date(q.updatedAt).getTime() < RECENT;
    if (q.approvals?.length) needs.push({ kind: "approval", q, approval: q.approvals[0] });
    else if (q.status === "asking" && q.plan?.status === "proposed") needs.push({ kind: "plan", q });
    else if (q.status === "asking") needs.push({ kind: "asking", q });
    else if (q.branch && !q.outcome && !isLive(q) && q.status !== "failed" && q.changedFiles !== 0) needs.push({ kind: "review", q });
    else if (q.check && !q.check.passed && q.status === "done" && recent) needs.push({ kind: "check", q });
    else if (q.status === "failed" && recent) needs.push({ kind: "failed", q });
    else if (q.status === "budget" && recent) needs.push({ kind: "budget", q });
  }
  // Finished work from the Tasks board waits for Accept or Send back; a task whose code changes are under review is listed once.
  for (const t of state.workItems ?? []) {
    if (t.status !== "review" || !t.quest) continue;
    const q = quests.find((x) => x.id === t.quest);
    if (q && !needs.some((n) => n.q === q)) needs.push({ kind: "taskreview", q, t });
  }
  for (const c of state.convs ?? []) if (c.needsApproval) needs.push({ kind: "chat", c });
  for (const bot of state.crew?.bots ?? []) if (bot.month?.state === "stopped") needs.push({ kind: "monthly", bot });
  if (state.crew?.budgets?.total.state === "stopped") needs.push({ kind: "total" });
  for (const p of state.serviceProblems ?? []) needs.push({ kind: "service", p });
  // An automation whose last run did not work, or was left out: said once for that run, so nothing fails in silence.
  for (const j of state.autoJobs ?? []) if (j.enabled && j.last && (j.last.outcome === "failed" || j.last.outcome === "skipped")) needs.push({ kind: "auto", j });
  const working = [...quests.filter((q) => isLive(q) && !q.approvals?.length).map((q) => ({ q })), ...(state.convs ?? []).filter((c) => c.running && !c.needsApproval).map((c) => ({ c }))];
  const today = new Date().toDateString();
  const done = quests.filter((q) => !isLive(q) && new Date(q.updatedAt).toDateString() === today && !needs.some((n) => n.q === q));
  return { needs, working, done };
}

/** Tasks the person assigned themselves (not the parts handed on from them), newest first. */
export const ownTasks = () => (state.quests ?? []).filter((q) => q.chain).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
/** When the person last looked at their updates; an update newer than this is unread. */
export const seenUpdates = () => {
  try {
    return localStorage.getItem("talqava.updatesSeen") || "";
  } catch {
    return "";
  }
};

/** One update from the team, as a message: who, what happened, what they said, what it cost. */
export function updateCard(q, { compact = false } = {}) {
  const live = isLive(q);
  const waiting = q.approvals?.length;
  const failed = q.status === "failed" || q.status === "budget" || (q.check && !q.check.passed);
  const headline = waiting ? "needs your approval" : live ? "is working on" : q.status === "failed" ? "could not finish" : q.status === "budget" ? "stopped at its budget" : q.status === "stopped" ? "was stopped on" : "finished";
  const parts = q.chain?.tasks > 1 ? `${q.chain.finished} of ${q.chain.tasks - 1} parts finished${q.chain.working ? `, ${q.chain.working} under way` : ""} (${(q.chain.who ?? []).join(", ")})` : "";
  const doing = live && !waiting ? (q.activity ? plainStep(q.activity.name, q.activity.input) : "Thinking") : "";
  const words = q.status === "failed" && q.note ? q.note : q.said;
  const unread = !live && String(q.updatedAt) > seenUpdates();
  return h(
    "article",
    { class: `update ${live ? "live" : ""} ${failed ? "bad" : ""} ${unread ? "unread" : ""}`, style: botStyle(q.bot), onclick: () => go("quest", q.id), tabindex: "0", onkeydown: (e) => e.key === "Enter" && go("quest", q.id) },
    keycap(q.bot, compact ? 30 : 40, mood(q), q.bot.type),
    h(
      "div",
      { class: "grow" },
      h("div", { class: "uhead" }, h("b", {}, `${q.bot.name} ${headline}`), h("span", { class: "utime" }, `${shortWhen(q.updatedAt)}, ${money(q.chain?.cost ?? q.cost ?? 0)}`)),
      h("div", { class: "utitle" }, q.title),
      doing ? h("div", { class: "unow" }, h("i", { class: "dot", "aria-hidden": "true" }), doing) : null,
      parts ? h("div", { class: "uparts" }, parts) : null,
      words ? h("div", { class: `uwords ${compact ? "short" : ""}` }, compact ? words.slice(0, 220) + (words.length > 220 ? "…" : "") : words) : live ? null : h("div", { class: "uwords muted" }, "It left no report."),
      h("div", { class: "ufoot" }, h("button", { class: "plain small", onclick: (e) => (e.stopPropagation(), (state.openReceipt = q.id), go("quest", q.id)) }, "See the receipt")),
    ),
  );
}

// ---------- the library ----------
// Documents the person shares with their agents. Files are dropped here (or
// into the folder itself); the app reads them into the organization's
// database, and agents search them as they work. Each document says who may use it.
export const sizeWords = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

const LIB_ICONS = {
  folder: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.2l2 2.2h8.8A1.5 1.5 0 0 1 21 9.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/></svg>',
  lock: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>',
  ai: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/><rect x="7" y="7" width="10" height="10" rx="2.5"/></svg>',
  up: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
};
export const libIcon = (name, cls = "") => {
  const node = h("span", { class: `libicon ${cls}`, "aria-hidden": "true" });
  node.innerHTML = LIB_ICONS[name];
  return node;
};
export const libParent = (rel) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
export const libBase = (rel) => rel.slice(rel.lastIndexOf("/") + 1);
export const IMAGE_TYPES = new Set<any>(["png", "jpg", "jpeg", "gif", "webp", "svg"]);
export const VIDEO_TYPES = new Set<any>(["mp4", "mov", "webm"]);
export const AUDIO_TYPES = new Set<any>(["mp3", "m4a", "wav", "ogg"]);
export const KIND_COLORS = { pdf: "#ff6b6b", doc: "#5aa9ff", docx: "#5aa9ff", xls: "#3ddc84", xlsx: "#3ddc84", csv: "#3ddc84", ppt: "#ffb020", pptx: "#ffb020", md: "#b8b8b8", txt: "#b8b8b8" };

/** Says in a few words who may use something: every agent, some departments, or nobody (private). */
export function accessLabel(item, bots) {
  const a = item.access;
  if (a.private) return "Private";
  if (a.everyone) return "All agents";
  const names = [...a.departments, ...a.agents.map((x) => bots.get(x)?.name ?? x)];
  return names.length ? (names.length > 2 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", ")) : "No agents";
}

/** A small modal: resolves with what the person chose, or null. */
export function libDialog(title, body, buttons) {
  return new Promise<any>((resolve) => {
    const dialog = h("dialog", { class: "needs libdialog" });
    const done = (value) => (dialog.close(), dialog.remove(), resolve(value));
    fill(dialog, h("h2", {}, title), body, h("div", { class: "row end" }, h("button", { class: "plain", onclick: () => done(null) }, "Cancel"), buttons.map(([label, value, primary]) => h("button", { class: primary ? "primary" : "", onclick: () => done(typeof value === "function" ? value() : value) }, label))));
    dialog.addEventListener("cancel", (e) => (e.preventDefault(), done(null)));
    document.body.append(dialog);
    dialog.showModal();
  });
}

// ---------- the activity log: every operation, by you and by each agent ----------
const AUDIT_KINDS = [["", "Everything"], ["task", "Tasks"], ["tool", "Agent actions"], ["approval", "Approvals"], ["spend", "Spending"], ["problem", "Problems"], ["library", "Library"], ["settings", "Settings"], ["integration", "Connections"], ["organization", "Organization"], ["workspace", "Workspace"], ["chat", "Chats"], ["inbox", "Inbox"]];
const AUDIT_SINCE = [["", "All time"], ["1", "Last 24 hours"], ["7", "Last 7 days"], ["30", "Last 30 days"]];

async function auditView() {
  ui.body.className = "body";
  ui.log = null;
  ui.audit ??= { kind: "", actor: "", since: "7", q: "" };
  const f = ui.audit;
  const col = h("div", { class: "auditpage" });
  fill(ui.body, h("main", { class: "center" }, col));
  await loadCrew().catch(() => {});
  const bots = state.crew?.bots ?? [];
  const since = f.since ? new Date(Date.now() - Number(f.since) * 24 * 3600 * 1000).toISOString() : "";
  let data;
  try {
    data = await api("GET", `audit?limit=1000&kind=${encodeURIComponent(f.kind)}&actor=${encodeURIComponent(f.actor)}&q=${encodeURIComponent(f.q)}&since=${encodeURIComponent(since)}`);
  } catch (err) {
    return fill(col, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "audit") return;
  const again = () => auditView();
  // Whether the record still matches its seals: nothing changed, removed or added by hand.
  const sealBox = h("div", { role: "status" });
  api("GET", "audit/verify")
    .then((v) =>
      sealBox.isConnected || state.view === "audit"
        ? fill(
            sealBox,
            v.intact
              ? h("p", { class: "note small sealok" }, h("span", { class: "chip on" }, "Record intact"), ` ${v.checked.toLocaleString()} sealed entr${v.checked === 1 ? "y" : "ies"} checked just now: none changed, removed or added by hand.${v.unsealed ? ` ${v.unsealed.toLocaleString()} older entries were written before sealing began and are not covered.` : ""}`)
              : h("div", { class: "banner error" }, h("b", {}, "The audit record does not match its seals. "), `${v.problem?.why ?? ""}${v.problem?.at ? ` Near the entry of ${when(v.problem.at)}.` : ""} Someone or something changed the record outside Talqava. Entries after this point cannot be relied on.`),
          )
        : null,
    )
    .catch(() => {});
  const pick = (key, options, label) => h("select", { "aria-label": label, onchange: (e) => ((f[key] = e.target.value), again()) }, options.map(([v, t]) => h("option", { value: v, selected: v === f[key] }, t)));
  const who = pick("actor", [["", "Everyone"], ["owner", "You"], ["agents", "All agents"], ...bots.map((b) => [b.id, b.title || b.name])], "Who");
  const find = h("input", { type: "search", placeholder: "Search: a command, a file, a task…", value: f.q, "aria-label": "Search the activity log" });
  find.addEventListener("keydown", (e) => e.key === "Enter" && ((f.q = find.value.trim()), again()));
  const spent = data.entries.reduce((n, e) => n + (e.kind === "spend" && e.cost ? e.cost : 0), 0);
  const problems = data.entries.filter((e) => e.ok === false || e.kind === "problem").length;
  // "Started the app" is recorded every time Talqava opens. It stays in the record and the export; in the list it
  // is left out unless asked for, so what was actually done is not buried under it.
  const starts = data.entries.filter((e) => e.action === "Started the app").length;
  const plain = !f.q && !f.kind && !ui.auditStarts;
  const listed = plain ? data.entries.filter((e) => e.action !== "Started the app") : data.entries;
  const byAgent = data.entries.filter((e) => e.actor !== "owner" && e.actor !== "system").length;

  const csv = async () => {
    // The export takes up to 5,000 operations matching the filters, more than the page shows.
    const all = await api("GET", `audit?limit=5000&kind=${encodeURIComponent(f.kind)}&actor=${encodeURIComponent(f.actor)}&q=${encodeURIComponent(f.q)}&since=${encodeURIComponent(since)}`).catch(() => data);
    const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["Time", "Who", "Kind", "What", "Detail", "Task", "Cost", "Worked"], ...all.entries.map((e) => [e.at, e.actorName, e.kind, e.action, e.detail ?? "", e.task ?? "", e.cost ?? "", e.ok === false ? "no" : "yes"])];
    const a = h("a", { href: URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv" })), download: `talqava-audit-${new Date().toISOString().slice(0, 10)}.csv` });
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const botOf = (id) => bots.find((b) => b.id === id);
  const row = (e) => {
    const bot = botOf(e.actor);
    const open = h("details", { class: `auditrow ${e.ok === false || e.kind === "problem" ? "bad" : ""}` });
    fill(
      open,
      h(
        "summary",
        {},
        h("span", { class: "atime" }, new Date(e.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })),
        h("span", { class: "awho", style: bot ? botStyle(bot) : "" }, bot ? keycap(bot, 20, "", bot.type) : h("span", { class: "sysavatar small", "aria-hidden": "true" }, e.actor === "owner" ? "Y" : "T"), h("span", {}, e.actorName)),
        h("span", { class: `akind ${e.kind}` }, (AUDIT_KINDS.find(([k]) => k === e.kind) ?? [e.kind, e.kind])[1]),
        h("span", { class: "awhat" }, h("b", {}, e.action), e.detail ? h("span", { class: "adetail" }, ` — ${e.detail}`) : null),
        h("span", { class: "acost" }, e.cost ? money(e.cost) : e.ok === false ? "✕" : ""),
      ),
      h(
        "div",
        { class: "auditmore" },
        e.detail ? h("pre", {}, e.detail) : null,
        h("div", { class: "row wrap" }, h("span", { class: "note small" }, `${new Date(e.at).toLocaleString()}, ${e.ok === false ? "did not work" : "worked"}${e.cost ? `, cost ${money(e.cost)}` : ""}`), e.task && (state.quests ?? []).some((q) => q.id === e.task) ? h("button", { class: "plain small", onclick: () => go("quest", e.task) }, "Open the task") : e.task ? h("button", { class: "plain small", onclick: () => go("chat", e.task) }, "Open the chat") : null),
      ),
    );
    return open;
  };

  fill(
    col,
    sealBox,
    h("div", { class: "row" }, h("div", { class: "grow" }, h("h1", {}, "Activity log"), h("p", { class: "lead" }, "Every operation, by you and by each agent: what was done, to what, whether it worked, and what it cost. Kept on this computer; keys and passwords are never written down.")), h("button", { onclick: csv, disabled: !data.entries.length }, "Export CSV")),
    h("div", { class: "auditfilters" }, find, who, pick("kind", AUDIT_KINDS, "Kind"), pick("since", AUDIT_SINCE, "When")),
    h("div", { class: "auditstats" }, [[String(data.total), `operation${data.total === 1 ? "" : "s"}`], [String(byAgent), "by agents"], [String(problems), "did not work"], [money(spent), "spent"]].map(([n, t]) => h("div", {}, h("b", {}, n), h("span", {}, t)))),
    starts && !f.q && !f.kind ? h("p", { class: "note small" }, ui.auditStarts ? `Showing ${starts} time${starts === 1 ? "" : "s"} the app was opened. ` : `${starts} line${starts === 1 ? "" : "s"} saying the app was opened ${starts === 1 ? "is" : "are"} left out. `, h("button", { class: "plain link", onclick: () => ((ui.auditStarts = !ui.auditStarts), again()) }, ui.auditStarts ? "Leave them out" : "Show them")) : null,
    listed.length ? h("div", { class: "auditlist" }, listed.map(row)) : h("div", { class: "card quiet" }, h("b", {}, "Nothing recorded for these filters."), h("span", { class: "note" }, " Everything you and your agents do from now on is recorded here.")),
    data.total > data.entries.length ? h("p", { class: "note small" }, `Showing the newest ${data.entries.length} of ${data.total}. Narrow the filters to see the rest; Export CSV includes up to 5,000.`) : null,
  );
}

// ---------- one quest ----------
/** A plan an agent wrote before starting: waiting for the owner, being revised, or approved. */
export function planCard(q, after: any = null) {
  const p = q?.plan;
  if (!p) return null;
  const steps = p.steps?.length ? h("ol", { class: "plansteps" }, p.steps.map((st) => h("li", {}, st.what, h("span", { class: "note small" }, `, ${/^(you|me|myself)$/i.test(st.who) ? q.bot.name : st.who}`)))) : null;
  const estimate = p.estimate != null ? h("p", { class: "note small" }, `Its estimate to carry it out: about ${money(p.estimate)}.`) : null;
  if (p.status === "drafting") return h("div", { class: "card plancard" }, h("b", {}, "Writing its plan"), h("p", { class: "note small" }, "This is a task for a lead, so it plans first and waits for your approval before starting the work."));
  if (p.status === "changes") return h("div", { class: "card plancard" }, h("b", {}, "Revising its plan"), h("p", { class: "note small" }, `You asked: ${p.feedback}`));
  if (p.status === "approved") return h("details", { class: "card plancard" }, h("summary", {}, h("b", {}, "Approved plan"), h("span", { class: "note small" }, `, version ${p.version}`)), h("p", {}, p.summary), steps, estimate);
  const changes = h("textarea", { rows: 2, placeholder: "What should change? For example: “Do the cafés in the north first, and keep it under $2.”", "aria-label": "Changes to the plan" });
  const decide = (decision) =>
    attempt(async () => {
      await api("POST", `quests/${q.id}/plan`, { decision, comment: changes.value });
      ui.qplanKey = null;
      if (after) after();
      else refreshQuest();
    }, ui.qnote ?? null);
  return h(
    "div",
    { class: "card plancard waiting" },
    h("div", { class: "row" }, h("b", { class: "grow" }, `Plan for your approval${p.version > 1 ? ` (version ${p.version})` : ""}`), h("span", { class: "tag" }, "Waiting on you")),
    h("p", {}, p.summary),
    steps,
    estimate,
    h("p", { class: "note small" }, "Nothing has been started or handed on yet. Approve it to let the agent carry it out, or say what should change and it will revise the plan."),
    changes,
    h("div", { class: "row" }, h("button", { class: "primary", onclick: () => decide("approve") }, "Approve the plan"), h("button", { onclick: () => decide("changes") }, "Ask for changes")),
  );
}

/** What a stopped run left for whoever carries on: why, what it did and changed, and where to pick up. */
export function handoverCard(q) {
  return q?.handover && !isLive(q) && q.status !== "done"
      ? h(
          "details",
          { class: "card handover", open: q.stop === "repeat" || q.stop === "failing" },
          h("summary", {}, h("b", {}, "Hand-over note"), h("span", { class: "note small" }, `, stopped ${when(q.handover.at)}: ${q.handover.why}`)),
          q.handover.did.length ? [h("div", { class: "label" }, "What it did last"), h("ul", {}, q.handover.did.map((d) => h("li", {}, d)))] : null,
          q.handover.changed.length ? [h("div", { class: "label" }, "What it changed"), h("ul", {}, q.handover.changed.map((c) => h("li", {}, c)))] : null,
          q.handover.lastWords ? [h("div", { class: "label" }, "What it last said"), h("p", { class: "handwords" }, q.handover.lastWords)] : null,
          h("p", {}, h("b", {}, "Next: "), q.handover.next),
          h("p", { class: "note small" }, "Say “continue” below, or press Try again on the task, and it picks up from this note."),
        )
      : null;
}

const BOARD_WORDS = { finding: "Finding", decision: "Decision", question: "Question", blocker: "Blocker", handover: "Hand-over", note: "Note" };

/**
 * The shared board of the task tree this run belongs to: what the agents on it have posted, and a box for the owner
 * to post too. The box is made once, so a refresh of the list never wipes what is being typed.
 */
function taskBoard() {
  const list = h("div", { class: "boardlist" });
  const text = h("textarea", { rows: 2, placeholder: "Post a note every agent on this task will see, e.g. “Use the November export in the Finance folder.”", "aria-label": "Note for the board" });
  const kind = h("select", { "aria-label": "Kind of note" }, ["note", "decision", "question", "finding"].map((k) => h("option", { value: k }, BOARD_WORDS[k])));
  const form = h(
    "form",
    {
      class: "row boardform",
      onsubmit: (e) => {
        e.preventDefault();
        if (!text.value.trim()) return;
        attempt(async () => {
          await api("POST", `quests/${state.convId}/board`, { kind: kind.value, text: text.value });
          text.value = "";
          refreshQuest();
        }, ui.qboard);
      },
    },
    kind,
    text,
    h("button", { class: "small" }, "Post"),
  );
  const box = h("details", { class: "card taskboard" }, h("summary", {}, h("b", {}, "Task board"), h("span", { class: "note small count" })), list, form);
  return {
    node: box,
    show(posts: any[] = []) {
      box.querySelector(".count").textContent = posts.length ? `, ${posts.length} note${posts.length === 1 ? "" : "s"} from everyone on this task` : ", empty so far: agents post findings, decisions, questions and blockers here";
      if (posts.some((p) => p.kind === "blocker" || p.kind === "question") && !box.dataset.seen) (box.open = true), (box.dataset.seen = "1");
      fill(
        list,
        posts.length
          ? posts.map((p) => h("div", { class: `boardpost ${p.kind}` }, h("span", { class: "tag" }, BOARD_WORDS[p.kind] ?? p.kind), h("div", { class: "grow" }, h("div", {}, p.text), h("div", { class: "note small" }, `${p.authorName}, ${when(p.at)}`))))
          : h("p", { class: "note small" }, "Nothing yet."),
      );
    },
  };
}

function questView() {
  ui.body.className = "body questview";
  ui.qhead = h("div", { class: "subhead" });
  ui.qsteps = h("aside", { class: "side" });
  ui.qcenter = h("main", { class: "center flush" });
  ui.qright = h("aside", { class: "logcol" });
  fill(ui.body, ui.qhead, h("div", { class: "questcols" }, ui.qsteps, ui.qcenter, ui.qright));

  ui.tab = null;
  ui.tabs = h("div", { class: "tabs", role: "tablist" });
  ui.changesPanel = h("div", { class: "tabpanel pad", hidden: true });
  ui.receiptPanel = h("div", { class: "tabpanel pad", hidden: true });
  ui.convoPanel = h("div", { class: "tabpanel" }, conversationPane());
  ui.qnote = h("div", { class: "qnote" });
  ui.qplanKey = null;
  ui.qboardView = taskBoard();
  ui.qboard = h("div", { class: "qnote" }, ui.qboardView.node);
  fill(ui.qcenter, ui.tabs, ui.qnote, ui.qboard, ui.changesPanel, ui.receiptPanel, ui.convoPanel);
  ui.title = h("span");
  ui.meta = h("span", { class: "meta" });
  ui.changesFor = null;
  setRunning(false);
  connect(state.convId);
  refreshQuest(true);
}

async function refreshQuest(first = false) {
  const id = state.convId;
  let q;
  try {
    q = await api("GET", `quests/${id}`);
  } catch {
    go("people");
    return;
  }
  if (state.view !== "quest" || state.convId !== id) return;
  const changed = !state.quest || state.quest.id !== q.id || state.quest.status !== q.status || state.quest.outcome !== q.outcome;
  state.quest = q;
  // The plan card is drawn again only when the plan changes, so a refresh never wipes what the owner is typing in it.
  const planKey = q.plan ? `${q.plan.status}:${q.plan.version}:${q.handover?.at ?? ""}` : "";
  if (ui.qnote && (planKey !== ui.qplanKey || !q.plan)) (fill(ui.qnote, planCard(q), handoverCard(q)), (ui.qplanKey = planKey));
  ui.qboardView?.show(q.board);
  const [label, tone] = standing(q);
  const where = q.branch ? ["on branch ", h("code", {}, q.branch), ", your own branch is untouched"] : q.project ? [`in ${basename(q.project)}`] : ["in the workspace folder"];
  fill(ui.qhead, 
    h("button", { onclick: () => go("people") }, "Back to your team"),
    keycap(q.bot, 40, mood(q), q.bot.type),
    h(
      "div",
      { class: "titles" },
      h("h1", {}, q.title),
      h("div", { class: "sub" }, `${q.bot.name}${roleOf(q.bot.id) ? `, ${roleOf(q.bot.id).title}` : (q.bot.title && q.bot.title !== q.bot.name ? `, ${q.bot.title}` : "")}, `, ...where, q.parent ? [", assigned by ", h("button", { class: "plain link", onclick: () => go(q.parent.isQuest ? "quest" : "chat", q.parent.id) }, q.parent.by)] : null),
    ),
    ui.meta,
    h("span", { class: `pill solid ${tone}` }, label),
    h(
      "button",
      {
        class: "plain danger",
        title: "Delete this task",
        onclick: () =>
          confirm(q.branch && !q.outcome ? "Delete this task and undo its changes?" : "Delete this task from the log?") &&
          attempt(async () => {
            await api("DELETE", `quests/${q.id}`);
            await loadQuests();
            go("people");
          }),
      },
      "Delete",
    ),
  );
  renderQuestRight(q);
  renderTabs(q, first || changed);
  const conversation = await api("GET", `conversations/${id}`).catch(() => null);
  if (conversation && state.convId === id) renderSteps(q, conversation);
}

function renderTabs(q, pickDefault) {
  // A finished code quest opens on its changes, and stays there after they are kept or undone.
  const reviewable = q.branch && !isLive(q);
  const tabs = [...(q.branch ? [["changes", "Changes"]] : []), ["conversation", "Conversation"], ["receipt", "Receipt"]];
  // Opened from a "Receipt" button, the task starts on its receipt.
  if (state.openReceipt === q.id) ((ui.tab = "receipt"), (state.openReceipt = null), (pickDefault = false));
  if (pickDefault || !tabs.some(([key]) => key === ui.tab)) ui.tab = reviewable ? "changes" : "conversation";
  const show = (key, focus = false) => {
    ui.tab = key;
    ui.changesPanel.hidden = key !== "changes";
    ui.convoPanel.hidden = key !== "conversation";
    ui.receiptPanel.hidden = key !== "receipt";
    if (key === "receipt") renderReceipt(q);
    for (const b of ui.tabs.children) b.classList.toggle("on", b.dataset.key === key);
    if (key === "changes") renderChanges(q);
    if (key === "conversation" && focus) ui.input?.focus();
  };
  fill(ui.tabs, ...tabs.map(([key, label]) => h("button", { role: "tab", "data-key": key, onclick: () => show(key, true) }, label)));
  show(ui.tab);
}

async function renderChanges(q) {
  const panel = ui.changesPanel;
  const stamp = `${q.id}:${q.status}:${q.outcome}`;
  if (ui.changesFor === stamp) return;
  ui.changesFor = stamp;
  if (q.outcome === "accepted") {
    fill(panel, h("div", { class: "decide" }, h("b", {}, "Changes kept."), h("p", { class: "note" }, `They are one commit on ${q.branch}. To bring them into your branch, run: git merge ${q.branch}`)));
    return;
  }
  if (q.outcome) {
    fill(panel, h("div", { class: "decide" }, h("b", {}, q.outcome === "undone" ? "Task undone." : "The task changed nothing."), h("p", { class: "note" }, "Its branch and working copy were removed.")));
    return;
  }
  if (isLive(q)) {
    fill(panel, h("p", { class: "note" }, "You can review the changes when the task stops. Its work so far is in the Conversation tab."));
    return;
  }
  const changes = await attempt(() => api("GET", `quests/${q.id}/changes`), panel);
  if (!changes || state.quest?.id !== q.id) return;
  const files = splitDiff(changes.diff);
  const tab = ui.tabs.querySelector('[data-key="changes"]');
  if (tab) tab.textContent = `Changes, ${changes.files.length} file${changes.files.length === 1 ? "" : "s"}`;
  fill(panel, 
    ...(changes.files.length
      ? changes.files.map((f) => {
          const body = files.get(f.path) ?? [];
          const isNew = body.some((line) => line.startsWith("new file"));
          return h(
            "section",
            { class: "filediff" },
            h("div", { class: "fhead" }, h("span", { class: "grow" }, f.path), isNew ? h("span", { class: "muted" }, "new file") : null, h("span", { class: "plus" }, `+${f.added}`), h("span", { class: "minus" }, `−${f.removed}`)),
            h(
              "pre",
              {},
              body
                .filter((line) => !/^(diff --git|index |new file|deleted file|--- |\+\+\+ )/.test(line))
                .map((line) => h("span", { class: line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : line.startsWith("@@") ? "hunk" : "" }, line || " ")),
            ),
          );
        })
      : [h("p", { class: "note" }, "The task changed no files.")]),
    changes.truncated ? h("p", { class: "note" }, "Some of the changes are too long to show here.") : null,
    h(
      "div",
      { class: "decide" },
      h("div", {}, h("b", {}, changes.files.length ? "Ready for your review. " : "Nothing to keep. "), h("span", { class: "muted" }, "Keeping makes one commit on the task's branch; your current branch stays as it is.")),
      h(
        "div",
        { class: "row" },
        changes.files.length ? h("button", { class: "primary", onclick: () => attempt(async () => (await api("POST", `quests/${q.id}/accept`), afterDecision()), panel) }, "Keep the changes") : null,
        changes.files.length ? h("button", { onclick: () => (renderTabs(q, false), ui.tabs.querySelector('[data-key="conversation"]').click(), (ui.input.placeholder = `Tell ${q.bot.name} what to change…`)) }, "Ask for changes") : null,
        h(
          "button",
          { class: "danger", onclick: () => confirm("Throw away everything this task changed?") && attempt(async () => (await api("POST", `quests/${q.id}/undo`), afterDecision()), panel) },
          changes.files.length ? "Undo whole task" : "Close the branch",
        ),
      ),
    ),
  );
}

async function afterDecision() {
  ui.changesFor = null;
  await loadQuests();
  await refreshQuest(true);
}

/** The diff of each file, keyed by its path. */
function splitDiff(diff) {
  const files = new Map<any, any>();
  let current: any = null;
  for (const line of diff.split("\n")) {
    const head = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (head) files.set(head[2], (current = []));
    if (current) current.push(line);
  }
  return files;
}

function renderSteps(q, conversation) {
  const results = new Map<any, any>();
  for (const m of conversation.messages) {
    if (m.role === "user" && Array.isArray(m.content)) for (const b of m.content) if (b.type === "tool_result") results.set(b.tool_use_id, b);
  }
  const steps: any[] = [];
  for (const m of conversation.messages) {
    if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b.type !== "tool_use" && b.type !== "server_tool_use") continue;
      const result = results.get(b.id);
      const mark = b.type === "server_tool_use" ? "ok" : result ? (result.is_error ? "bad" : "ok") : q.status === "waiting" ? "wait" : isLive(q) ? "now" : "bad";
      steps.push([mark, NAMES[b.name] || b.name, summarize(b.name, b.input)]);
    }
  }
  const mark = (kind) => h("span", { class: `mark ${kind === "ok" ? "" : kind}` }, kind === "ok" ? "✓" : kind === "bad" ? "✗" : "");
  const end = q.status === "waiting" ? ["wait", "Waiting for your approval"] : isLive(q) ? ["now", "Working"] : q.branch && !q.outcome ? ["wait", "Waiting for your review"] : null;
  const powers = q.bot.powers ?? [];
  const missing = ["web", "files", "shell", "api"].filter((p) => !powers.includes(p));
  fill(ui.qsteps, 
    h("h2", { class: "label" }, "Steps"),
    h(
      "ul",
      { class: "steps" },
      steps.length ? steps.map(([kind, name, what]) => h("li", {}, mark(kind), h("span", {}, `${name} `, what ? h("code", {}, what.length > 60 ? `${what.slice(0, 60)}…` : what) : null))) : h("li", { class: "muted" }, "No tools used yet."),
      end ? h("li", {}, mark(end[0]), h("span", {}, end[1])) : null,
    ),
    h("h2", { class: "label" }, "Safety"),
    h(
      "p",
      { class: "note" },
      q.branch
        ? `Works on its own branch and copy of ${basename(q.project)}, started from your last commit. Undo removes every trace.`
        : "Works in the workspace folder. Shell commands and file changes ask first unless the agent runs everything.",
    ),
    h("p", { class: "note" }, `Powers: ${powers.map((p) => (POWER_NAMES[p] || p).toLowerCase()).join(", ") || "none"}.${missing.length ? ` No ${missing.map((p) => ({ web: "web", files: "files", shell: "shell", api: "API calls" })[p]).join(", no ")}.` : ""}`),
    q.readOutside ? h("p", { class: "note" }, "It has read outside content, so every change asks first.") : null,
    q.resumedAt ? h("p", { class: "note" }, `Picked up again after the app restarted, ${when(q.resumedAt)}.`) : null,
  );
}

/** The step budget as a row of ticks, one per step (grouped when there are many). */
function stepTicks(used, total) {
  if (!total) return null;
  const per = Math.ceil(total / 60);
  const count = Math.ceil(total / per);
  const filled = Math.min(count, Math.ceil(used / per));
  return h("div", { class: "ticks", role: "img", "aria-label": `${used} of ${total} steps used` }, Array.from({ length: count }, (_, i) => h("span", { class: i < filled ? "on" : "" })));
}

/** The quest's check: each item passed or failed, with what was found. */
function checkBlock(q) {
  if (!q.template) return null;
  const handOver =
    q.check && !q.check.passed && !q.checking && !isLive(q) && !q.outcome && q.model?.kind !== "anthropic"
      ? h(
          "button",
          { class: "primary", onclick: () => attempt(async () => (await api("POST", `quests/${q.id}/escalate`, {}), await loadQuests(), refreshQuest(true)), ui.qright) },
          "Hand to Claude",
        )
      : null;
  return h(
    "section",
    { class: "panel-block" },
    h("h2", { class: "label" }, "Check"),
    q.checking
      ? h("p", { class: "mono small" }, "◌ Checking the result…")
      : q.check
        ? h(
            "ul",
            { class: "checks-list" },
            q.check.items.map((item) => h("li", {}, h("span", { class: "mark" }, item.passed ? "✓" : "✕"), h("span", {}, item.label, item.detail && !item.passed ? h("pre", {}, item.detail) : null))),
          )
        : h("p", { class: "note" }, isLive(q) ? "Runs when the agent says it is done. A failed check goes back to the agent to fix." : "Not checked."),
    q.template.tries ? h("p", { class: "note" }, `Sent back to fix ${q.template.tries} time${q.template.tries === 1 ? "" : "s"} (up to ${q.template.maxTries}).`) : null,
    q.handedTo ? h("p", { class: "note" }, `Handed to ${q.handedTo}.`) : null,
    handOver ? [h("p", { class: "note" }, "The check still fails. A stronger model can pick up where this one stopped."), handOver] : null,
  );
}

/** Why a task exists, from the top: the mission, the group's goal, the owner's task, and each hand-off down to this one. */
export function whyChain(q) {
  const steps = q.why ?? [];
  if (steps.length <= 1) return null;
  return h(
    "ol",
    { class: "whychain", "aria-label": "Why this task exists" },
    steps.map((st) =>
      h(
        "li",
        { class: `why-${st.kind} ${st.id === q.id ? "here" : ""}` },
        h("span", { class: "whykind" }, st.kind === "mission" ? "Mission" : st.kind === "goal" ? `${st.who} purpose` : st.kind === "objective" ? "Goal" : st.kind === "project" ? "Project" : st.id === q.id ? (st.by ? `This task, ${st.who}` : `Your task, ${st.who}`) : st.by ? `Handed to ${st.who}` : `You asked ${st.who}`),
        st.kind === "task" && st.id !== q.id ? h("a", { href: "#", onclick: (e) => (e.preventDefault(), go("quest", st.id)) }, st.text) : h("span", {}, st.text),
      ),
    ),
  );
}

/** Saves a finished task's report as a page in the workspace, under a page the owner picks. */
async function fileAsPage(q, where) {
  const ws = await api("GET", "workspace").catch(() => ({ tree: [] }));
  const parent = h("select", { "aria-label": "Put it under" }, h("option", { value: "" }, "At the top of the workspace"), ws.tree.map((p) => h("option", { value: p.id }, p.title)));
  const title = h("input", { value: q.title, maxlength: 120, "aria-label": "Page title" });
  const got = await libDialog("Save the report as a page", h("div", { class: "composeform" }, h("label", {}, "Title", title), h("label", {}, "Put it under", parent), h("p", { class: "note small" }, "The page is linked to this task. You can edit it afterwards like any other page.")), [["Save as a page", () => ({ title: title.value.trim(), parent: parent.value }), true]]);
  if (!got) return;
  await attempt(async () => {
    const page = await api("POST", `quests/${q.id}/file`, got);
    openPage(page.id);
  }, where);
}

function renderQuestRight(q) {
  const spend = q.budget?.spend;
  const bot = state.crew?.bots.find((b) => b.id === q.bot.id);
  // The files and pages this task read, changed or made, so the link runs both ways.
  const filesBlock = h("section", { class: "panel-block" }, h("h2", { class: "label" }, "Files and pages"), h("p", { class: "note small" }, "Looking…"));
  api("GET", `quests/${q.id}/receipt`)
    .then((r) => fill(filesBlock, h("h2", { class: "label" }, "Files and pages"), r.pages?.length ? r.pages.map((p) => h("button", { class: "plain wstaskrow", onclick: () => openPage(p.page) }, h("span", { class: "grow" }, p.title), h("span", { class: "note small" }, p.how.join(", ")))) : h("p", { class: "note small" }, "This task has not read or made a file or page.")))
    .catch(() => filesBlock.remove());
  fill(ui.qright,
    q.why?.length > 1 ? h("section", { class: "panel-block" }, h("h2", { class: "label" }, "Why"), whyChain(q)) : null,
    filesBlock,
    !isLive(q) && q.said ? h("section", { class: "panel-block" }, h("h2", { class: "label" }, "Workspace"), h("p", { class: "note" }, "Keep this report where your agents can find it next time."), h("button", { class: "small", onclick: (e) => fileAsPage(q, e.currentTarget.parentElement) }, "Save the report as a page")) : null,
    checkBlock(q),
    h(
      "section",
      { class: "panel-block" },
      h("h2", { class: "label" }, "Budget"),
      stepTicks(q.steps, q.budget?.steps),
      h("div", { class: "mono small" }, `${money(q.cost || 0)}${spend ? ` of ${money(spend)}` : ""}, ${q.steps} of ${q.budget?.steps ?? "?"} steps`),
      h("p", { class: "note" }, `${q.bot.name} stops and asks when either runs out.`),
    ),
    h(
      "section",
      { class: "panel-block" },
      h("h2", { class: "label" }, "Model"),
      h("div", {}, q.model?.label || "Default model"),
      h("p", { class: "note" }, q.model?.kind === "anthropic" ? "Claude, on your key." : q.model?.free ? "Free, on this computer." : q.model?.kind ? "On your key with this provider." : ""),
    ),
    h(
      "section",
      { class: "panel-block" },
      h("h2", { class: "label" }, q.bot.name),
      h("div", { class: "mono small muted" }, roleLine(q.bot, roleOf(q.bot.id)?.title)),
      h("p", { class: "note" }, q.bot.source === "project" ? "From the repository's .crew/ folder." : q.bot.source === "personal" ? "Your own agent." : "A standard agent."),
      bot ? h("button", { onclick: () => go("bot", bot.id) }, `Edit ${q.bot.name}`) : null,
    ),
  );
}

// ---------- the receipt: what was done, what was not, and what each agent cost ----------
export const tokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
export const KINDS = { task: "Your task", handoff: "Handed on", question: "Question", decision: "Decision" };
const STATUS_WORDS = { done: "Finished", failed: "Failed", budget: "Out of budget", stopped: "Stopped", running: "Working", waiting: "Waiting" };

function receiptText(r) {
  const out = [`RECEIPT: ${r.title}`, `${new Date(r.startedAt).toLocaleString()}${r.endedAt ? ` to ${new Date(r.endedAt).toLocaleString()}` : " (still under way)"}`, `Total ${money(r.total)} of a ${money(r.budget)} budget, ${r.lines.length} parts, ${r.actions} actions, ${r.failedActions} did not work`, ...(r.saved >= 0.001 ? [`Saved about ${money(r.saved)} by shortening old outputs`] : []), "", "COST BY AGENT"];
  for (const a of r.byAgent) out.push(`  ${a.agent}: ${money(a.cost)}, ${a.tasks} part${a.tasks === 1 ? "" : "s"}, ${a.actions} actions, ${tokens(a.input)} read, ${tokens(a.output)} written`);
  out.push("", "NOT DONE");
  if (r.total > r.budget) out.push(`  The task cost ${money(r.total)}, over its ${money(r.budget)} budget.`);
  if (!r.notDone.length && !r.failedActions) out.push("  Nothing: every part finished.");
  for (const n of r.notDone) out.push(`  ${n.agent}: ${n.title.slice(0, 90)} - ${n.why}`);
  out.push("", "EVERY PART");
  for (const l of r.lines) {
    out.push(`  ${l.agent}, ${KINDS[l.kind] || l.kind}${l.from ? ` from ${l.from}` : ""}, ${STATUS_WORDS[l.status] || l.status}, ${money(l.cost)}, ${l.model}`, `    ${l.title.replace(/\s+/g, " ").slice(0, 160)}`);
    for (const x of l.calls ?? []) out.push(`    step: ${x.model}${x.backup ? " (backup)" : ""}, ${Math.round(x.ms / 100) / 10} s${x.cost !== undefined ? `, ${money(x.cost)}` : ""}`);
    for (const a of l.actions) out.push(`    ${a.ok ? "done    " : "NOT DONE"} ${NAMES[a.name] || a.name}: ${String(summarize(a.name, a.input)).replace(/\s+/g, " ").slice(0, 140)}${a.error ? ` (${a.error.replace(/\s+/g, " ").slice(0, 140)})` : ""}`);
  }
  return out.join("\n");
}

async function renderReceipt(q) {
  const panel = ui.receiptPanel;
  if (!panel) return;
  let r;
  try {
    r = await api("GET", `quests/${q.id}/receipt`);
  } catch (err) {
    return fill(panel, h("p", { class: "note" }, `The receipt could not be loaded: ${(err as Error).message}`));
  }
  if (!r || state.convId !== q.id) return;
  const open = new Set<any>([...panel.querySelectorAll("details[open]")].map((d) => d.dataset.id));
  const most = Math.max(...r.byAgent.map((a) => a.cost), 0.000001);
  // Not done: parts that did not finish, single actions that did not work, and going over the budget.
  const undone = [
    ...(r.total > r.budget ? [{ agent: "Budget", title: `The task cost ${money(r.total)}, over its ${money(r.budget)} budget.`, why: "" }] : []),
    ...r.notDone,
    ...r.lines.flatMap((l) => l.actions.filter((a) => !a.ok).map((a) => ({ agent: l.agent, title: `${NAMES[a.name] || a.name}: ${String(summarize(a.name, a.input))}`, why: a.error }))),
  ];
  const copy = h("button", { class: "small", onclick: () => navigator.clipboard?.writeText(receiptText(r)).then(() => ((copy.textContent = "Copied"), setTimeout(() => (copy.textContent = "Copy receipt"), 1500))) }, "Copy receipt");
  const save = h("button", { class: "small", onclick: () => {
    const a = h("a", { href: URL.createObjectURL(new Blob([receiptText(r)], { type: "text/plain" })), download: `receipt-${r.id}.txt` });
    a.click();
    URL.revokeObjectURL(a.href);
  } }, "Save as a file");
  fill(
    panel,
    h(
      "div",
      { class: "receipt" },
      h("div", { class: "rhead" }, h("div", { class: "grow" }, h("div", { class: "label" }, "Receipt"), h("h2", {}, r.title), h("div", { class: "note small" }, `${new Date(r.startedAt).toLocaleString()}${r.endedAt ? ` to ${new Date(r.endedAt).toLocaleTimeString()}` : ", still under way"}`)), copy, save),
      h(
        "div",
        { class: "rtotals" },
        h("div", {}, h("span", {}, "Total cost"), h("b", {}, money(r.total)), h("i", {}, `of a ${money(r.budget)} budget`)),
        h("div", {}, h("span", {}, "Parts"), h("b", {}, String(r.lines.length)), h("i", {}, `${r.lines.filter((l) => l.status === "done").length} finished`)),
        h("div", {}, h("span", {}, "Actions taken"), h("b", {}, String(r.actions)), h("i", { class: r.failedActions ? "bad" : "" }, r.failedActions ? `${r.failedActions} did not work` : "all worked")),
        h("div", {}, h("span", {}, "Reading and writing"), h("b", {}, tokens(r.input + r.output)), h("i", {}, `tokens: ${tokens(r.input)} read, ${tokens(r.output)} written`)),
      ),
      r.cached || r.saved >= 0.001
        ? h("p", { class: "note small" }, [r.cached && r.input ? `${Math.round((r.cached / r.input) * 100)}% of what the agents read came from the AI service's cache, at about a tenth of the price.` : "", r.saved >= 0.001 ? `Shortening large outputs the agents had already used saved about ${money(r.saved)}.` : ""].filter(Boolean).join(" "))
        : null,
      h("h3", {}, "Cost by agent"),
      h(
        "div",
        { class: "ragents" },
        r.byAgent.map((a) =>
          h(
            "div",
            { class: "ragent" },
            keycap(a, 26, "", a.type),
            h("div", { class: "grow" }, h("div", { class: "rname" }, h("b", {}, a.agent), h("span", {}, `${a.tasks} part${a.tasks === 1 ? "" : "s"}, ${a.actions} action${a.actions === 1 ? "" : "s"}${a.failed ? `, ${a.failed} did not work` : ""}, ${tokens(a.input + a.output)} tokens`)), h("div", { class: "rbar" }, h("i", { style: `width:${Math.max(2, (a.cost / most) * 100)}%` }))),
            h("div", { class: "rcost" }, h("b", {}, money(a.cost)), h("span", {}, r.total ? `${Math.round((a.cost / r.total) * 100)}%` : "")),
          ),
        ),
      ),
      h("h3", {}, `What was not done (${undone.length})`),
      undone.length
        ? h("div", { class: "rnot" }, undone.map((n) => h("div", { class: "rnotrow" }, h("b", {}, n.agent), h("span", { class: "grow" }, n.title.replace(/\s+/g, " ").slice(0, 110)), h("em", {}, n.why))))
        : h("p", { class: "note" }, "Nothing was left undone: every part finished and left a report."),
      h("h3", {}, "Every part, in order"),
      h("p", { class: "note small" }, "Open a part to see each action the agent took and whether it worked."),
      r.lines.map((l) =>
        h(
          "details",
          { class: `rline ${l.notDone ? "bad" : ""}`, "data-id": l.id, open: open.has(l.id) || undefined },
          h(
            "summary",
            {},
            keycap(l, 22, "", l.type),
            h("div", { class: "grow" }, h("div", { class: "rname" }, h("b", {}, l.agent), h("span", {}, `${KINDS[l.kind] || l.kind}${l.from ? ` from ${l.from}` : ""}, ${STATUS_WORDS[l.status] || l.status}, ${l.actions.length} action${l.actions.length === 1 ? "" : "s"}, ${l.model}`)), h("div", { class: "rtitle" }, l.title.replace(/\s+/g, " "))),
            h("div", { class: "rcost" }, h("b", {}, money(l.cost)), h("span", {}, `${tokens(l.input + l.output)} tokens`)),
          ),
          h(
            "div",
            { class: "rbody" },
            l.notDone ? h("div", { class: "rwhy" }, l.notDone) : null,
            l.actions.length
              ? h("ol", { class: "racts" }, l.actions.map((a) => h("li", { class: a.ok ? "" : "bad" }, h("span", { class: "rmark" }, a.ok ? "Done" : "Not done"), h("b", {}, NAMES[a.name] || a.name), h("span", { class: "grow" }, String(summarize(a.name, a.input)).replace(/\s+/g, " ").slice(0, 200)), a.error ? h("em", {}, a.error.replace(/\s+/g, " ")) : null)))
              : h("p", { class: "note small" }, "No actions: the agent only wrote its answer."),
            l.calls?.length ? stepsTable(l.calls) : null,
            l.pages?.length ? h("div", { class: "rpages" }, h("span", { class: "label" }, "Workspace pages"), l.pages.map((p) => h("button", { class: "plain small", onclick: () => openPage(p.page) }, `${p.title} (${p.how.map((x) => ({ read: "read", found: "found", changed: "changed", suggested: "suggested a change", filed: "saved here" })[x] ?? x).join(", ")})`))) : null,
            l.said ? h("div", { class: "rsaid" }, h("span", { class: "label" }, "Its report"), l.said) : null,
            l.id !== q.id ? h("button", { class: "plain small", onclick: () => go("quest", l.id) }, "Open this part") : null,
          ),
        ),
      ),
      h("p", { class: "note small" }, "Costs are estimated from each model's list price, the same way as everywhere else in the app."),
    ),
  );
}

/** A part's model calls: which model answered each, how long it took and what it cost. Backups are marked. */
function stepsTable(steps) {
  const secs = (ms) => (ms < 1000 ? "under a second" : ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
  const models = new Set<any>(steps.map((x) => x.model));
  const total = steps.reduce((n, x) => n + x.ms, 0);
  return h(
    "details",
    { class: "rsteps" },
    h("summary", {}, `${steps.length} step${steps.length === 1 ? "" : "s"}, ${secs(total)} thinking${models.size > 1 ? `, ${models.size} models` : `, ${[...models][0]}`}${steps.some((x) => x.backup) ? ", a backup answered" : ""}`),
    h(
      "table",
      { class: "rsteptable" },
      h("thead", {}, h("tr", {}, h("th", {}, "Step"), h("th", {}, "Model"), h("th", {}, "Time"), h("th", {}, "Cost"))),
      h("tbody", {}, steps.map((x, i) => h("tr", {}, h("td", {}, String(i + 1)), h("td", {}, x.model, x.backup ? h("span", { class: "tag warn" }, "backup") : null), h("td", {}, secs(x.ms)), h("td", {}, x.cost !== undefined ? money(x.cost) : "")))),
    ),
  );
}

// ---------- pages ----------
export function page(title, intro, ...children) {
  ui.body.className = "body two";
  ui.log = null;
  const col = h("div", { class: "col page" }, h("h1", {}, title), h("p", { class: "lead" }, intro), ...children);
  ui.body.className = "body";
  fill(ui.body, h("main", { class: "center" }, col));
  return col;
}

/** The two parts of Knowledge, to switch between at the top of each. */
export const knowledgeParts = (on) =>
  h("div", { class: "segmented knowparts", role: "tablist", "aria-label": "Parts of Knowledge" }, [["memory", "Memory", "What is remembered"], ["skills", "Skills", "How things are done"]].map(([view, label, tip]) => h("button", { role: "tab", class: on === view ? "on" : "", "aria-selected": String(on === view), title: tip, onclick: () => on !== view && go(view) }, label)));
