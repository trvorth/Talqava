// Talqava Contacts: people and companies, and the notes about them.
//
// One list, one record at the right, one green button. Everything it shows and changes goes through talqava.contacts,
// so Office keeps it to this app's permissions, and what it holds stays in Office when the app is removed.
"use strict";

const $list = document.getElementById("list");
const $panel = document.getElementById("panel");
const c = { tab: "people", q: "", open: null, draft: null };
let info = { hasTeam: false };
let data = { people: [], companies: [] };

// ---------- small helpers ----------
/** An element with attributes, handlers (on…) and children. Text is always set as text, never as markup. */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
const fill = (el, ...kids) => (el.replaceChildren(), el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false)), el);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const initials = (name) => name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");

function ago(iso, now = new Date()) {
  if (!iso) return "";
  const then = new Date(iso);
  const mins = Math.round((now.getTime() - then.getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(then.toDateString()).getTime()) / 86_400_000);
  if (days === 0) return `${Math.round(mins / 60)} hour${Math.round(mins / 60) === 1 ? "" : "s"} ago`;
  if (days === 1) return "yesterday";
  if (days < 7) return `on ${then.toLocaleDateString("en-GB", { weekday: "long" })}`;
  return then.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(then.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

function summary(people, companies, now = new Date()) {
  if (!people.length) return { lead: "Nobody here yet.", rest: "Add the people your business deals with: customers, leads and suppliers." };
  const week = now.getTime() - 7 * 86_400_000;
  const added = people.filter((p) => Date.parse(p.createdAt) > week).length;
  const lead = companies ? `${count(people.length, "person", "people")} at ${count(companies, "company", "companies")}.` : `${count(people.length, "person", "people")}.`;
  return { lead, rest: added ? `${added} ${added === 1 ? "was" : "were"} added this week.` : "Nobody was added this week." };
}

function importWords(r) {
  const left = [r.noName ? `${r.noName} had no name` : "", r.already ? `${r.already} ${r.already === 1 ? "was" : "were"} already here` : ""].filter(Boolean);
  const mail = r.badEmail ? ` ${r.badEmail} email address${r.badEmail === 1 ? " did" : "es did"} not look right and ${r.badEmail === 1 ? "was" : "were"} left blank.` : "";
  return `${r.added} added${left.length ? `; left out: ${left.join(", ")}` : ""}.${mail}`;
}

/** Runs a change, says what went wrong in a banner if it fails, then draws the page again. */
async function act(fn, done = "") {
  try {
    await fn();
    if (done) talqava.ui.toast(done);
  } catch (err) {
    banner(err.message);
  }
  await load();
}
function banner(text) {
  const b = h("div", { class: "banner", role: "alert" }, text);
  $list.prepend(b);
  setTimeout(() => b.remove(), 8000);
}

/** A dialog inside the app. Resolves with what the person chose, or null. */
function dialog(title, body, yes) {
  return new Promise((resolve) => {
    const d = h("dialog", { class: "dialog" });
    const done = (v) => (d.close(), d.remove(), resolve(v));
    fill(d, h("h2", {}, title), body, h("div", { class: "row end" }, h("button", { class: "plain", onclick: () => done(null) }, "Cancel"), h("button", { class: "primary", onclick: () => done(yes[1]()) }, yes[0])));
    d.addEventListener("cancel", (e) => (e.preventDefault(), done(null)));
    document.body.append(d);
    d.showModal();
  });
}

// ---------- the form for a person ----------
function fields(p = {}) {
  const box = (label, key, extra = {}) => h("label", {}, label, h("input", { value: p[key] ?? "", "data-key": key, ...extra }));
  const form = h(
    "div",
    { class: "form" },
    box("Name", "name", { maxlength: 120, placeholder: "e.g. Dana Reyes" }),
    box("Email", "email", { type: "email" }),
    box("Phone", "phone"),
    box("Company", "companyName", { placeholder: "A new name adds the company", list: "companies" }),
    box("What they do", "role", { placeholder: "e.g. Owner, Buyer" }),
    h("datalist", { id: "companies" }, data.companies.map((x) => h("option", { value: x.name }))),
  );
  const read = () => Object.fromEntries([...form.querySelectorAll("input")].map((i) => [i.dataset.key === "companyName" ? "company" : i.dataset.key, i.value]));
  return { form, read };
}

async function addPerson() {
  const f = fields();
  const got = await dialog("New contact", f.form, ["Add contact", () => f.read()]);
  if (!got) return;
  await act(async () => (c.open = (await talqava.contacts.addPerson(got)).id));
}

function bringIn() {
  const pick = h("input", { type: "file", accept: ".csv,text/csv" });
  pick.addEventListener("change", async () => {
    const file = pick.files?.[0];
    if (!file) return;
    const csv = await file.text();
    await act(async () => talqava.ui.toast(importWords(await talqava.contacts.importCsv(csv))));
  });
  pick.click();
}

const askTeam = (name, text) => talqava.team.ask({ name, text }).catch((err) => banner(err.message));

// ---------- the list ----------
const matches = (hay) => c.q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.toLowerCase().includes(w));
const personHay = (p) => `${p.name} ${p.email} ${p.phone} ${p.role} ${p.companyName}`;
const companyHay = (x) => `${x.name} ${x.website}`;

function personRow(p) {
  return h(
    "div",
    { class: `rowcard ${c.open === p.id ? "on" : ""}` },
    h("button", { class: "plain rowmain", onclick: () => ((c.open = p.id), drawPanel(), drawRows()) }, h("span", { class: "tile", "aria-hidden": "true" }, initials(p.name)), h("span", { class: "words" }, h("b", {}, p.name), h("span", { class: "note" }, [p.role, p.companyName, p.email].filter(Boolean).join(", ") || "No details yet"))),
    h("span", { class: "note small when" }, p.notes ? `Last note ${ago(p.lastTouch)}` : `Added ${ago(p.createdAt)}`),
  );
}

function companyRow(x) {
  const edit = async () => {
    const name = h("input", { value: x.name, maxlength: 120 });
    const site = h("input", { value: x.website, placeholder: "e.g. reyesbakery.example" });
    const got = await dialog(x.name, h("div", { class: "form" }, h("label", {}, "Name", name), h("label", {}, "Website", site)), ["Save", () => ({ name: name.value, website: site.value })]);
    if (got) await act(() => talqava.contacts.updateCompany(x.id, got));
  };
  const remove = async () => {
    const stay = x.people === 1 ? "person stays" : "people stay";
    if (await talqava.ui.confirm(`Remove ${x.name}?`, `Its ${x.people} ${stay} in Contacts, without a company.`, "Remove")) await act(() => talqava.contacts.removeCompany(x.id));
  };
  return h(
    "div",
    { class: "rowcard" },
    h("button", { class: "plain rowmain", title: "Show its people", onclick: () => ((c.tab = "people"), (c.q = x.name), draw()) }, h("span", { class: "tile", "aria-hidden": "true" }, "▦"), h("span", { class: "words" }, h("b", {}, x.name), h("span", { class: "note" }, `${count(x.people, "person", "people")}${x.website ? `, ${x.website}` : ""}`))),
    h("button", { class: "plain small", onclick: edit }, "Edit"),
    h("button", { class: "plain small danger", onclick: remove }, "Remove"),
  );
}

const $rows = h("div", {});
function drawRows() {
  const shown = c.tab === "companies" ? data.companies.filter((x) => matches(companyHay(x))) : data.people.filter((p) => matches(personHay(p)));
  fill($rows, shown.length ? h("div", { class: "card" }, shown.map(c.tab === "companies" ? companyRow : personRow)) : h("p", { class: "note calm" }, c.q ? `Nothing matches “${c.q}”.` : c.tab === "companies" ? "No companies yet. Name one when you add a person and it appears here." : ""));
}

function draw() {
  const stand = summary(data.people, data.companies.length);
  const more = h("details", { class: "menu" }, h("summary", { "aria-label": "More for Contacts", title: "More" }, "⋯"));
  const pick = (label, run) => h("button", { class: "plain", onclick: () => (more.removeAttribute("open"), run()) }, label);
  more.append(h("div", { class: "menulist" }, pick("Bring in a list from a file", bringIn), pick("Remove Contacts from Apps", () => talqava.ui.open("apps"))));
  const search = h("input", { type: "search", class: "search", placeholder: "Find a person or a company", value: c.q, "aria-label": "Find in Contacts" });
  search.addEventListener("input", () => ((c.q = search.value), drawRows(), drawChips()));
  const chips = h("div", { class: "row wrap chips", role: "group", "aria-label": "Show" });
  const drawChips = () => {
    const people = data.people.filter((p) => matches(personHay(p))).length;
    const companies = data.companies.filter((x) => matches(companyHay(x))).length;
    const chip = (key, label, n) => h("button", { class: `chip ${c.tab === key ? "on" : ""}`, "aria-pressed": String(c.tab === key), onclick: () => ((c.tab = key), drawRows(), drawChips()) }, `${label} ${n}`);
    fill(chips, chip("people", "People", people), chip("companies", "Companies", companies));
  };
  drawChips();
  let ask = null;
  if (data.people.length && info.hasTeam) {
    const said = h("input", { class: "ask", placeholder: "Ask about your contacts, or have your team do something with them", "aria-label": "Ask your team about your contacts" });
    const send = () => said.value.trim() && askTeam(said.value.trim().slice(0, 80), `${said.value.trim()}\n\n[This is about the owner's contacts in Talqava. Look people and companies up with the contacts tool before answering.]`).then(() => (said.value = ""));
    said.addEventListener("keydown", (e) => e.key === "Enter" && send());
    ask = h("div", { class: "row askrow" }, said, h("button", { onclick: send }, "Ask"));
  }
  fill(
    $list,
    h("div", { class: "row head" }, h("div", { class: "grow" }, h("h1", {}, "Contacts"), h("p", { class: "lead" }, h("b", {}, stand.lead), ` ${stand.rest}`)), more, h("button", { class: "primary", onclick: addPerson }, "New contact")),
    ask,
    !data.people.length
      ? h("div", { class: "card quiet first" }, h("b", {}, "Nobody here yet."), h("p", { class: "note" }, "Add the people your business deals with: customers, leads, suppliers. Your team can then look them up, and write a note after each contact once you say yes."), h("div", { class: "row" }, h("button", { class: "primary small", onclick: addPerson }, "New contact"), h("button", { class: "small", onclick: bringIn }, "Bring in a list from a file")))
      : [search, chips, $rows],
  );
  drawRows();
}

// ---------- one person, at the right ----------
async function drawPanel() {
  if (!c.open) return ($panel.hidden = true);
  let page;
  try {
    page = await talqava.contacts.person(c.open);
  } catch {
    c.open = null;
    return ($panel.hidden = true);
  }
  const p = page.person;
  const f = fields(p);
  f.form.querySelectorAll("input").forEach((i) => i.addEventListener("change", () => act(() => talqava.contacts.updatePerson(p.id, f.read()))));
  // A note being written is kept while the rest of the page redraws, and cleared once it is saved.
  const note = h("textarea", { rows: 3, placeholder: "What was said, what was agreed, what to do next…", "aria-label": "A note about them" });
  note.value = c.draft?.id === p.id ? c.draft.text : "";
  note.addEventListener("input", () => (c.draft = { id: p.id, text: note.value }));
  const save = () => note.value.trim() && act(async () => (await talqava.contacts.addNote(p.id, note.value), (c.draft = null)));
  const remove = async () => {
    if (await talqava.ui.confirm(`Remove ${p.name} from Contacts?`, "The notes about them are removed too.", "Remove")) (c.open = null), await act(() => talqava.contacts.removePerson(p.id));
  };
  const menu = h("details", { class: "menu" }, h("summary", { "aria-label": `More for ${p.name}`, title: "More" }, "⋯"), h("div", { class: "menulist" }, h("button", { class: "plain danger", onclick: remove }, "Remove from Contacts")));
  const details = h("details", { class: "more" }, h("summary", {}, "Details"), f.form);
  if (!page.notes.length) details.open = true;
  fill(
    $panel,
    h("div", { class: "row panelhead" }, h("span", { class: "tag" }, p.companyName || "Contact"), h("span", { class: "grow" }), menu, h("button", { class: "plain small", "aria-label": "Close", onclick: () => ((c.open = null), ($panel.hidden = true), drawRows()) }, "✕")),
    h("h2", { class: "name" }, p.name),
    info.hasTeam ? h("div", { class: "row wrap" }, h("button", { class: "small", onclick: () => askTeam(`Follow up with ${p.name}`, `This is about ${p.name}${p.companyName ? ` at ${p.companyName}` : ""}, who is in Contacts. Read the notes about them there first.\n\n`) }, "Ask the team")) : null,
    h("div", { class: "label" }, `Notes${page.notes.length ? ` (${page.notes.length})` : ""}`),
    note,
    h("div", { class: "row" }, h("button", { class: "small primary", onclick: save }, "Save note")),
    h("div", { class: "notes" }, page.notes.map((n) => h("div", { class: `notecard ${n.by === "owner" ? "mine" : ""}` }, h("div", { class: "note small" }, `${n.byName}, ${ago(n.at)}`), h("div", {}, n.text)))),
    details,
  );
  $panel.hidden = false;
}

async function load() {
  try {
    data = await talqava.contacts.list();
  } catch (err) {
    return fill($list, h("div", { class: "banner" }, err.message));
  }
  draw();
  await drawPanel();
}

talqava.ready.then((i) => ((info = i), load()));
