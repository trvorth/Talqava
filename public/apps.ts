// Apps: the tools that live in Talqava Office. Office starts with none; the owner adds the ones they want.
//
// This is the first screen to live in a file of its own. It takes the page's building blocks (h, fill, api and the
// rest) from app.ts, which in turn shows these screens: the two files point at each other, which works because
// nothing here runs until a screen is opened. As the building blocks move into a file of their own, the pointer
// back to app.ts goes away.
import { activeOrg, api, areaOf, attempt, fill, go, h, icon, lab, libDialog, state, toast, ui } from "/app.js";
import { askBox, newTaskDialog } from "/tasks.js";
import { contactsNews, contactsSummary, filesNews } from "/app-lines.js";
import { ago, importWords } from "/words.js";

/**
 * The apps that can live in Talqava Office. An app is a tool for one kind of work; Office is the team, the approvals
 * and the connections around them. Office starts with no apps: the owner adds each one they want, and can remove it
 * again without losing what it holds. Each entry says what it keeps, what it may use, who made it and under what
 * licence, as every app will before it is added.
 */
export const APPS: any[] = [
  { id: "files", area: "files", name: "Files", full: "Talqava Files", about: "Documents, notes, pages and the files you bring from your computer.", glyph: "office", view: "office", maker: "Talqava", licence: "MIT", keeps: "Documents, notes, workspace pages and the files you bring in, on this computer.", uses: "Nothing outside this computer.", team: "Your agents may read files and write new ones. Changing a file you wrote waits for your yes." },
  { id: "contacts", area: "contacts", name: "Contacts", full: "Talqava Contacts", about: "Your customers, leads and suppliers, and the notes about them.", glyph: "contacts", view: "contacts", maker: "Talqava", licence: "MIT", keeps: "Names, email addresses, phone numbers, companies and notes, on this computer.", uses: "Nothing outside this computer.", team: "Your agents may look people up. Adding someone, changing them or writing a note waits for your yes." },
];
/** The app a page belongs to, if any. */
export const appOf = (view) => APPS.find((a) => a.area === areaOf(view)) ?? null;

/** Whether the owner has added this app. (Someone who used Files before apps had to be added keeps it.) */
export const hasApp = (id: string) => APPS.some((a) => a.id === id) && (state.config?.apps ?? []).includes(id);
/** Whether a page may open: an app's front page opens once the app is added, and Apps is shown until then. */
export const appOpen = (view: string) => {
  const a = APPS.find((x) => x.view === view);
  return !a || hasApp(a.id);
};

/** Removing an app takes it out of view. What it holds is kept, and is all there when the app is added again. */
async function removeApp(a: any) {
  const yes = await libDialog(`Remove ${a.name}?`, h("p", {}, `${a.name} leaves your apps. Nothing in it is deleted: add ${a.name} again and it is all there.`), [["Remove", () => true, true]]);
  if (!yes) return;
  await attempt(async () => {
    state.config = await api("PUT", "settings", { apps: (state.config?.apps ?? []).filter((x) => x !== a.id) });
    toast(`${a.name} is removed. What it holds is kept.`);
    appsView();
  });
}

/** Adding an app: what it keeps, what it may use, and who made it, before anything changes. */
async function addApp(a) {
  const yes = await libDialog(
    `Add ${a.name}?`,
    h("div", { class: "addapp" }, h("p", {}, a.about), h("dl", { class: "taskfacts" }, h("dt", {}, "What it keeps"), h("dd", {}, a.keeps), h("dt", {}, "What it may use"), h("dd", {}, a.uses), h("dt", {}, "Your team"), h("dd", {}, a.team), h("dt", {}, "Made by"), h("dd", {}, `${a.maker}, ${a.licence} licence`))),
    [["Add", () => true, true]],
  );
  if (!yes) return;
  await attempt(async () => {
    state.config = await api("PUT", "settings", { apps: [...(state.config?.apps ?? []), a.id] });
    toast(`${a.name} is added.`);
    go(a.view);
  });
}

/** Contacts: people and companies, and the notes about them. One list, one record at the right, one green button. */
export async function contactsView() {
  ui.body.className = "body";
  ui.log = null;
  ui.contacts ??= { tab: "people", q: "", open: null };
  const c = ui.contacts;
  const col = h("div", { class: "simplepage contactspage" });
  const panel = h("aside", { class: "taskpanel", hidden: true, "aria-label": "Contact" });
  fill(ui.body, h("main", { class: "center" }, col), panel);
  let data;
  try {
    data = await api("GET", "contacts");
  } catch (err) {
    return fill(col, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "contacts") return;
  const again = () => contactsView();
  const stand = contactsSummary(data.people, data.companies.length);
  const act = (fn, done = "") => attempt(async () => (await fn(), done && toast(done), await again()), col);
  const fields = (p: any = {}) => {
    const box = (label, key, extra = {}) => h("label", {}, label, h("input", { value: p[key] ?? "", "data-key": key, ...extra }));
    const form = h("div", { class: "composeform" }, box("Name", "name", { maxlength: 120, placeholder: "e.g. Dana Reyes" }), box("Email", "email", { type: "email" }), box("Phone", "phone"), box("Company", "companyName", { placeholder: "A new name adds the company", list: "contactcompanies" }), box("What they do", "role", { placeholder: "e.g. Owner, Buyer" }), h("datalist", { id: "contactcompanies" }, data.companies.map((x) => h("option", { value: x.name }))));
    const read = () => Object.fromEntries([...form.querySelectorAll("input")].map((i: any) => [i.dataset.key === "companyName" ? "company" : i.dataset.key, i.value]));
    return { form, read };
  };
  const add = async () => {
    const f = fields();
    const got = await libDialog("New contact", f.form, [["Add contact", () => f.read(), true]]);
    if (got) await attempt(async () => ((c.open = (await api("POST", "contacts/people", got)).id), await again()), col);
  };
  const bringIn = () => {
    const pick = h("input", { type: "file", accept: ".csv,text/csv" });
    pick.addEventListener("change", async () => {
      const file = pick.files?.[0];
      if (!file) return;
      const csv = await file.text();
      await attempt(async () => {
        const r = await api("POST", "contacts/import", { csv });
        toast(importWords(r));
        await again();
      }, col);
    });
    pick.click();
  };
  const words = c.q.toLowerCase().split(/\s+/).filter(Boolean);
  const match = (hay) => words.every((w) => hay.toLowerCase().includes(w));
  const people = data.people.filter((p) => match(`${p.name} ${p.email} ${p.phone} ${p.role} ${p.companyName}`));
  const companies = data.companies.filter((x) => match(`${x.name} ${x.website}`));
  const search = h("input", { type: "search", class: "contactsearch", placeholder: "Find a person or a company", value: c.q, "aria-label": "Find in Contacts" });
  search.addEventListener("input", () => ((c.q = search.value), drawList()));
  const more = h("details", { class: "automenu" }, h("summary", { "aria-label": "More for Contacts", title: "More" }, "⋯"));
  const pick = (label, run, cls = "") => h("button", { class: `plain ${cls}`, onclick: () => (more.removeAttribute("open"), run()) }, label);
  more.append(
    h(
      "div",
      { class: "automenulist" },
      pick("Bring in a list from a file", bringIn),
      pick("Remove Contacts from Apps", () => confirm("Remove Contacts from your apps?\n\nYour people, companies and notes are kept. Add Contacts again and they are all there.") && attempt(async () => ((state.config = await api("PUT", "settings", { apps: (state.config?.apps ?? []).filter((x) => x !== "contacts") })), go("apps")))),
    ),
  );
  const tabBtn = (key, label, n) => h("button", { class: `chip ${c.tab === key ? "on" : ""}`, "aria-pressed": String(c.tab === key), onclick: () => ((c.tab = key), again()) }, `${label} ${n}`);
  const list = h("div", {});
  const personRow = (p) =>
    h(
      "div",
      { class: `simplerow ${c.open === p.id ? "on" : ""}` },
      h("button", { class: "plain simplerowmain", onclick: () => ((c.open = p.id), drawPanel(), drawList()) }, h("span", { class: "simpletile initials", "aria-hidden": "true" }, p.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("")), h("span", { class: "simplewords" }, h("b", {}, p.name), h("span", { class: "note" }, [p.role, p.companyName, p.email].filter(Boolean).join(", ") || "No details yet"))),
      h("span", { class: "note small simplewhen" }, p.notes ? `Last note ${ago(p.lastTouch)}` : `Added ${ago(p.createdAt)}`),
    );
  const companyRow = (x) => {
    const rename = async () => {
      const name = h("input", { value: x.name, maxlength: 120 });
      const site = h("input", { value: x.website, placeholder: "e.g. reyesbakery.example" });
      const got = await libDialog(x.name, h("div", { class: "composeform" }, h("label", {}, "Name", name), h("label", {}, "Website", site)), [["Save", () => ({ name: name.value, website: site.value }), true]]);
      if (got) act(() => api("PATCH", `contacts/companies/${x.id}`, got));
    };
    return h(
      "div",
      { class: "simplerow" },
      h("button", { class: "plain simplerowmain", onclick: () => ((c.tab = "people"), (c.q = x.name), again()), title: "Show its people" }, h("span", { class: "simpletile", "aria-hidden": "true" }, icon("start")), h("span", { class: "simplewords" }, h("b", {}, x.name), h("span", { class: "note" }, `${x.people} ${x.people === 1 ? "person" : "people"}${x.website ? `, ${x.website}` : ""}`))),
      h("button", { class: "plain small", onclick: rename }, "Edit"),
      h("button", { class: "plain small danger", onclick: () => confirm(`Remove ${x.name}?\n\nIts ${x.people} ${x.people === 1 ? "person stays" : "people stay"} in Contacts, without a company.`) && act(() => api("DELETE", `contacts/companies/${x.id}`)) }, "Remove"),
    );
  };
  function drawList() {
    const rows = c.tab === "companies" ? companies.filter((x) => !c.q || match(`${x.name} ${x.website}`)) : data.people.filter((p) => match(`${p.name} ${p.email} ${p.phone} ${p.role} ${p.companyName}`));
    words.splice(0, words.length, ...c.q.toLowerCase().split(/\s+/).filter(Boolean));
    const shown = c.tab === "companies" ? data.companies.filter((x) => match(`${x.name} ${x.website}`)) : data.people.filter((p) => match(`${p.name} ${p.email} ${p.phone} ${p.role} ${p.companyName}`));
    fill(list, shown.length ? h("div", { class: "simplecard" }, shown.map(c.tab === "companies" ? companyRow : personRow)) : h("p", { class: "note simplecalm" }, c.q ? `Nothing matches “${c.q}”.` : c.tab === "companies" ? "No companies yet. Name one when you add a person and it appears here." : ""));
    void rows;
  }
  async function drawPanel() {
    if (!c.open) return (panel.hidden = true);
    let page;
    try {
      page = await api("GET", `contacts/people/${c.open}`);
    } catch {
      c.open = null;
      return (panel.hidden = true);
    }
    const p = page.person;
    const f = fields(p);
    f.form.querySelectorAll("input").forEach((i) => i.addEventListener("change", () => act(() => api("PATCH", `contacts/people/${p.id}`, f.read()))));
    // A note being written is kept while the rest of the page redraws, and cleared once it is saved.
    const note = h("textarea", { rows: 3, placeholder: "What was said, what was agreed, what to do next…", "aria-label": "A note about them" }, c.draft?.id === p.id ? c.draft.text : "");
    note.addEventListener("input", () => (c.draft = { id: p.id, text: note.value }));
    const save = () => note.value.trim() && act(async () => (await api("POST", `contacts/people/${p.id}/notes`, { text: note.value }), (c.draft = null)));
    const menu = h("details", { class: "automenu taskmenu" }, h("summary", { "aria-label": `More for ${p.name}`, title: "More" }, "⋯"));
    menu.append(h("div", { class: "automenulist" }, h("button", { class: "plain danger", onclick: () => confirm(`Remove ${p.name} from Contacts?\n\nThe notes about them are removed too.`) && ((c.open = null), act(() => api("DELETE", `contacts/people/${p.id}`))) }, "Remove from Contacts")));
    fill(
      panel,
      h("div", { class: "taskpanelhead" }, h("span", { class: "tasknum" }, p.companyName || "Contact"), h("span", { class: "grow" }), menu, h("button", { class: "plain small", "aria-label": "Close", onclick: () => ((c.open = null), (panel.hidden = true), drawList()) }, "✕")),
      h("h2", { class: "contactname" }, p.name),
      // Hand work about this person to the team, in one step.
      activeOrg().members.length ? h("div", { class: "taskactions row wrap" }, h("button", { class: "small", onclick: () => newTaskDialog({ name: `Follow up with ${p.name}`, text: `This is about ${p.name}${p.companyName ? ` at ${p.companyName}` : ""}, who is in Contacts. Read the notes about them there first.\n\n` }) }, "Ask the team")) : null,
      h("div", { class: "label" }, `Notes${page.notes.length ? ` (${page.notes.length})` : ""}`),
      note,
      h("div", { class: "row" }, h("button", { class: "small primary", onclick: save }, "Save note")),
      h("div", { class: "taskcomments" }, page.notes.map((n) => h("div", { class: `taskcomment ${n.by === "owner" ? "mine" : ""}` }, h("div", { class: "note small" }, `${n.byName}, ${ago(n.at)}`), h("div", {}, n.text)))),
      h("details", { class: "taskmore", open: !page.notes.length }, h("summary", {}, "Details"), f.form),
    );
    panel.hidden = false;
  }
  fill(
    col,
    h("div", { class: "row contactshead" }, h("div", { class: "grow" }, h("h1", {}, "Contacts"), h("p", { class: "lead" }, h("b", {}, stand.lead), ` ${stand.rest}`)), more, h("button", { class: "primary", onclick: add }, "New contact")),
    data.people.length && activeOrg().members?.length ? askBox({ placeholder: "Ask about your contacts, or have your team do something with them", brief: (said) => ({ title: said.slice(0, 80), description: `${said}\n\n[This is about the owner's contacts in Talqava. Look people and companies up with the contacts tool before answering.]` }) }) : null,
    !data.people.length
      ? h("div", { class: "card quiet firsttask" }, h("b", {}, "Nobody here yet."), h("p", { class: "note" }, "Add the people your business deals with: customers, leads, suppliers. Your team can then look them up, and write a note after each contact once you say yes."), h("div", { class: "row" }, h("button", { class: "primary small", onclick: add }, "New contact"), h("button", { class: "small", onclick: bringIn }, "Bring in a list from a file")))
      : [search, h("div", { class: "row wrap simplechips", role: "group", "aria-label": "Show" }, tabBtn("people", "People", people.length), tabBtn("companies", "Companies", companies.length)), list],
  );
  drawList();
  drawPanel();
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
  // What happened in each app lately, in up to three lines. An app that cannot say is shown without them.
  const news: Record<string, string[]> = {};
  if (hasApp("files"))
    try {
      const data = await api("GET", "workspace/office");
      const all = (data.files ?? []).filter((f: any) => lab("office") || (f.kind !== "sheet" && f.kind !== "deck"));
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
      h("div", { class: "row appcardtop" }, h("span", { class: "appicon", "aria-hidden": "true" }, icon(a.glyph)), h("b", { class: "grow" }, a.name), h("button", { class: "plain small", onclick: () => removeApp(a), "aria-label": `Remove ${a.name}` }, "Remove"), h("button", { class: "small", onclick: () => go(a.view), "aria-label": `Open ${a.name}` }, "Open")),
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
      ? [h("h2", { class: "simplelabel" }, mine.length ? "Add an app" : "Apps you can add"), h("div", { class: "appgrid" }, APPS.filter((a) => !hasApp(a.id)).map((a) => h("article", { class: "card appcard" }, h("div", { class: "row appcardtop" }, h("span", { class: "appicon", "aria-hidden": "true" }, icon(a.glyph)), h("b", { class: "grow" }, a.name), h("button", { class: "small primary", onclick: () => addApp(a) }, "Add")), h("p", { class: "note" }, a.about))))]
      : null,
    h("h2", { class: "simplelabel" }, "Coming next"),
    h("div", { class: "appgrid" }, COMING.map((a) => h("article", { class: "card appcard soon" }, h("div", { class: "row appcardtop" }, h("span", { class: "appicon dim", "aria-hidden": "true" }, icon(a.glyph)), h("b", { class: "grow" }, a.name), h("span", { class: "simplestate" }, "Being built")), h("p", { class: "note" }, a.about)))),
    h("p", { class: "note small appnext" }, "Apps share what they know: a person in Contacts is the same person in a file or a task."),
  );

}
