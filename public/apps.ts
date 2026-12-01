// Apps: the tools that live in Talqava Office. Office starts with none; the owner adds the ones they want.
//
// This is the first screen to live in a file of its own. It takes the page's building blocks (h, fill, api and the
// rest) from app.ts, which in turn shows these screens: the two files point at each other, which works because
// nothing here runs until a screen is opened. As the building blocks move into a file of their own, the pointer
// back to app.ts goes away.
import { api, areaOf, attempt, fill, go, h, icon, libDialog, state, toast, ui } from "/app.js";
import { appFrameView } from "/app-frame.js";
import { contactsNews, filesNews } from "/app-lines.js";
import { ago } from "/words.js";

/**
 * Office's own pages for the apps whose screens it still draws, and for Contacts' place in the menu. Every other app
 * opens in its own sealed frame (app-frame.ts) on the "app" page.
 */
const PLACES = {
  files: { area: "files", view: "office", views: ["office"], main: true },
  contacts: { area: "contacts", view: "contacts", views: ["contacts"], main: true },
  sheets: { area: "files", view: "sheets", views: ["sheets"] },
  slides: { area: "files", view: "slides", views: ["slides"] },
  projects: { area: "tasks", view: "projects", views: ["projects", "project"] },
};

/**
 * The apps that can live in Talqava Office: the ones added, and the ones the signed app catalog offers. An app is a
 * tool for one kind of work; Office is the team, the approvals and the connections around them. Office starts with
 * no apps: the owner adds each one they want, and can remove it again without losing what it holds. Each entry says
 * what it keeps, what it may use, who made it and under what licence, before it is added. Filled by loadApps().
 */
export const APPS: any[] = [];
/** Asks the server which apps are added and which can be. Called at start-up and after each change. */
export async function loadApps() {
  try {
    const got = await api("GET", "apps");
    APPS.splice(0, APPS.length, ...got.apps.map((a: any) => ({ ...a, ...(PLACES[a.id] ?? { area: null, view: "app", views: [] }) })));
  } catch {}
}
/** The app a page belongs to, if any. */
export const appOf = (view) => (view === "app" ? (APPS.find((a) => a.id === state.appId) ?? null) : (APPS.find((a) => a.views.includes(view)) ?? APPS.find((a) => a.main && a.area === areaOf(view)) ?? null));

/** Whether the owner has added this app. (Someone who used Files before apps had to be added keeps it.) */
export const hasApp = (id: string) => (state.config?.apps ?? []).includes(id);
/** Whether a page may open: an app's front page opens once the app is added, and Apps is shown until then. */
export const appOpen = (view: string) => {
  if (view === "app") return hasApp(state.appId);
  const a = APPS.find((x) => x.views.includes(view));
  // Projects stay open while projects are in use, so nobody loses the way to their own work.
  return !a || hasApp(a.id) || (a.id === "projects" && Boolean(state.projectsInUse));
};
/** Whether a kind of file is shown: sheets with the Sheets app, decks with the Slides app, the rest always. */
export const kindShown = (kind) => (kind !== "sheet" || hasApp("sheets")) && (kind !== "deck" || hasApp("slides"));
/** Opens an app. */
export const openApp = (a) => (a.view === "app" ? go("app", a.id) : go(a.view));

/** After a change, the settings and the list of apps are read again. */
async function reload() {
  state.config = await api("GET", "state");
  await loadApps();
}

/** Removing an app takes it out of view. What it holds is kept, and is all there when the app is added again. */
async function removeApp(a: any) {
  const yes = await libDialog(`Remove ${a.name}?`, h("p", {}, `${a.name} leaves your apps. Nothing in it is deleted: add ${a.name} again and it is all there.`), [["Remove", () => true, true]]);
  if (!yes) return;
  await attempt(async () => {
    await api("DELETE", `apps/${a.id}`);
    await reload();
    toast(`${a.name} is removed. What it holds is kept.`);
    appsView();
  });
}

/** What an app keeps, may use and may do, and who made it: shown before it is added or updated. */
const appFacts = (a, mayUse = a.mayUse) =>
  h(
    "dl",
    { class: "taskfacts" },
    h("dt", {}, "What it keeps"),
    h("dd", {}, a.keeps),
    h("dt", {}, "What it may use"),
    h("dd", {}, a.uses),
    mayUse?.length ? [h("dt", {}, "What it may do"), h("dd", {}, h("ul", { class: "appmay" }, mayUse.map((w) => h("li", {}, w))))] : null,
    h("dt", {}, "Your team"),
    h("dd", {}, a.team),
    h("dt", {}, "Made by"),
    h("dd", {}, `${a.maker}, ${a.licence} licence, version ${a.version}`, a.source ? [". ", h("a", { href: a.source, target: "_blank", rel: "noopener" }, "Read its code")] : null),
  );

/** Adding an app: what it keeps, what it may use, and who made it, before anything changes. */
async function addApp(a) {
  if (a.needsNewerOffice) return toast(`${a.name} needs a newer Talqava. Update Talqava, then add it.`);
  const yes = await libDialog(`Add ${a.name}?`, h("div", { class: "addapp" }, h("p", {}, a.about), appFacts(a), h("p", { class: "note small" }, "Every app is checked against Talqava's signature before it is added. It runs sealed off from the rest of this computer, and can do only what is listed here.")), [["Add", () => true, true]]);
  if (!yes) return;
  await attempt(async () => {
    await api("POST", `apps/${a.id}`);
    await reload();
    toast(`${a.name} is added.`);
    openApp(APPS.find((x) => x.id === a.id) ?? a);
  });
}

/** Bringing an app up to its newest version. What it holds is kept. A version that asks for more says so first. */
async function updateApp(a) {
  const u = a.update;
  const more = u.asksMore?.length ? h("div", {}, h("p", {}, `Version ${u.version} also asks to:`), h("ul", { class: "appmay" }, u.asksMore.map((w) => h("li", {}, w)))) : h("p", {}, `Version ${u.version} asks for nothing new.`);
  const yes = await libDialog(`Update ${a.name}?`, h("div", { class: "addapp" }, more, h("p", { class: "note small" }, "Everything it holds is kept.")), [["Update", () => true, true]]);
  if (!yes) return;
  await attempt(async () => {
    await api("POST", `apps/${a.id}`);
    await reload();
    toast(`${a.name} is up to date.`);
    appsView();
  });
}

/** Contacts: its screens are its own app now, in a sealed frame. Office keeps its place in the menu. */
export function contactsView() {
  const a = APPS.find((x) => x.id === "contacts");
  if (!a || !hasApp("contacts")) return go("apps");
  appFrameView(a);
}
/** Any other added app, on the "app" page. */
export function anyAppView() {
  const a = APPS.find((x) => x.id === state.appId);
  if (!a || !hasApp(a.id)) return go("apps");
  appFrameView(a);
}

/** What is being built next, shown plainly as coming so the page says where Talqava is going. No dates are promised. */
const COMING = [
  { name: "Meeting notes", glyph: "notes", about: "Notes from your meetings, with what was agreed, linked to the people in Contacts." },
  { name: "Mail", glyph: "inbox", about: "Your email, with replies your team drafts for you to send." },
];

/**
 * Apps: the tools your business runs on. A card for each app says what it holds and what happened in it lately;
 * apps that can be added and apps that are being built follow.
 */
export async function appsView() {
  ui.body.className = "body";
  ui.log = null;
  const col = h("div", { class: "simplepage appspage" });
  fill(ui.body, h("main", { class: "center" }, col));
  await loadApps();
  // What happened in each app lately, in up to three lines. An app that cannot say is shown without them.
  const news: Record<string, string[]> = {};
  if (hasApp("files"))
    try {
      const data = await api("GET", "workspace/office");
      const all = (data.files ?? []).filter((f: any) => kindShown(f.kind));
      news.files = filesNews(all.map((f: any) => ({ title: f.title, kind: f.kind, when: f.updatedAt, by: f.updatedBy })), all.filter((f: any) => f.suggestions).length, ago);
    } catch {}
  if (hasApp("contacts"))
    try {
      const data = await api("GET", "contacts");
      news.contacts = contactsNews(data.people, data.companies.length, ago);
    } catch {}
  if (state.view !== "apps") return;
  const mine = APPS.filter((a) => hasApp(a.id));
  const card = (a: any) =>
    h(
      "article",
      { class: "card appcard" },
      h("div", { class: "row appcardtop" }, h("span", { class: "appicon", "aria-hidden": "true" }, icon(a.glyph)), h("b", { class: "grow" }, a.name), h("button", { class: "plain small", onclick: () => removeApp(a), "aria-label": `Remove ${a.name}` }, "Remove"), a.update ? h("button", { class: "small", onclick: () => updateApp(a), "aria-label": `Update ${a.name} to version ${a.update.version}` }, "Update") : null, h("button", { class: "small", onclick: () => openApp(a), "aria-label": `Open ${a.name}` }, "Open")),
      h("p", { class: "note" }, a.about),
      news[a.id]?.length ? h("div", { class: "appnews" }, news[a.id].map((line, i) => h("span", { class: i === 0 ? "first" : "" }, line))) : null,
    );
  fill(
    col,
    h("h1", {}, "Apps"),
    mine.length
      ? [h("p", { class: "lead" }, h("b", {}, `${mine.length} app${mine.length === 1 ? "" : "s"}.`), " Your team can work in each one, and anything that sends, changes or deletes still waits for your yes."), h("div", { class: "appgrid" }, mine.map(card))]
      : h("p", { class: "lead" }, h("b", {}, "No apps yet."), " Office starts empty, so it holds only what your business uses. Add the apps you want below; you can remove any of them later and nothing in it is lost."),
    APPS.some((a) => !hasApp(a.id))
      ? [
          h("h2", { class: "simplelabel" }, mine.length ? "Add an app" : "Apps you can add"),
          h("div", { class: "appgrid" }, APPS.filter((a) => !hasApp(a.id)).map((a) => h("article", { class: "card appcard" }, h("div", { class: "row appcardtop" }, h("span", { class: "appicon", "aria-hidden": "true" }, icon(a.glyph)), h("b", { class: "grow" }, a.name), h("button", { class: "small primary", onclick: () => addApp(a), "aria-label": `Add ${a.name}` }, "Add")), h("p", { class: "note" }, a.about), h("p", { class: "note small" }, `By ${a.maker}, ${a.licence} licence.`)))),
        ]
      : null,
    !APPS.length ? h("p", { class: "note" }, "The app catalog could not be read just now, so there is nothing to add. Try again later.") : null,
    h("h2", { class: "simplelabel" }, "Coming next"),
    h("div", { class: "appgrid" }, COMING.map((a) => h("article", { class: "card appcard soon" }, h("div", { class: "row appcardtop" }, h("span", { class: "appicon dim", "aria-hidden": "true" }, icon(a.glyph)), h("b", { class: "grow" }, a.name), h("span", { class: "simplestate" }, "Being built")), h("p", { class: "note" }, a.about)))),
    h("p", { class: "note small appnext" }, "Apps share what they know: a person in Contacts is the same person in a file or a task. Every app comes from Talqava's app catalog, signed, and its code is open for anyone to read."),
  );
}
