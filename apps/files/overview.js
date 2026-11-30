// Talqava Files › All files: everything in one place. Documents, notes and workspace pages written here, sheets and
// decks, and the files brought in from the computer, in one list, newest change first, with what the team suggests
// on top, a search that looks inside the words too, and a way to start anything. A file opens where it is worked on:
// a sheet in Sheets, a deck in Slides, a document or note in Files, a file from the computer in the Library
// (talqava.ui.openFile(id, "app")). Sheets and decks are listed only once an app that opens them is added.
"use strict";

const A = { kinds: [], files: [], folders: [], templates: [], place: "all", q: "", hits: null, sort: "modified", all: false, timer: 0, hasTeam: false };
const KIND_WORDS = { doc: "Document", note: "Note", page: "Workspace page", sheet: "Sheet", deck: "Slides", file: "From your computer" };
const BADGES = { doc: "DOC", note: "NOTE", page: "PAGE", sheet: "SHEET", deck: "DECK" };
const PLACES = [
  ["all", "Everything"],
  ["written", "Written here"],
  ["sheet", "Sheets"],
  ["deck", "Slides"],
  ["file", "From your computer"],
  ["pinned", "Pinned and starred"],
  ["waiting", "Waiting for you"],
];
const groupOf = (x) => (x.kind === "file" ? "file" : x.kind === "sheet" || x.kind === "deck" ? x.kind : "written");
const inPlace = (x, place) => place === "all" || (place === "pinned" ? x.pinned : place === "waiting" ? x.suggestions > 0 : groupOf(x) === place);
const openThere = (id) => talqava.ui.openFile(id, "app").catch((err) => banner(err.message));
const folderOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

async function overview(info) {
  A.kinds = Array.isArray(info.kinds) ? info.kinds : ["doc", "note", "page"];
  A.hasTeam = Boolean(info.hasTeam);
  document.title = "All files";
  $side.setAttribute("aria-label", "All files");
  const kept = await talqava.storage.get("office").catch(() => null);
  if (kept && typeof kept === "object") Object.assign(A, { place: PLACES.some(([p]) => p === kept.place) ? kept.place : "all", sort: ["modified", "name", "kind"].includes(kept.sort) ? kept.sort : "modified" });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "")) return;
    e.preventDefault();
    $main.querySelector(".bigsearch")?.focus();
  });
  await overLoad();
}

async function overLoad() {
  // Files from the computer can take a moment to be looked over, so the rest is shown first.
  const lib = talqava.library.list().catch(() => ({ files: [] }));
  let office, pages;
  try {
    [office, pages, A.templates] = await Promise.all([talqava.files.list(""), talqava.files.list("page"), talqava.files.officeTemplates().catch(() => [])]);
  } catch (err) {
    fill($side);
    return fill($main, h("div", { class: "banner" }, err.message));
  }
  const fromOffice = (f) => ({ id: f.id, kind: f.kind, title: untitled(f.title), sub: f.folder, when: f.updatedAt, by: f.updatedBy, pinned: Boolean(f.pinned), suggestions: f.suggestions ?? 0, summary: f.summary ?? "", private: f.private, readers: f.readers });
  const written = [...office.files.filter((f) => A.kinds.includes(f.kind)).map(fromOffice), ...pages.files.map(fromOffice)];
  A.files = [...written, ...A.files.filter((x) => x.kind === "file")];
  A.folders = office.folders ?? [];
  overSide();
  overDraw();
  const fromComputer = ((await lib).files ?? []).map((d) => ({ id: `library:${d.id}`, kind: "file", type: d.type, title: d.name, sub: folderOf(d.path), when: new Date(d.modified || 0).toISOString(), by: "", pinned: Boolean(d.starred), suggestions: 0, summary: "", size: d.size, readers: d.readers }));
  A.files = [...written, ...fromComputer];
  overSide();
  // Redrawn only if nothing is being typed, so the search box keeps its place.
  if (document.activeElement?.classList.contains("bigsearch")) {
    const at = document.activeElement.selectionStart;
    overDraw();
    const again = $main.querySelector(".bigsearch");
    again?.focus();
    again?.setSelectionRange(at, at);
  } else overDraw();
}

const keepOver = () => talqava.storage.set("office", { place: A.place, sort: A.sort }).catch(() => {});
function goPlace(place) {
  Object.assign(A, { place, all: false });
  keepOver();
  overSide();
  overDraw();
}

function overSide() {
  const shown = PLACES.filter(([p]) => (p === "sheet" || p === "deck" ? A.kinds.includes(p) : true));
  fill(
    $side,
    h("div", { class: "row sidehead" }, h("button", { class: `plain home ${A.place === "all" ? "on" : ""}`, onclick: () => goPlace("all") }, "All files"), newButton()),
    h("div", { class: "label" }, "Show"),
    shown.map(([p, label]) => {
      const n = A.files.filter((x) => inPlace(x, p)).length;
      if (p === "waiting" && !n) return null;
      return h("button", { class: `plain pick ${A.place === p ? "on" : ""}`, "aria-current": A.place === p ? "page" : null, onclick: () => goPlace(p) }, h("span", { class: `grow ${p === "waiting" ? "needs" : ""}` }, label), h("span", { class: "note small" }, String(n)));
    }),
    h("div", { class: "label" }, "Each kind's own page"),
    h("p", { class: "note small sidehelp" }, "Folders, notebooks and tools for one kind of file."),
    [
      ["docs", "Documents"],
      ["notes", "Notes"],
      ["workspace", "Workspace"],
      ["library", "Library"],
    ].map(([screen, label]) => h("button", { class: "plain pick", onclick: () => talqava.ui.open(screen).catch((err) => banner(err.message)) }, h("span", { class: "grow" }, label), h("span", { class: "note small", "aria-hidden": "true" }, "›"))),
  );
}

/** The + New button: every kind of file that can be made here, and bringing files in. */
function newButton() {
  const b = h("button", { class: "small primary", "aria-haspopup": "menu", "aria-expanded": "false" }, "+ New");
  b.addEventListener("click", () => newMenu(b));
  return b;
}
function newMenu(at) {
  document.querySelector(".menu.newmenu")?.remove();
  const close = () => (box.remove(), at.setAttribute("aria-expanded", "false"), document.removeEventListener("pointerdown", away, true));
  const away = (e) => !box.contains(e.target) && e.target !== at && close();
  const item = (label, about, fn) => h("button", { class: "plain menuitem", role: "menuitem", onclick: () => (close(), fn()) }, h("b", {}, label), h("span", { class: "note small" }, about));
  const box = h(
    "div",
    { class: "menu newmenu", role: "menu" },
    item("Document", "A letter, a proposal, a plan", () => make("doc")),
    item("Note", "Private until you share it", () => make("note")),
    A.kinds.includes("sheet") ? item("Sheet", "Numbers that calculate", () => make("sheet")) : null,
    A.kinds.includes("deck") ? item("Slides", "A presentation", () => make("deck")) : null,
    item("Workspace page", "How things are done, for your agents", () => make("page")),
    h("div", { class: "menuline", role: "separator" }),
    item("Files from your computer", "PDFs, pictures, anything", () => pickFiles(upload)),
    item(`Bring in ${["Word", A.kinds.includes("sheet") ? "Excel" : null, A.kinds.includes("deck") ? "PowerPoint" : null].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " or $1")}`, "Made into a file you can change here", () => pickFiles(bringIn, officeAccept())),
  );
  document.body.append(box);
  const r = at.getBoundingClientRect();
  box.style.left = `${Math.min(r.left, innerWidth - box.offsetWidth - 8)}px`;
  box.style.top = `${r.bottom + 4}px`;
  at.setAttribute("aria-expanded", "true");
  box.querySelector("button")?.focus();
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return close(), at.focus();
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = [...box.querySelectorAll("button")];
    all[(all.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
  });
  setTimeout(() => document.addEventListener("pointerdown", away, true), 0);
}
const officeAccept = () => [".docx", A.kinds.includes("sheet") ? ".xlsx" : null, A.kinds.includes("deck") ? ".pptx" : null].filter(Boolean).join(",");

async function make(kind) {
  const title = { sheet: "Untitled sheet", deck: "Untitled slides" }[kind] ?? "";
  const made = await act(() => talqava.files.add({ kind, title }));
  if (made) openThere(made.id);
}
function pickFiles(then, accept = "") {
  const input = h("input", { type: "file", multiple: !accept, accept: accept || null, hidden: true });
  input.addEventListener("change", () => (input.files.length ? then([...input.files]) : null, input.remove()));
  document.body.append(input);
  input.click();
}
async function upload(files) {
  let done = 0;
  for (const f of files) {
    if (await act(() => talqava.library.upload(f, f.name, ""))) done++;
  }
  if (done) talqava.ui.toast(`Added ${count(done, "file", "files")} to your library.`);
  overLoad();
}
async function bringIn([file]) {
  const made = await act(() => talqava.files.importOffice(file, file.name));
  if (made?.id) openThere(made.id);
}

function overDraw() {
  const place = PLACES.find(([p]) => p === A.place) ?? PLACES[0];
  const needle = A.q.trim().toLowerCase();
  const words = needle.split(/\s+/).filter(Boolean);
  const rows = A.files.filter((x) => inPlace(x, A.place) && words.every((w) => `${x.title} ${x.sub} ${x.summary} ${KIND_WORDS[x.kind]} ${x.type ?? ""}`.toLowerCase().includes(w)));
  const by = { modified: (a, b) => String(b.when).localeCompare(String(a.when)), name: (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }), kind: (a, b) => KIND_WORDS[a.kind].localeCompare(KIND_WORDS[b.kind]) || String(b.when).localeCompare(String(a.when)) }[A.sort];
  rows.sort((a, b) => (A.sort === "modified" && !needle ? Number(b.pinned) - Number(a.pinned) : 0) || by(a, b));
  const most = A.all || needle ? rows.length : 60;
  const waiting = A.files.filter((x) => x.suggestions > 0);
  const q = h("input", { type: "search", class: "bigsearch", value: A.q, placeholder: "Search names and the words inside (press / )", "aria-label": "Search all files" });
  q.addEventListener("input", () => {
    A.q = q.value;
    A.hits = null;
    overDraw();
    const again = $main.querySelector(".bigsearch");
    again.focus();
    again.setSelectionRange(again.value.length, again.value.length);
    clearTimeout(A.timer);
    if (A.q.trim().length >= 2) A.timer = setTimeout(() => searchInsideAll(A.q.trim()), 300);
  });
  const sort = h("select", { class: "sortbox", "aria-label": "Order" }, [["modified", "Last change"], ["name", "Name"], ["kind", "Kind"]].map(([v, label]) => h("option", { value: v, selected: A.sort === v || null }, label)));
  sort.addEventListener("change", () => ((A.sort = sort.value), keepOver(), overDraw()));
  const total = A.files.length;
  const kinds = ["written", "sheet", "deck", "file"].map((g) => [g, A.files.filter((x) => groupOf(x) === g).length]).filter(([, n]) => n);
  const named = { written: ["written here", "written here"], sheet: ["sheet", "sheets"], deck: ["deck", "decks"], file: ["from your computer", "from your computer"] };
  fill(
    $main,
    h(
      "div",
      { class: "intro" },
      h("h1", {}, A.place === "all" ? "All files" : place[1]),
      A.place === "all" ? h("p", { class: "lead" }, total ? `${count(total, "file", "files")}: ${kinds.map(([g, n]) => `${n} ${named[g][n === 1 ? 0 : 1]}`).join(", ")}. Each one opens where it is worked on.` : "Nothing here yet. Start something, or bring files in from your computer.") : null,
    ),
    q,
    A.place === "all" && waiting.length && !needle
      ? h(
          "section",
          { class: "card quiet waiting" },
          h("b", {}, `Waiting for you (${waiting.length})`),
          h("p", { class: "note small" }, "Your team suggested changes. Nothing in a file changes until you say yes."),
          waiting.map((x) => h("div", { class: "frow" }, h("button", { class: "plain fmain", onclick: () => openWaiting(x) }, badgeOf(x), h("span", { class: "words" }, h("b", {}, x.title), h("span", { class: "note small" }, count(x.suggestions, "suggested change", "suggested changes")))), h("button", { class: "small primary", onclick: () => openWaiting(x) }, "Look at them"))),
        )
      : null,
    !total || (A.place === "all" && !needle && total < 4) ? startCards() : null,
    total
      ? h(
          "div",
          { class: "row listhead" },
          h("span", { class: "note grow" }, needle ? `${count(rows.length, "file is", "files are")} named like that` : `${count(rows.length, "file", "files")}`),
          h("label", { class: "inline" }, "Order", sort),
        )
      : null,
    rows.length
      ? h("div", { class: "card flist" }, rows.slice(0, most).map(rowOfAll))
      : total
        ? h("p", { class: "note" }, needle ? "No file is named like that." : A.place === "pinned" ? "Nothing pinned or starred yet. Pin a note, or star a file in the Library." : "Nothing of this kind yet.")
        : null,
    rows.length > most ? h("button", { class: "plain link", onclick: () => ((A.all = true), overDraw()) }, `Show all ${rows.length}`) : null,
    needle.length >= 2 ? insideHits() : null,
    A.hasTeam && A.place === "all" && !needle ? askCard() : null,
    A.place === "all" && !needle ? templateCards() : null,
  );
}

function badgeOf(x) {
  if (x.kind === "file") return h("span", { class: "fkind", "aria-hidden": "true" }, (x.type || "file").slice(0, 4).toUpperCase());
  return h("span", { class: `fkind k-${x.kind}`, "aria-hidden": "true" }, BADGES[x.kind]);
}
function rowOfAll(x) {
  const sub = [KIND_WORDS[x.kind] === "From your computer" ? (x.size != null ? size(x.size) : "") : KIND_WORDS[x.kind], x.sub ? `in ${x.sub}` : "", x.by ? `${x.by}, ${day(x.when)}` : day(x.when)].filter(Boolean).join(" · ");
  return h(
    "div",
    { class: "frow" },
    h("button", { class: "plain fmain", onclick: () => openThere(x.id), title: x.title }, badgeOf(x), h("span", { class: "words" }, h("b", {}, x.title), h("span", { class: "note small" }, sub))),
    x.pinned ? h("span", { class: "tag", title: x.kind === "file" ? "Starred" : "Pinned" }, x.kind === "file" ? "★" : "Pinned") : null,
    x.suggestions ? h("span", { class: "tag needs" }, `${x.suggestions} waiting`) : null,
    x.kind === "note" && x.private ? h("span", { class: "tag" }, "Private") : null,
  );
}
/** A sheet or deck shows what is waiting in its own app; a document or note in Office's full editor. */
const openWaiting = (x) => (x.kind === "sheet" || x.kind === "deck" ? openThere(x.id) : talqava.ui.openFile(x.id).catch((err) => banner(err.message)));

async function searchInsideAll(text) {
  const [written, lib] = await Promise.all([talqava.files.search(text).catch(() => []), talqava.library.search(text).catch(() => [])]);
  if (A.q.trim() !== text) return;
  const byId = new Map(A.files.map((x) => [x.id, x]));
  const seen = new Set();
  A.hits = [
    ...written.filter((x) => byId.has(x.page)).map((x) => ({ file: byId.get(x.page), text: x.text, heading: x.heading })),
    ...lib.map((x) => ({ file: byId.get(`library:${x.document}`), text: x.text ?? "", heading: "" })).filter((x) => x.file),
  ].filter((x) => !seen.has(x.file.id) && seen.add(x.file.id));
  overDraw();
}
/** The words around what was found, without a sheet's or deck's own markings (cell names, formulas, !lines). */
function snippetOf(file, text, q) {
  let flat = String(text).replace(/\s+/g, " ");
  if (file.kind === "sheet") {
    // Search keeps a sheet as one run of words: its !settings, then each cell's name and what is in it.
    const kept = [];
    let skipping = false;
    for (const t of flat.split(" ")) {
      if (t.startsWith("!")) skipping = true;
      else if (/^[A-Z]{1,3}\d+$/.test(t)) (skipping = false), kept.push("·");
      else if (!skipping && !t.startsWith("=")) kept.push(t);
    }
    flat = kept.join(" ").replace(/(· )+/g, "· ").replace(/^· | ·$/g, "");
  } else if (file.kind === "deck") flat = flat.replace(/!(layout|theme|bg|image|chart) \S+/g, "").replace(/!col\b|(^| )#+ |Notes:/g, " ").replace(/ {2,}/g, " ").replace(/ ---( |$)/g, " · ");
  const first = String(q).toLowerCase().split(/\s+/).filter(Boolean)[0] ?? "";
  const at = Math.max(0, flat.toLowerCase().indexOf(first) - 60);
  return `${at ? "…" : ""}${flat.slice(at, at + 180).trim()}`;
}
function insideHits() {
  if (A.hits === null) return h("p", { class: "note small" }, "Looking inside your files…");
  return h(
    "section",
    { class: "inside" },
    h("div", { class: "label" }, "Words inside"),
    A.hits.length
      ? h(
          "div",
          { class: "card flist" },
          A.hits.map((x) => h("div", { class: "frow" }, h("button", { class: "plain fmain", onclick: () => openThere(x.file.id) }, badgeOf(x.file), h("span", { class: "words" }, h("b", {}, x.file.title, x.heading ? h("span", { class: "note" }, ` › ${x.heading}`) : null), h("span", { class: "note small snippet" }, snippetOf(x.file, x.text, A.q)))))),
        )
      : h("p", { class: "note" }, "No file has those words inside. Pictures and files that could not be read are found by name only."),
  );
}

function startCards() {
  const card = (label, about, fn) => h("button", { class: "startcard", onclick: fn }, h("b", {}, label), h("span", { class: "note small" }, about));
  return h(
    "section",
    { class: "starts" },
    h("div", { class: "label" }, "Start something"),
    h(
      "div",
      { class: "startgrid" },
      card("+ Document", "A letter, a proposal, a plan", () => make("doc")),
      card("+ Note", "Private until you share it", () => make("note")),
      A.kinds.includes("sheet") ? card("+ Sheet", "Budgets, lists that calculate", () => make("sheet")) : null,
      A.kinds.includes("deck") ? card("+ Slides", "Pitches, updates, talks", () => make("deck")) : null,
      card("+ Files from your computer", "PDFs, pictures, Word and Excel files", () => pickFiles(upload)),
    ),
  );
}

function templateCards() {
  const list = A.templates.filter((t) => A.kinds.includes(t.kind));
  if (!list.length) return null;
  return h(
    "details",
    { class: "card quiet templates", open: A.files.length < 4 || null },
    h("summary", {}, h("b", {}, "Start from a template")),
    h("p", { class: "note small" }, "Ready-made files with the parts to fill in marked in [SQUARE BRACKETS]. Deleting the file undoes it."),
    h(
      "div",
      { class: "startgrid" },
      list.map((t) =>
        h(
          "button",
          { class: "startcard", onclick: async () => ((made) => made && (talqava.ui.toast(`Made “${made.title}” from a template. Replace the parts in [SQUARE BRACKETS].`), openThere(made.id)))(await act(() => talqava.files.useOfficeTemplate(t.id))) },
          h("span", { class: "row" }, badgeOf({ kind: t.kind }), h("b", {}, t.name)),
          h("span", { class: "note small" }, t.summary),
        ),
      ),
    ),
  );
}

function askCard() {
  const what = h("input", { placeholder: "e.g. A cash forecast for the next three months, from our sales sheet", "aria-label": "What should your team make" });
  const send = () => {
    const text = what.value.trim();
    if (!text) return banner("Say what should be made.");
    talqava.team
      .ask({ name: `Make: ${text}`.slice(0, 80), text: `Make this: ${text}\n\nFirst look in the workspace for pages that apply (prices, procedures, rules) and follow them. If it is writing, save it as an Office document with the workspace tool (action "file", kind "document"). If it is numbers that calculate, make a sheet with the sheet tool (action "create", then "set"). Say in your report where it is.` })
      .then(() => (what.value = ""), (err) => banner(err.message));
  };
  what.addEventListener("keydown", (e) => e.key === "Enter" && send());
  return h("div", { class: "card quiet" }, h("b", {}, "Have your team make it"), h("p", { class: "note small" }, "Say what it should be. You see the task before it is sent."), h("div", { class: "row askrow" }, what, h("button", { onclick: send }, "Ask")));
}
