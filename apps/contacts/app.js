// Talqava Contacts 2: the people and companies a business deals with, as a database the owner can search.
//
// Lists on the left (everyone, starred, kinds, tags, saved lists, companies, twins, recently removed), the people a
// list and its filters find in the middle, and one person or company at the right. Everything it shows and changes
// goes through talqava.contacts, so Office keeps it to this app's permissions, and what it holds stays in Office
// when the app is removed. The requirements it meets (R1 to R15) are in docs/contacts.md in Talqava/Talqava.
"use strict";

const $nav = document.getElementById("nav");
const $list = document.getElementById("list");
const $panel = document.getElementById("panel");
const PAGE = 200;

/** What is being looked at. view: all, starred, kind, tag, list, companies, twins, removed, settings. */
const s = { view: "all", viewId: "", q: "", filter: {}, sort: "name", open: null, openCompany: null, selected: new Set(), all: false, shown: PAGE, tab: "notes", draft: null };
let info = { hasTeam: false };
let meta = { total: 0, companies: [], tags: [], fields: [], lists: [], kinds: [], links: [], removed: 0 };
let found = { total: 0, people: [] };

// ---------- small helpers ----------
/** An element with attributes, handlers (on…) and children. Text is always set as text, never as markup. */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = Boolean(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
const fill = (el, ...kids) => (el.replaceChildren(), el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false)), el);
const count = (n, one, many) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const initials = (name) => name.split(/\s+/).filter((w) => /\p{L}/u.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
const cap = (w) => (w ? w[0].toUpperCase() + w.slice(1) : "");
const tagOf = (id) => meta.tags.find((t) => t.id === id);
const fieldsFor = (applies) => meta.fields.filter((f) => f.applies === applies && !f.removedAt);
const kindName = (k) => meta.kinds.find((x) => x.id === k)?.name ?? "";
const today = () => new Date().toISOString().slice(0, 10);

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
function birthdayWords(b) {
  if (!b) return "";
  const [y, m, d] = b.startsWith("--") ? ["", b.slice(2, 4), b.slice(5, 7)] : b.split("-");
  const when = new Date(2000, Number(m) - 1, Number(d)).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  return y ? `${when} ${y}` : when;
}
const placeWords = (a) => [a.street.replace(/\n/g, ", "), a.city, [a.region, a.postcode].filter(Boolean).join(" "), a.country].filter(Boolean).join(", ");

/** Runs a change, says what went wrong in a banner if it fails, then draws everything again. */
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
  setTimeout(() => b.remove(), 9000);
}

/** A dialog inside the app. Resolves with what yes[1]() gives (it may throw to keep the dialog open), or null. */
function dialog(title, body, yes, wide = false) {
  return new Promise((resolve) => {
    const d = h("dialog", { class: `dialog ${wide ? "wide" : ""}` });
    const said = h("p", { class: "fault", role: "alert", hidden: true });
    const done = (v) => (d.close(), d.remove(), resolve(v));
    const go = async () => {
      try {
        done(await yes[1]());
      } catch (err) {
        said.textContent = err.message;
        said.hidden = false;
      }
    };
    fill(d, h("h2", {}, title), h("div", { class: "dialogbody" }, body), said, h("div", { class: "row end" }, h("button", { class: "plain", onclick: () => done(null) }, "Cancel"), yes[0] ? h("button", { class: "primary", onclick: go }, yes[0]) : null));
    d.addEventListener("cancel", (e) => (e.preventDefault(), done(null)));
    document.body.append(d);
    d.showModal();
  });
}
const select = (options, value, attrs = {}) => h("select", attrs, options.map(([v, label]) => h("option", { value: v, selected: v === value ? true : null }, label)));

// ---------- photos: made small here, so a phone's 4 MB picture keeps Contacts and its backup small ----------
async function photoFrom(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => no(new Error("That file is not a picture Contacts can read."));
      i.src = url;
    });
    const square = (size) => {
      const c = document.createElement("canvas");
      c.width = c.height = size;
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      c.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
      return c.toDataURL("image/jpeg", 0.85);
    };
    return { photo: square(256), thumb: square(64) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
const face = (p, size = "") => (p.thumb || p.photo ? h("img", { class: `tile ${size}`, src: size === "big" && p.photo ? p.photo : p.thumb, alt: "" }) : h("span", { class: `tile ${size}`, "aria-hidden": "true" }, initials(p.name)));
const tagChip = (id) => {
  const t = tagOf(id);
  return t ? h("span", { class: `tagchip c-${t.color}` }, t.name) : null;
};

// ---------- what the middle shows ----------
function currentFilter() {
  const f = { ...s.filter, q: s.q, sort: s.sort };
  if (s.view === "starred") f.starred = true;
  if (s.view === "kind") f.kind = s.viewId;
  if (s.view === "tag") f.tags = [...(f.tags ?? []).filter((t) => t !== s.viewId), s.viewId];
  if (s.view === "list") f.list = s.viewId;
  if (s.view === "company") f.company = s.viewId;
  return f;
}
const viewTitle = () =>
  s.view === "starred" ? "Starred" : s.view === "kind" ? (s.viewId === "other" ? "Other" : `${kindName(s.viewId)}s`) : s.view === "tag" ? (tagOf(s.viewId)?.name ?? "Tag") : s.view === "list" ? (meta.lists.find((l) => l.id === s.viewId)?.name ?? "List") : s.view === "companies" ? "Companies" : s.view === "twins" ? "Possible twins" : s.view === "removed" ? "Recently removed" : s.view === "settings" ? "Fields and tags" : "Everyone";

function go(view, viewId = "") {
  Object.assign(s, { view, viewId, filter: {}, selected: new Set(), all: false, shown: PAGE });
  load();
}

// ---------- the lists on the left ----------
function drawNav() {
  const item = (view, id, label, n, extra = "") => h("button", { class: `navitem ${s.view === view && s.viewId === id ? "on" : ""} ${extra}`, onclick: () => go(view, id) }, h("span", { class: "grow" }, label), n != null ? h("span", { class: "n" }, n.toLocaleString("en-US")) : null);
  const people = meta.total;
  fill(
    $nav,
    h("div", { class: "navgroup" }, item("all", "", "Everyone", people), item("starred", "", "Starred"), item("companies", "", "Companies", meta.companies.length)),
    h("div", { class: "navlabel" }, "Kinds"),
    h("div", { class: "navgroup" }, meta.kinds.map((k) => item("kind", k.id, k.id === "other" ? "Other" : `${k.name}s`))),
    meta.tags.length ? [h("div", { class: "navlabel" }, "Tags"), h("div", { class: "navgroup" }, meta.tags.map((t) => item("tag", t.id, h("span", {}, h("span", { class: `dot c-${t.color}` }), t.name), t.people)))] : null,
    meta.lists.length ? [h("div", { class: "navlabel" }, "Saved lists"), h("div", { class: "navgroup" }, meta.lists.map((l) => item("list", l.id, l.name, l.people)))] : null,
    h("div", { class: "navgroup bottom" }, item("twins", "", "Possible twins"), item("removed", "", "Recently removed", meta.removed || null), item("settings", "", "Fields and tags")),
  );
}

// ---------- the people a view finds ----------
function personRow(p) {
  const on = s.all || s.selected.has(p.id);
  const box = h("input", { type: "checkbox", class: "pick", checked: on, "aria-label": `Select ${p.name}` });
  box.addEventListener("change", () => {
    if (s.all) (s.all = false), (s.selected = new Set(found.people.map((x) => x.id)));
    box.checked ? s.selected.add(p.id) : s.selected.delete(p.id);
    drawMain();
  });
  return h(
    "div",
    { class: `rowcard ${s.open === p.id ? "on" : ""}` },
    box,
    h("button", { class: "plain rowmain", onclick: () => openPerson(p.id) }, face(p), h("span", { class: "words" }, h("b", {}, p.name, p.starred ? h("span", { class: "star", "aria-label": "Starred" }, " ★") : null), h("span", { class: "note" }, [p.role, p.companyName].filter(Boolean).join(" at ") || kindName(p.kind) || "No details yet"))),
    h("span", { class: "cell mail note" }, p.email || p.phone),
    h("span", { class: "cell tags" }, p.tags.slice(0, 2).map(tagChip)),
    h("span", { class: "note small when" }, p.notes ? `Note ${ago(p.lastTouch)}` : `Added ${ago(p.createdAt)}`),
  );
}

function filterBar() {
  const f = s.filter;
  const set = (k, v) => ((v === "" || v == null ? delete f[k] : (f[k] = v)), (s.shown = PAGE), (s.selected = new Set()), (s.all = false), loadPeople());
  const kind = select([["", "Any kind"], ...meta.kinds.map((k) => [k.id, k.name])], f.kind ?? "", { "aria-label": "Kind", onchange: (e) => set("kind", e.target.value) });
  const tag = select([["", "Any tag"], ...meta.tags.map((t) => [t.id, t.name])], f.tags?.[0] ?? "", { "aria-label": "Tag", onchange: (e) => set("tags", e.target.value ? [e.target.value] : "") });
  const has = select([["", "Any details"], ["email", "Has an email"], ["noemail", "No email"], ["phone", "Has a phone"], ["nophone", "No phone"], ["address", "Has an address"], ["photo", "Has a photo"]], f.has?.[0] ?? "", { "aria-label": "Details", onchange: (e) => set("has", e.target.value ? [e.target.value] : "") });
  const touch = select([["", "Any time"], ["t30", "Written about in 30 days"], ["q30", "Nothing for 30 days"], ["q60", "Nothing for 60 days"], ["q90", "Nothing for 90 days"], ["a7", "Added in 7 days"], ["a30", "Added in 30 days"]], f.touchedWithin ? `t${f.touchedWithin}` : f.quietFor ? `q${f.quietFor}` : f.addedWithin ? `a${f.addedWithin}` : "", {
    "aria-label": "When",
    onchange: (e) => {
      delete f.touchedWithin, delete f.quietFor, delete f.addedWithin;
      const v = e.target.value;
      set({ t: "touchedWithin", q: "quietFor", a: "addedWithin" }[v[0]] ?? "x", v ? Number(v.slice(1)) : "");
    },
  });
  const place = h("input", { class: "place", placeholder: "City or country", value: f.place ?? "", "aria-label": "City, region or country" });
  place.addEventListener("change", () => set("place", place.value.trim()));
  const fieldPick = fieldsFor("person").length
    ? select([["", "Any field"], ...fieldsFor("person").map((x) => [x.id, `${x.label} is filled in`])], f.field?.id ?? "", { "aria-label": "Your fields", onchange: (e) => set("field", e.target.value ? { id: e.target.value, value: "" } : "") })
    : null;
  const sort = select([["name", "By name"], ["company", "By company"], ["newest", "Newest first"], ["quiet", "Longest without a note"]], s.sort, { "aria-label": "Sort", onchange: (e) => ((s.sort = e.target.value), loadPeople()) });
  const any = Object.keys(f).length || s.q;
  return h(
    "div",
    { class: "filters" },
    s.view === "kind" ? null : kind,
    s.view === "tag" ? null : tag,
    has,
    touch,
    place,
    fieldPick,
    sort,
    any ? h("button", { class: "plain small", onclick: () => ((s.filter = {}), (s.q = ""), load()) }, "Clear") : null,
    any && s.view !== "list" ? h("button", { class: "small", onclick: saveList }, "Save as a list") : null,
  );
}

async function saveList() {
  const name = h("input", { maxlength: 60, placeholder: "e.g. Leads in Ohio" });
  const got = await dialog("Save as a list", h("div", { class: "form" }, h("p", { class: "note" }, "A saved list keeps this search and these filters, and stays up to date by itself."), h("label", {}, "Name", name)), ["Save list", () => talqava.contacts.saveList(name.value, currentFilter())]);
  if (got) (s.view = "list"), (s.viewId = got.id), (s.filter = {}), (s.q = ""), await load();
}

function bulkBar() {
  const n = s.all ? found.total : s.selected.size;
  if (!n) return null;
  const sel = () => (s.all ? { filter: currentFilter() } : { ids: [...s.selected] });
  const run = async (change, words) => {
    await act(() => talqava.contacts.bulk(sel(), change), words);
    s.selected = new Set();
    s.all = false;
  };
  const tagIt = async (off) => {
    const pick = off ? select(meta.tags.map((t) => [t.id, t.name]), "") : h("input", { list: "alltags", placeholder: "A tag, new or known" });
    const got = await dialog(off ? "Take a tag off" : "Add a tag", h("div", { class: "form" }, h("label", {}, `For ${count(n, "person", "people")}`, pick), h("datalist", { id: "alltags" }, meta.tags.map((t) => h("option", { value: t.name })))), [off ? "Take it off" : "Add tag", () => pick.value.trim()]);
    if (got) await run(off ? { untag: got } : { tag: got }, `${off ? "Took the tag off" : "Tagged"} ${count(n, "person", "people")}.`);
  };
  const kindIt = async () => {
    const pick = select([["", "No kind"], ...meta.kinds.map((k) => [k.id, k.name])], "");
    const got = await dialog("Set the kind", h("div", { class: "form" }, h("label", {}, `For ${count(n, "person", "people")}`, pick)), ["Set kind", () => ({ kind: pick.value })]);
    if (got) await run(got, `Changed ${count(n, "person", "people")}.`);
  };
  const remove = async () => {
    if (await talqava.ui.confirm(`Remove ${count(n, "person", "people")}?`, "They wait in Recently removed for 30 days, with their notes, and can be put back.", "Remove")) await run({ remove: true }, `Removed ${count(n, "person", "people")}.`);
  };
  return h(
    "div",
    { class: "bulk" },
    h("b", {}, `${count(n, "person", "people")} selected`),
    !s.all && found.total > s.selected.size && s.selected.size === Math.min(found.people.length, s.shown) ? h("button", { class: "plain small", onclick: () => ((s.all = true), drawMain()) }, `Select all ${found.total.toLocaleString("en-US")}`) : null,
    h("span", { class: "grow" }),
    h("button", { class: "small", onclick: () => tagIt(false) }, "Add tag"),
    meta.tags.length ? h("button", { class: "small", onclick: () => tagIt(true) }, "Take tag off") : null,
    h("button", { class: "small", onclick: kindIt }, "Kind"),
    h("button", { class: "small", onclick: () => run({ starred: true }, "Starred.") }, "Star"),
    h("button", { class: "small", onclick: () => exportDialog(sel(), n) }, "Export"),
    h("button", { class: "small danger", onclick: remove }, "Remove"),
    h("button", { class: "plain small", "aria-label": "Clear the selection", onclick: () => ((s.selected = new Set()), (s.all = false), drawMain()) }, "✕"),
  );
}

let searchTimer = 0;
function drawMain() {
  const more = h("details", { class: "menu" }, h("summary", { "aria-label": "More for Contacts", title: "More" }, "⋯"));
  const pick = (label, run) => h("button", { class: "plain", onclick: () => (more.removeAttribute("open"), run()) }, label);
  more.append(h("div", { class: "menulist" }, pick("Bring in contacts from a file", importDialog), pick("Export everyone", () => exportDialog({ filter: {} }, meta.total)), pick("New company", addCompany), pick("Remove Contacts from Apps", () => talqava.ui.open("apps"))));
  const head = h("div", { class: "row head" }, h("div", { class: "grow" }, h("h1", {}, viewTitle()), h("p", { class: "lead" }, lead())), more, h("button", { class: "primary", onclick: () => editPerson() }, "New contact"));
  if (s.view === "companies") return fill($list, head, companiesView());
  if (s.view === "twins") return fill($list, head, twinsView());
  if (s.view === "removed") return fill($list, head, removedView());
  if (s.view === "settings") return fill($list, head, settingsView());
  if (!meta.total) return fill($list, head, firstRun());
  const search = h("input", { type: "search", class: "search", id: "search", placeholder: "Search names, emails, phones, companies, places, tags and notes", value: s.q, "aria-label": "Search Contacts" });
  search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => ((s.q = search.value), (s.shown = PAGE), (s.selected = new Set()), (s.all = false), loadPeople()), 120);
  });
  let ask = null;
  if (info.hasTeam) {
    const said = h("input", { class: "ask", placeholder: "Ask about your contacts, or have your team do something with them", "aria-label": "Ask your team about your contacts" });
    const send = () => said.value.trim() && askTeam(said.value.trim().slice(0, 80), `${said.value.trim()}\n\n[This is about the owner's contacts in Talqava. Look people and companies up with the contacts tool before answering.]`).then(() => (said.value = ""));
    said.addEventListener("keydown", (e) => e.key === "Enter" && send());
    ask = h("div", { class: "row askrow" }, said, h("button", { onclick: send }, "Ask"));
  }
  const allBox = h("input", { type: "checkbox", class: "pick", "aria-label": "Select everyone shown", checked: s.all || (found.people.length > 0 && found.people.every((p) => s.selected.has(p.id))) });
  allBox.addEventListener("change", () => ((s.all = false), (s.selected = allBox.checked ? new Set(found.people.map((p) => p.id)) : new Set()), drawMain()));
  const rows = found.people.length
    ? h("div", { class: "card table" }, h("div", { class: "rowcard th" }, allBox, h("span", { class: "grow note small" }, `${count(found.total, "person", "people")}${found.total > found.people.length ? `, ${found.people.length.toLocaleString("en-US")} shown` : ""}`)), found.people.map(personRow))
    : h("p", { class: "note calm" }, s.q ? `Nobody matches “${s.q}”.` : "Nobody here yet.");
  fill(
    $list,
    head,
    ask,
    search,
    filterBar(),
    bulkBar(),
    rows,
    found.total > found.people.length ? h("div", { class: "row center" }, h("button", { onclick: () => ((s.shown += PAGE), loadPeople()) }, `Show ${Math.min(PAGE, found.total - found.people.length)} more`)) : null,
  );
  if (document.activeElement?.id !== "search" && s.focusSearch) search.focus(), (s.focusSearch = false);
}

function lead() {
  if (s.view === "companies") return `${count(meta.companies.length, "company", "companies")}.`;
  if (s.view === "twins") return "People who may be in Contacts twice. Merge them, or say they are different people.";
  if (s.view === "removed") return "What was removed waits here for 30 days, then it is gone.";
  if (s.view === "settings") return "Your own fields for people and companies, your tags and your saved lists.";
  if (!meta.total) return "Nobody here yet.";
  if (s.view === "all" && !s.q && !Object.keys(s.filter).length) return `${count(meta.total, "person", "people")} at ${count(meta.companies.length, "company", "companies")}.`;
  if (s.view === "all") return `${count(found.total, "person", "people")} found, of ${meta.total.toLocaleString("en-US")}.`;
  return `${count(found.total, "person", "people")}.`;
}

function firstRun() {
  return h(
    "div",
    { class: "card quiet first" },
    h("b", {}, "Start your contact book."),
    h("p", { class: "note" }, "Add the people your business deals with: customers, leads, suppliers and partners. Or bring them in from Google Contacts, Outlook, your phone (a vCard file) or a spreadsheet."),
    h("div", { class: "row" }, h("button", { class: "primary small", onclick: () => editPerson() }, "New contact"), h("button", { class: "small", onclick: importDialog }, "Bring in from a file")),
  );
}

const askTeam = (name, text) => talqava.team.ask({ name, text }).catch((err) => banner(err.message));

// ---------- adding and changing a person ----------
const LABELS = { emails: ["work", "home", "other"], phones: ["mobile", "work", "home", "other"], addresses: ["work", "home", "other"], links: ["website", "linkedin", "x", "instagram", "facebook", "other"] };
const LINK_WORDS = { website: "Website", linkedin: "LinkedIn", x: "X", instagram: "Instagram", facebook: "Facebook", other: "Other" };

/** A list of emails, phones, addresses or links, each with its label, that rows can be added to and taken from. */
function repeat(kind, items) {
  const box = h("div", { class: "repeat" });
  const labels = LABELS[kind];
  const rowFor = (it = {}) => {
    const label = select(
      [...labels, ...(it.label && !labels.includes(it.label) ? [it.label] : [])].map((l) => [l, LINK_WORDS[l] && kind === "links" ? LINK_WORDS[l] : cap(l)]),
      it.label ?? labels[0],
      { class: "lab", "aria-label": "What it is" },
    );
    const parts =
      kind === "addresses"
        ? h(
            "div",
            { class: "addr" },
            h("textarea", { rows: 2, "data-k": "street", placeholder: "Street", value: it.street ?? "" }),
            h("div", { class: "row" }, h("input", { "data-k": "city", placeholder: "City", value: it.city ?? "" }), h("input", { "data-k": "region", placeholder: "State or region", value: it.region ?? "" })),
            h("div", { class: "row" }, h("input", { "data-k": "postcode", placeholder: "Postcode or ZIP", value: it.postcode ?? "" }), h("input", { "data-k": "country", placeholder: "Country", value: it.country ?? "" })),
          )
        : h("input", { "data-k": "value", value: it.value ?? "", type: kind === "emails" ? "email" : kind === "phones" ? "tel" : "url", placeholder: kind === "emails" ? "name@example.com" : kind === "phones" ? "+1 555 010 0100" : "https://" });
    const row = h("div", { class: "reprow" }, label, parts, h("button", { class: "plain small", "aria-label": "Take this off", onclick: () => row.remove() }, "✕"));
    return row;
  };
  const rows = h("div", {}, (items.length ? items : kind === "emails" || kind === "phones" ? [{}] : []).map(rowFor));
  const word = { emails: "email", phones: "phone", addresses: "address", links: "link" }[kind];
  box.append(rows, h("button", { class: "plain small add", onclick: () => rows.append(rowFor()) }, `+ Add ${items.length || kind === "emails" || kind === "phones" ? "another " : "an "}${word}`.replace("an phone", "a phone").replace("an link", "a link")));
  box.read = () =>
    [...rows.children].map((r) => {
      const label = r.querySelector(".lab").value;
      const out = { label };
      r.querySelectorAll("[data-k]").forEach((i) => (out[i.dataset.k] = i.value.trim()));
      return out;
    }).filter((x) => Object.entries(x).some(([k, v]) => k !== "label" && v));
  return box;
}

/** The input for one of the owner's own fields, with read() to get its value back. */
function fieldInput(f, value) {
  let el;
  if (f.type === "longtext") el = h("textarea", { rows: 3, value: value ?? "" });
  else if (f.type === "yesno") el = h("input", { type: "checkbox", checked: Boolean(value) });
  else if (f.type === "choice") el = select([["", "—"], ...f.options.map((o) => [o, o])], value ?? "");
  else if (f.type === "choices") {
    el = h("div", { class: "row wrap" }, f.options.map((o) => h("label", { class: "check" }, h("input", { type: "checkbox", value: o, checked: (value ?? []).includes(o) }), o)));
    el.read = () => [...el.querySelectorAll("input:checked")].map((i) => i.value);
    return el;
  } else el = h("input", { type: f.type === "number" || f.type === "money" ? "number" : f.type === "date" ? "date" : f.type === "link" ? "url" : "text", step: f.type === "money" ? "0.01" : null, value: value ?? "" });
  el.read = () => (f.type === "yesno" ? el.checked : el.value.trim());
  return el;
}

/** Tags as chips, with a box that adds a known tag or makes a new one. */
function tagPicker(ids) {
  const chosen = [...ids];
  const box = h("div", { class: "tagpick" });
  const input = h("input", { list: "tagnames", placeholder: "Add a tag", "aria-label": "Add a tag" });
  const drawTags = () =>
    fill(
      box,
      chosen.map((t) => h("span", { class: `tagchip c-${tagOf(t)?.color ?? "grey"}` }, tagOf(t)?.name ?? t, h("button", { class: "plain x", "aria-label": `Take ${tagOf(t)?.name ?? t} off`, onclick: () => (chosen.splice(chosen.indexOf(t), 1), drawTags()) }, "✕"))),
      input,
      h("datalist", { id: "tagnames" }, meta.tags.map((t) => h("option", { value: t.name }))),
    );
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== ",") return;
    e.preventDefault();
    const v = input.value.trim();
    if (!v) return;
    const known = meta.tags.find((t) => t.name.toLowerCase() === v.toLowerCase());
    const id = known?.id ?? v;
    if (!chosen.includes(id)) chosen.push(id);
    input.value = "";
    drawTags();
    input.focus();
  });
  drawTags();
  box.read = () => [...chosen, ...(input.value.trim() ? [input.value.trim()] : [])];
  return box;
}

async function editPerson(p = null) {
  const v = p ?? { name: "", emails: [], phones: [], addresses: [], links: [], tags: [], custom: {}, kind: "", birthday: "" };
  const box = (label, key, extra = {}) => h("label", {}, label, h("input", { value: v[key] ?? "", "data-key": key, ...extra }));
  let pic = { photo: v.photo ?? "", thumb: v.thumb ?? "" };
  const picShow = h("div", { class: "picshow" });
  const drawPic = () => fill(picShow, face({ name: v.name || "?", ...pic }, "big"));
  drawPic();
  const picFile = h("input", { type: "file", accept: "image/*", hidden: true });
  picFile.addEventListener("change", async () => {
    try {
      if (picFile.files?.[0]) (pic = await photoFrom(picFile.files[0])), drawPic();
    } catch (err) {
      banner(err.message);
    }
  });
  const bday = h("input", { type: v.birthday?.startsWith("--") ? "text" : "date", value: v.birthday ?? "", placeholder: "--04-23 when the year is not known" });
  const kind = select([["", "None"], ...meta.kinds.map((k) => [k.id, k.name])], v.kind ?? "");
  const repeats = Object.fromEntries(["emails", "phones", "addresses", "links"].map((k) => [k, repeat(k, v[k] ?? [])]));
  const tags = tagPicker(v.tags ?? []);
  const own = fieldsFor("person").map((f) => [f, fieldInput(f, v.custom?.[f.id])]);
  const about = h("textarea", { rows: 3, value: v.about ?? "", placeholder: "Who they are, how you met" });
  const form = h(
    "div",
    { class: "form editform" },
    h("div", { class: "row top" }, h("div", { class: "pic" }, picShow, h("button", { class: "plain small", onclick: () => picFile.click() }, pic.photo ? "Change photo" : "Add photo"), pic.photo ? h("button", { class: "plain small", onclick: () => ((pic = { photo: "", thumb: "" }), drawPic()) }, "Take off") : null, picFile), h("div", { class: "grow form" }, box("Name", "name", { maxlength: 120, placeholder: "e.g. Dana Reyes", required: true }), h("div", { class: "row" }, box("Nickname", "nickname", { maxlength: 60 }), h("label", {}, "Kind", kind)))),
    h("div", { class: "row" }, box("Company", "companyName", { placeholder: "A new name adds the company", list: "companies" }), box("Job title", "role", { placeholder: "e.g. Owner, Buyer" })),
    h("div", { class: "row" }, box("Department", "department"), h("label", {}, "Birthday", bday)),
    h("datalist", { id: "companies" }, meta.companies.map((x) => h("option", { value: x.name }))),
    h("div", { class: "label" }, "Emails"),
    repeats.emails,
    h("div", { class: "label" }, "Phones"),
    repeats.phones,
    h("div", { class: "label" }, "Addresses"),
    repeats.addresses,
    h("div", { class: "label" }, "Web and social"),
    repeats.links,
    h("div", { class: "label" }, "Tags"),
    tags,
    own.length ? [h("div", { class: "label" }, "Your fields"), own.map(([f, el]) => (f.type === "yesno" ? h("label", { class: "check" }, el, f.label) : h("label", {}, f.label, el)))] : null,
    h("label", {}, "About", about),
  );
  const read = () => {
    const get = (k) => form.querySelector(`[data-key="${k}"]`).value;
    return {
      name: get("name"), nickname: get("nickname"), company: get("companyName"), role: get("role"), department: get("department"), kind: kind.value, birthday: bday.value.trim(),
      emails: repeats.emails.read(), phones: repeats.phones.read(), addresses: repeats.addresses.read(), links: repeats.links.read(), tags: tags.read(),
      custom: Object.fromEntries(own.map(([f, el]) => [f.id, el.read()])), about: about.value, ...(pic.photo !== (v.photo ?? "") ? pic : {}),
    };
  };
  const editing = Boolean(p?.id);
  const got = await dialog(editing ? `Change ${p.name}` : "New contact", form, [editing ? "Save" : "Add contact", () => (editing ? talqava.contacts.updatePerson(p.id, read()) : talqava.contacts.addPerson(read()))], true);
  if (!got) return;
  s.open = got.id;
  s.openCompany = null;
  talqava.ui.toast(editing ? "Saved." : `${got.name} is in Contacts.`);
  await load();
}

// ---------- one person, at the right ----------
function openPerson(id) {
  s.open = id;
  s.openCompany = null;
  drawMain();
  drawPanel();
}

async function drawPanel() {
  if (s.openCompany) return drawCompanyPanel();
  if (!s.open) return ($panel.hidden = true);
  let page;
  try {
    page = await talqava.contacts.person(s.open);
  } catch {
    s.open = null;
    return ($panel.hidden = true);
  }
  const p = page.person;
  const star = () => act(() => talqava.contacts.updatePerson(p.id, { starred: !p.starred }));
  const remove = async () => {
    if (await talqava.ui.confirm(`Remove ${p.name}?`, "They wait in Recently removed for 30 days, with their notes, and can be put back.", "Remove")) (s.open = null), await act(() => talqava.contacts.removePerson(p.id), `${p.name} is in Recently removed.`);
  };
  const menu = h(
    "details",
    { class: "menu" },
    h("summary", { "aria-label": `More for ${p.name}`, title: "More" }, "⋯"),
    h("div", { class: "menulist" }, h("button", { class: "plain", onclick: () => mergeWith(p) }, "Merge with someone…"), h("button", { class: "plain", onclick: () => exportDialog({ ids: [p.id] }, 1, "vcard") }, "Save as a vCard"), h("button", { class: "plain danger", onclick: remove }, "Remove")),
  );
  const line = (label, ...value) => h("div", { class: "fact" }, h("span", { class: "k" }, label), h("span", { class: "v" }, ...value));
  const fields = fieldsFor("person").filter((f) => p.custom[f.id] != null && p.custom[f.id] !== "" && !(Array.isArray(p.custom[f.id]) && !p.custom[f.id].length));
  const facts = [
    p.companyName ? line("Works at", h("button", { class: "link", onclick: () => openCompany(p.company) }, p.companyName), p.role ? ` as ${p.role}` : "", p.department ? `, ${p.department}` : "") : p.role ? line("Job", p.role) : null,
    ...p.emails.map((e, i) => line(`${cap(e.label)} email`, h("span", { class: "sel" }, e.value), i === 0 && p.emails.length > 1 ? h("span", { class: "note small" }, " main") : "")),
    ...p.phones.map((e) => line(e.label === "mobile" ? "Mobile" : `${cap(e.label)} phone`, h("span", { class: "sel" }, e.value))),
    ...p.addresses.map((a) => line(`${cap(a.label)} address`, placeWords(a))),
    ...p.links.map((e) => line(LINK_WORDS[e.label] ?? cap(e.label), h("span", { class: "sel" }, e.value))),
    p.birthday ? line("Birthday", birthdayWords(p.birthday)) : null,
    p.nickname ? line("Nickname", p.nickname) : null,
    ...fields.map((f) => line(f.label, Array.isArray(p.custom[f.id]) ? p.custom[f.id].join(", ") : typeof p.custom[f.id] === "boolean" ? (p.custom[f.id] ? "Yes" : "No") : f.type === "money" ? Number(p.custom[f.id]).toLocaleString("en-US", { minimumFractionDigits: 2 }) : String(p.custom[f.id]))),
  ].filter(Boolean);
  const rel = h(
    "div",
    { class: "relations" },
    page.relations.map((r) => h("div", { class: "fact" }, h("span", { class: "k" }, r.words), h("span", { class: "v" }, h("button", { class: "link", onclick: () => openPerson(r.person) }, r.name), h("button", { class: "plain small x", "aria-label": `Unlink ${r.name}`, onclick: () => act(() => talqava.contacts.unrelate(r.id)) }, "✕")))),
    h("button", { class: "plain small add", onclick: () => relate(p) }, "+ Link to someone"),
  );
  const tabs = h("div", { class: "tabs", role: "tablist" }, [["notes", `Notes${page.notes.length ? ` (${page.notes.length})` : ""}`], ["history", "History"]].map(([k, label]) => h("button", { role: "tab", class: `tab ${s.tab === k ? "on" : ""}`, "aria-selected": String(s.tab === k), onclick: () => ((s.tab = k), drawPanel()) }, label)));
  fill(
    $panel,
    h("div", { class: "row panelhead" }, h("span", { class: "tag" }, kindName(p.kind) || "Contact"), h("span", { class: "grow" }), h("button", { class: `plain star ${p.starred ? "on" : ""}`, "aria-pressed": String(p.starred), title: p.starred ? "Starred" : "Star", onclick: star }, p.starred ? "★" : "☆"), menu, h("button", { class: "plain small", "aria-label": "Close", onclick: () => ((s.open = null), ($panel.hidden = true), drawMain()) }, "✕")),
    h("div", { class: "row who" }, face(p, "big"), h("div", { class: "grow" }, h("h2", { class: "name" }, p.name), p.role || p.companyName ? h("p", { class: "note" }, [p.role, p.companyName].filter(Boolean).join(" at ")) : null)),
    h("div", { class: "row wrap" }, h("button", { class: "small", onclick: () => editPerson(p) }, "Change"), info.hasTeam ? h("button", { class: "small", onclick: () => askTeam(`Follow up with ${p.name}`, `This is about ${p.name}${p.companyName ? ` at ${p.companyName}` : ""}, who is in Contacts. Read the notes about them there first.\n\n`) }, "Ask the team") : null),
    p.tags.length ? h("div", { class: "row wrap tagrow" }, p.tags.map(tagChip)) : null,
    facts.length ? h("div", { class: "facts" }, facts) : h("p", { class: "note" }, "No emails or phones yet. Press Change to add them."),
    p.about ? h("p", { class: "about" }, p.about) : null,
    h("div", { class: "label" }, "Knows"),
    rel,
    tabs,
    s.tab === "notes" ? notesTab(p, page.notes) : historyTab(page.history),
  );
  $panel.hidden = false;
}

function notesTab(p, notes) {
  // A note being written is kept while the rest of the page redraws, and cleared once it is saved.
  const note = h("textarea", { rows: 3, placeholder: "What was said, what was agreed, what to do next…", "aria-label": "A note about them" });
  note.value = s.draft?.id === p.id ? s.draft.text : "";
  note.addEventListener("input", () => (s.draft = { id: p.id, text: note.value }));
  const save = () => note.value.trim() && act(async () => (await talqava.contacts.addNote(p.id, note.value), (s.draft = null)));
  const card = (n) => {
    const change = async () => {
      const t = h("textarea", { rows: 5, value: n.text });
      const got = await dialog("Change the note", t, ["Save", () => talqava.contacts.updateNote(n.id, { text: t.value })]);
      if (got) await load();
    };
    const remove = async () => {
      if (await talqava.ui.confirm("Remove this note?", "It cannot be put back.", "Remove")) await act(() => talqava.contacts.removeNote(n.id));
    };
    return h(
      "div",
      { class: `notecard ${n.by === "owner" ? "mine" : ""} ${n.pinned ? "pinned" : ""}` },
      h("div", { class: "row" }, h("span", { class: "note small grow" }, `${n.pinned ? "Pinned · " : ""}${n.byName}, ${ago(n.at)}${n.editedAt ? " (changed)" : ""}`), h("button", { class: "plain small", onclick: () => act(() => talqava.contacts.updateNote(n.id, { pinned: !n.pinned })) }, n.pinned ? "Unpin" : "Pin"), h("button", { class: "plain small", onclick: change }, "Change"), h("button", { class: "plain small danger", onclick: remove }, "Remove")),
      h("div", {}, n.text),
    );
  };
  return h("div", {}, note, h("div", { class: "row" }, h("button", { class: "small primary", onclick: save }, "Save note")), h("div", { class: "notes" }, notes.map(card)));
}

function historyTab(history) {
  if (!history.length) return h("p", { class: "note" }, "Nothing has changed yet.");
  return h(
    "div",
    { class: "history" },
    history.map((e) => h("div", { class: "hist" }, h("div", { class: "note small" }, `${e.byName}, ${ago(e.at)}`), h("b", {}, e.action), e.changes.length ? h("ul", {}, e.changes.map((c) => h("li", {}, h("span", { class: "k" }, c.field), ": ", c.from ? h("s", {}, c.from) : null, c.from && c.to ? " → " : "", c.to || (c.from ? "" : "")))) : null)),
  );
}

/** Picks someone else in Contacts, by searching. Resolves with their id, or null. */
async function pickPerson(title, not, extra = null, yes = "Choose") {
  let chosen = null;
  const q = h("input", { type: "search", placeholder: "Find a person", "aria-label": "Find a person" });
  const out = h("div", { class: "picklist" });
  const find = async () => {
    const r = await talqava.contacts.find({ q: q.value }, 0, 8);
    fill(out, r.people.filter((x) => x.id !== not).map((x) => h("button", { class: `plain pickrow ${chosen === x.id ? "on" : ""}`, onclick: () => ((chosen = x.id), find()) }, face(x), h("span", { class: "words" }, h("b", {}, x.name), h("span", { class: "note" }, [x.role, x.companyName, x.email].filter(Boolean).join(", "))))));
  };
  q.addEventListener("input", find);
  find();
  return dialog(title, h("div", { class: "form" }, q, out, extra), [
    yes,
    () => {
      if (!chosen) throw new Error("Choose someone first.");
      return chosen;
    },
  ]);
}

async function relate(p) {
  const how = select(meta.links.map((l) => [l.id, `${p.name.split(" ")[0]} ${l.one.toLowerCase()} them`]), "reports");
  const other = await pickPerson(`Link ${p.name} to someone`, p.id, h("label", {}, "How", how), "Link");
  if (other) await act(() => talqava.contacts.relate(p.id, other, how.value));
}

async function mergeWith(p) {
  const other = await pickPerson(`Merge ${p.name} with…`, p.id, h("p", { class: "note" }, "Choose who they are the same person as."), "Next");
  if (other) await mergeDialog(p.id, other);
}

/** Two people side by side: the owner picks which one stays, and which value to keep where they differ. */
async function mergeDialog(aId, bId) {
  const [a, b] = await Promise.all([talqava.contacts.person(aId), talqava.contacts.person(bId)]);
  const A = a.person;
  const B = b.person;
  const single = [["name", "Name"], ["nickname", "Nickname"], ["role", "Job title"], ["department", "Department"], ["companyName", "Company", "company"], ["kind", "Kind"], ["birthday", "Birthday"]];
  let keep = "a";
  const picks = {};
  const body = h("div", { class: "merge" });
  const draw = () => {
    const [K, G] = keep === "a" ? [A, B] : [B, A];
    const rows = single
      .filter(([k]) => K[k] && G[k] && K[k] !== G[k])
      .map(([k, label, key]) => {
        const name = `m-${k}`;
        const opt = (who, v) => h("label", { class: "check" }, h("input", { type: "radio", name, checked: (picks[key ?? k] === "gone") === (who === "gone"), onchange: () => (picks[key ?? k] = who) }), k === "kind" ? kindName(v) : v);
        return h("div", { class: "mrow" }, h("span", { class: "k" }, label), opt("keep", K[k]), opt("gone", G[k]));
      });
    fill(
      body,
      h("p", { class: "note" }, "Which one stays? The other's emails, phones, addresses, tags, notes, links and Sales deals all move to it, and the other waits in Recently removed for 30 days."),
      h("div", { class: "row" }, [["a", A], ["b", B]].map(([k, x]) => h("label", { class: `keepcard ${keep === k ? "on" : ""}` }, h("input", { type: "radio", name: "keep", checked: keep === k, onchange: () => ((keep = k), draw()) }), face(x), h("span", { class: "words" }, h("b", {}, x.name), h("span", { class: "note" }, `${count(k === "a" ? a.notes.length : b.notes.length, "note", "notes")}, added ${ago(x.createdAt)}`))))),
      rows.length ? [h("div", { class: "label" }, "Where they differ, keep"), rows] : h("p", { class: "note" }, "Nothing they hold differs; everything is kept."),
    );
  };
  draw();
  const got = await dialog("Merge two people", body, ["Merge", () => (keep === "a" ? talqava.contacts.merge(A.id, B.id, picks) : talqava.contacts.merge(B.id, A.id, picks))], true);
  if (got) (s.open = got.id), talqava.ui.toast("Merged."), await load();
}

// ---------- companies ----------
function companiesView() {
  const q = s.q.toLowerCase();
  const list = meta.companies.filter((c) => !q || `${c.name} ${c.industry} ${c.website}`.toLowerCase().includes(q));
  const search = h("input", { type: "search", class: "search", placeholder: "Find a company", value: s.q, "aria-label": "Find a company" });
  search.addEventListener("input", () => ((s.q = search.value), drawMain(), document.querySelector(".search")?.focus()));
  return [
    h("div", { class: "row" }, search, h("button", { onclick: addCompany }, "New company")),
    list.length
      ? h("div", { class: "card" }, list.map((c) => h("div", { class: `rowcard ${s.openCompany === c.id ? "on" : ""}` }, h("button", { class: "plain rowmain", onclick: () => openCompany(c.id) }, h("span", { class: "tile sq", "aria-hidden": "true" }, initials(c.name)), h("span", { class: "words" }, h("b", {}, c.name), h("span", { class: "note" }, [count(c.people, "person", "people"), c.industry, c.website].filter(Boolean).join(", ")))), h("span", { class: "cell tags" }, c.tags.slice(0, 2).map(tagChip)))))
      : h("p", { class: "note calm" }, meta.companies.length ? `No company matches “${s.q}”.` : "No companies yet. Name one when you add a person and it appears here."),
  ];
}

function openCompany(id) {
  s.openCompany = id;
  s.open = null;
  drawMain();
  drawPanel();
}

async function editCompany(c = null) {
  const v = c ?? { name: "", address: null, tags: [], custom: {} };
  const box = (label, key, extra = {}) => h("label", {}, label, h("input", { value: v[key] ?? "", "data-key": key, ...extra }));
  const adr = repeat("addresses", v.address ? [v.address] : [{ label: "work" }]);
  const tags = tagPicker(v.tags ?? []);
  const own = fieldsFor("company").map((f) => [f, fieldInput(f, v.custom?.[f.id])]);
  const about = h("textarea", { rows: 3, value: v.about ?? "" });
  const form = h(
    "div",
    { class: "form editform" },
    box("Name", "name", { maxlength: 120 }),
    h("div", { class: "row" }, box("Website", "website", { placeholder: "e.g. reyesbakery.example" }), box("Industry", "industry")),
    h("div", { class: "row" }, box("Main phone", "phone"), box("Main email", "email", { type: "email" })),
    h("div", { class: "label" }, "Address"),
    adr,
    h("div", { class: "label" }, "Tags"),
    tags,
    own.length ? [h("div", { class: "label" }, "Your fields"), own.map(([f, el]) => (f.type === "yesno" ? h("label", { class: "check" }, el, f.label) : h("label", {}, f.label, el)))] : null,
    h("label", {}, "About", about),
  );
  const read = () => {
    const get = (k) => form.querySelector(`[data-key="${k}"]`).value;
    return { name: get("name"), website: get("website"), industry: get("industry"), phone: get("phone"), email: get("email"), address: adr.read()[0] ?? null, tags: tags.read(), about: about.value, custom: Object.fromEntries(own.map(([f, el]) => [f.id, el.read()])) };
  };
  const got = await dialog(c ? `Change ${c.name}` : "New company", form, [c ? "Save" : "Add company", () => (c ? talqava.contacts.updateCompany(c.id, read()) : talqava.contacts.addCompany(read()))], true);
  if (got) (s.openCompany = got.id), (s.open = null), await load();
}
const addCompany = () => editCompany();

async function drawCompanyPanel() {
  let page;
  try {
    page = await talqava.contacts.company(s.openCompany);
  } catch {
    s.openCompany = null;
    return ($panel.hidden = true);
  }
  const c = page.company;
  const line = (label, value) => (value ? h("div", { class: "fact" }, h("span", { class: "k" }, label), h("span", { class: "v sel" }, value)) : null);
  const remove = async () => {
    const stay = c.people === 1 ? "person stays" : "people stay";
    if (await talqava.ui.confirm(`Remove ${c.name}?`, `Its ${c.people} ${stay} in Contacts, without a company, until it is put back from Recently removed.`, "Remove")) (s.openCompany = null), await act(() => talqava.contacts.removeCompany(c.id));
  };
  const fields = fieldsFor("company").filter((f) => c.custom[f.id] != null && c.custom[f.id] !== "");
  fill(
    $panel,
    h("div", { class: "row panelhead" }, h("span", { class: "tag" }, "Company"), h("span", { class: "grow" }), h("details", { class: "menu" }, h("summary", { "aria-label": `More for ${c.name}` }, "⋯"), h("div", { class: "menulist" }, h("button", { class: "plain", onclick: () => exportDialog({ filter: { company: c.id } }, c.people) }, "Export its people"), h("button", { class: "plain danger", onclick: remove }, "Remove"))), h("button", { class: "plain small", "aria-label": "Close", onclick: () => ((s.openCompany = null), ($panel.hidden = true), drawMain()) }, "✕")),
    h("div", { class: "row who" }, h("span", { class: "tile sq big", "aria-hidden": "true" }, initials(c.name)), h("div", { class: "grow" }, h("h2", { class: "name" }, c.name), c.industry ? h("p", { class: "note" }, c.industry) : null)),
    h("div", { class: "row wrap" }, h("button", { class: "small", onclick: () => editCompany(c) }, "Change"), h("button", { class: "small", onclick: () => editPerson({ name: "", emails: [], phones: [], addresses: [], links: [], tags: [], custom: {}, companyName: c.name, kind: "" }) }, "Add a person here")),
    c.tags.length ? h("div", { class: "row wrap tagrow" }, c.tags.map(tagChip)) : null,
    h("div", { class: "facts" }, line("Website", c.website), line("Phone", c.phone), line("Email", c.email), c.address ? line(cap(c.address.label), placeWords(c.address)) : null, ...fields.map((f) => line(f.label, Array.isArray(c.custom[f.id]) ? c.custom[f.id].join(", ") : typeof c.custom[f.id] === "boolean" ? (c.custom[f.id] ? "Yes" : "No") : String(c.custom[f.id])))),
    c.about ? h("p", { class: "about" }, c.about) : null,
    h("div", { class: "label" }, `People (${page.people.length})`),
    page.people.length ? h("div", { class: "card" }, page.people.map((p) => h("div", { class: "rowcard" }, h("button", { class: "plain rowmain", onclick: () => openPerson(p.id) }, face(p), h("span", { class: "words" }, h("b", {}, p.name), h("span", { class: "note" }, [p.role, p.department, p.email].filter(Boolean).join(", "))))))) : h("p", { class: "note" }, "Nobody here yet."),
    h("div", { class: "label" }, "History"),
    historyTab(page.history),
  );
  $panel.hidden = false;
}

// ---------- twins ----------
let twins = null;
function twinsView() {
  if (!twins) {
    talqava.contacts.twins().then((t) => ((twins = t), s.view === "twins" && drawMain())).catch((err) => banner(err.message));
    return h("p", { class: "note calm" }, "Looking…");
  }
  if (!twins.length) return h("div", { class: "card quiet" }, h("b", {}, "No twins found."), h("p", { class: "note" }, "Nobody shares an email or phone number with someone else, and no two names are the same."));
  const person = (p) => h("button", { class: "plain rowmain", onclick: () => openPerson(p.id) }, face(p), h("span", { class: "words" }, h("b", {}, p.name), h("span", { class: "note" }, [p.companyName, p.email, p.phone].filter(Boolean).join(", "))));
  return h(
    "div",
    { class: "card" },
    twins.map((t) => h("div", { class: "twin" }, h("div", { class: "note small" }, t.why), h("div", { class: "row" }, person(t.a), person(t.b)), h("div", { class: "row end" }, h("button", { class: "plain small", onclick: () => act(async () => (await talqava.contacts.notTwins(t.a.id, t.b.id), (twins = null))) }, "They are different people"), h("button", { class: "small primary", onclick: async () => ((twins = null), await mergeDialog(t.a.id, t.b.id)) }, "Merge…")))),
  );
}

// ---------- Recently removed ----------
let removed = null;
function removedView() {
  if (!removed) {
    talqava.contacts.removed().then((r) => ((removed = r), s.view === "removed" && drawMain())).catch((err) => banner(err.message));
    return h("p", { class: "note calm" }, "Looking…");
  }
  const left = (iso) => Math.max(0, 30 - Math.floor((Date.now() - Date.parse(iso)) / 86_400_000));
  const row = (what, x, words) =>
    h(
      "div",
      { class: "rowcard" },
      h("span", { class: "rowmain" }, what === "company" ? h("span", { class: "tile sq", "aria-hidden": "true" }, initials(x.name)) : face(x), h("span", { class: "words" }, h("b", {}, x.name), h("span", { class: "note" }, words))),
      h("span", { class: "note small when" }, `${left(x.removedAt)} days left`),
      h("button", { class: "small", onclick: () => act(async () => ((removed = null), ((r) => r.dropped.length && talqava.ui.toast(`${r.name} is back. ${r.dropped.join(", ")} now belongs to someone else, so it was left off.`))(await talqava.contacts.restore(what, x.id))), `${x.name} is back.`) }, "Put back"),
      h("button", {
        class: "plain small danger",
        onclick: async () => {
          if (await talqava.ui.confirm(`Remove ${x.name} for good?`, "This cannot be undone.", "Remove for good")) await act(async () => (await talqava.contacts.forget(what, x.id), (removed = null)));
        },
      }, "Remove now"),
    );
  if (!removed.people.length && !removed.companies.length) return h("p", { class: "note calm" }, "Nothing has been removed in the last 30 days.");
  return [
    removed.people.length ? h("div", { class: "card" }, removed.people.map((p) => row("person", p, p.mergedInto ? "Merged into someone else" : `Removed ${ago(p.removedAt)}`))) : null,
    removed.companies.length ? [h("div", { class: "label" }, "Companies"), h("div", { class: "card" }, removed.companies.map((c) => row("company", c, `Removed ${ago(c.removedAt)}`)))] : null,
  ];
}

// ---------- fields, tags and lists ----------
const TYPE_WORDS = { text: "Short text", longtext: "Long text", number: "Number", money: "Money", date: "Date", yesno: "Yes or no", choice: "One choice", choices: "Several choices", link: "Link" };
const COLORS = ["green", "blue", "amber", "red", "purple", "teal", "pink", "grey"];
function settingsView() {
  const fieldRow = (f) =>
    h(
      "div",
      { class: "rowcard" },
      h("span", { class: "rowmain" }, h("span", { class: "words" }, h("b", {}, f.label), h("span", { class: "note" }, `${TYPE_WORDS[f.type]}${f.options.length ? `: ${f.options.join(", ")}` : ""}`))),
      f.removedAt
        ? h("button", { class: "small", onclick: () => act(() => talqava.contacts.restoreField(f.id), `${f.label} is back, with its values.`) }, "Put back")
        : [
            h("button", {
              class: "plain small",
              onclick: async () => {
                const label = h("input", { value: f.label, maxlength: 60 });
                const opts = f.options.length ? h("textarea", { rows: 4, value: f.options.join("\n") }) : null;
                const got = await dialog(`Change ${f.label}`, h("div", { class: "form" }, h("label", {}, "Name", label), opts ? h("label", {}, "Choices, one per line", opts) : null), ["Save", () => talqava.contacts.updateField(f.id, { label: label.value, ...(opts ? { options: opts.value } : {}) })]);
                if (got) await load();
              },
            }, "Change"),
            h("button", { class: "plain small danger", onclick: async () => (await talqava.ui.confirm(`Remove the field ${f.label}?`, "It is hidden at once. What people have in it is kept for 30 days, and comes back if you put the field back.", "Remove")) && act(() => talqava.contacts.removeField(f.id)) }, "Remove"),
          ],
    );
  const addField = async (applies) => {
    const label = h("input", { maxlength: 60, placeholder: applies === "company" ? "e.g. Account number" : "e.g. Preferred contact time" });
    const type = select(Object.entries(TYPE_WORDS), "text");
    const opts = h("textarea", { rows: 4, placeholder: "One per line" });
    const optsBox = h("label", { hidden: true }, "Choices", opts);
    type.addEventListener("change", () => (optsBox.hidden = !["choice", "choices"].includes(type.value)));
    const got = await dialog(`A new field for ${applies === "company" ? "companies" : "people"}`, h("div", { class: "form" }, h("label", {}, "Name", label), h("label", {}, "Kind of value", type), optsBox), ["Add field", () => talqava.contacts.addField({ applies, label: label.value, type: type.value, options: opts.value })]);
    if (got) await load();
  };
  const fieldBlock = (applies, title) => {
    const list = meta.fields.filter((f) => f.applies === applies);
    return [
      h("div", { class: "row sethead" }, h("h3", { class: "grow" }, title), h("button", { class: "small", onclick: () => addField(applies) }, "Add a field")),
      list.length ? h("div", { class: "card" }, list.map(fieldRow)) : h("p", { class: "note" }, "None yet. Add what your business keeps that Contacts does not: a customer number, a shop size, a preferred day."),
    ];
  };
  const tagRow = (t) => {
    const color = select(COLORS.map((c) => [c, cap(c)]), t.color, { class: "narrow", "aria-label": `Colour of ${t.name}`, onchange: (e) => act(() => talqava.contacts.updateTag(t.id, { color: e.target.value })) });
    return h(
      "div",
      { class: "rowcard" },
      h("span", { class: "rowmain" }, h("span", { class: `tagchip c-${t.color}` }, t.name), h("span", { class: "note" }, [t.people ? count(t.people, "person", "people") : "", t.companies ? count(t.companies, "company", "companies") : ""].filter(Boolean).join(", ") || "Not used")),
      color,
      h("button", {
        class: "plain small",
        onclick: async () => {
          const name = h("input", { value: t.name, maxlength: 40 });
          const got = await dialog("Rename the tag", name, ["Save", () => talqava.contacts.updateTag(t.id, { name: name.value })]);
          if (got) await load();
        },
      }, "Rename"),
      h("button", { class: "plain small danger", onclick: async () => (await talqava.ui.confirm(`Remove the tag ${t.name}?`, "It comes off everyone who has it. The people stay.", "Remove")) && act(() => talqava.contacts.removeTag(t.id)) }, "Remove"),
    );
  };
  const listRow = (l) =>
    h(
      "div",
      { class: "rowcard" },
      h("button", { class: "plain rowmain", onclick: () => go("list", l.id) }, h("span", { class: "words" }, h("b", {}, l.name), h("span", { class: "note" }, count(l.people, "person", "people")))),
      h("button", {
        class: "plain small",
        onclick: async () => {
          const name = h("input", { value: l.name, maxlength: 60 });
          const got = await dialog("Rename the list", name, ["Save", () => talqava.contacts.saveList(name.value, l.filter, l.id)]);
          if (got) await load();
        },
      }, "Rename"),
      h("button", { class: "plain small danger", onclick: () => act(() => talqava.contacts.removeList(l.id)) }, "Remove"),
    );
  return [
    fieldBlock("person", "Fields for people"),
    fieldBlock("company", "Fields for companies"),
    h("div", { class: "row sethead" }, h("h3", { class: "grow" }, "Tags"), h("button", { class: "small", onclick: async () => {
      const name = h("input", { maxlength: 40 });
      const got = await dialog("A new tag", name, ["Add tag", () => talqava.contacts.addTag(name.value)]);
      if (got) await load();
    } }, "Add a tag")),
    meta.tags.length ? h("div", { class: "card" }, meta.tags.map(tagRow)) : h("p", { class: "note" }, "No tags yet. Tag people when you add or change them, or many at once from a list."),
    h("div", { class: "row sethead" }, h("h3", { class: "grow" }, "Saved lists")),
    meta.lists.length ? h("div", { class: "card" }, meta.lists.map(listRow)) : h("p", { class: "note" }, "No saved lists yet. Search or filter, then press Save as a list."),
  ];
}

// ---------- bringing in and sending out ----------
function importDialog() {
  const pick = h("input", { type: "file", accept: ".csv,.vcf,.vcard,.txt,text/csv,text/vcard,text/x-vcard" });
  pick.addEventListener("change", async () => {
    const file = pick.files?.[0];
    if (!file) return;
    if (file.size > 24_000_000) return banner("That file is larger than 24 MB. Split it into smaller files and bring each in.");
    const text = await file.text();
    let pv;
    try {
      pv = await talqava.contacts.preview(text);
    } catch (err) {
      return banner(err.message);
    }
    const mapping = pv.columns.map((c) => c.field);
    const body = h("div", {});
    const twins = select([["fill", "Fill in what they are missing"], ["skip", "Leave them as they are"]], "fill");
    const tagOn = h("input", { type: "checkbox", checked: true });
    const tagName = h("input", { value: `Imported ${today()}`, maxlength: 40, "aria-label": "Tag them as" });
    const draw = () =>
      fill(
        body,
        h("p", { class: "lead" }, h("b", {}, `${count(pv.total - pv.noName, "person", "people")} in ${file.name}.`), pv.noName ? ` ${count(pv.noName, "line has", "lines have")} no name and will be left out.` : ""),
        pv.columns.length
          ? [
              h("div", { class: "label" }, "Where each column goes"),
              h("div", { class: "cols" }, pv.columns.map((c, i) => h("div", { class: "colrow" }, h("span", { class: "words" }, h("b", {}, c.head || `Column ${i + 1}`), h("span", { class: "note" }, c.sample || "(empty)")), select([["", "Leave out"], ...pv.fields.map((f) => [f.id, f.label])], mapping[i], { "aria-label": `Where ${c.head} goes`, onchange: async (e) => ((mapping[i] = e.target.value), await again()) })))),
            ]
          : null,
        pv.sample.length ? [h("div", { class: "label" }, "The first few"), h("div", { class: "card" }, pv.sample.map((c) => h("div", { class: "rowcard" }, h("span", { class: "rowmain" }, face(c), h("span", { class: "words" }, h("b", {}, c.name), h("span", { class: "note" }, [c.role, c.company, c.emails[0]?.value, c.phones[0]?.value].filter(Boolean).join(", ") || "No details"))))))] : null,
        pv.twins ? h("label", {}, `${count(pv.twins, "person is", "people are")} already in Contacts (the same email). For them:`, twins) : null,
        h("label", { class: "check" }, tagOn, "Tag everyone brought in as", tagName),
      );
    const again = async () => {
      try {
        pv = await talqava.contacts.preview(text, mapping);
      } catch (err) {
        banner(err.message);
      }
      draw();
    };
    draw();
    const got = await dialog("Bring in contacts", body, ["Bring them in", () => talqava.contacts.importFile(text, { mapping: pv.columns.length ? mapping : undefined, twins: twins.value, tag: tagOn.checked ? tagName.value : "" })], true);
    if (!got) return;
    const words = [`${got.added} added`, got.filled ? `${got.filled} filled in` : "", got.skipped ? `${got.skipped} left out` : "", got.badEmail ? `${got.badEmail} email${got.badEmail === 1 ? "" : "s"} did not look right and ${got.badEmail === 1 ? "was" : "were"} left off` : ""].filter(Boolean).join(", ");
    talqava.ui.toast(`${words}.`);
    if (got.problems.length) banner(`Some could not be brought in: ${got.problems.slice(0, 3).join("; ")}${got.problems.length > 3 ? "…" : ""}`);
    await load();
  });
  pick.click();
}

async function exportDialog(sel, n, format = "csv") {
  const fmt = select([["csv", "A spreadsheet (CSV): Excel, Google Sheets, Numbers"], ["vcard", "A vCard file: phones, Outlook, Apple and Google Contacts"]], format);
  const scope = sel.ids?.length === 1 ? null : select([["this", `These ${count(n, "person", "people")}`], ["all", `Everyone (${count(meta.total, "person", "people")})`]], "this");
  const got = await dialog(
    "Export",
    h("div", { class: "form" }, h("label", {}, "As", fmt), scope ? h("label", {}, "Who", scope) : null, h("p", { class: "note" }, "The file is saved to your downloads. It holds everything about them except their notes.")),
    [
      "Export",
      async () => {
        const which = scope?.value === "all" ? { filter: {} } : sel;
        const vcard = fmt.value === "vcard";
        const text = vcard ? await talqava.contacts.exportVcard(which) : await talqava.contacts.exportCsv(which);
        await talqava.ui.save(text, `contacts-${today()}.${vcard ? "vcf" : "csv"}`, vcard ? "text/vcard" : "text/csv");
        return true;
      },
    ],
  );
  return got;
}

// ---------- loading ----------
async function loadPeople() {
  try {
    found = await talqava.contacts.find(currentFilter(), 0, s.shown);
  } catch (err) {
    found = { total: 0, people: [] };
    banner(err.message);
  }
  drawMain();
}

async function load() {
  try {
    meta = await talqava.contacts.overview();
  } catch (err) {
    return fill($list, h("div", { class: "banner" }, err.message));
  }
  // A list or tag that was removed is no longer there to show.
  if ((s.view === "tag" && !tagOf(s.viewId)) || (s.view === "list" && !meta.lists.some((l) => l.id === s.viewId))) (s.view = "all"), (s.viewId = "");
  if (s.view === "twins") twins = null;
  if (s.view === "removed") removed = null;
  drawNav();
  if (["companies", "twins", "removed", "settings"].includes(s.view)) drawMain();
  else await loadPeople();
  await drawPanel();
}

document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "") && !document.querySelector("dialog[open]")) {
    e.preventDefault();
    document.getElementById("search")?.focus();
  }
  if (e.key === "Escape" && !document.querySelector("dialog[open]") && (s.open || s.openCompany)) (s.open = null), (s.openCompany = null), ($panel.hidden = true), drawMain();
});

talqava.ready.then((i) => ((info = i), load()));
