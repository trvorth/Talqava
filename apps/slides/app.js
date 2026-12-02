// Talqava Slides: presentations. This page lists the decks and opens one: slides down the side, the slide being worked
// on in the middle, its layout, background and the deck's look on the right, a sorter to rearrange them, and
// presenting with a presenter view. Decks are kept by Office as files (talqava.files), so removing this app keeps them,
// and agents draft and suggest changes to them in the same plain form (deck.js). Pictures live in the library;
// charts are drawn from sheets as they are now.
"use strict";

const $app = document.getElementById("app");
const s = { info: null, q: "", files: [] };
let dk = null; // the open deck, or null on the home screen
const UNDO_MOST = 200;
const can = (p) => s.info.permissions.includes(p);
const cur = () => dk.slides[dk.at];

// The look of slides, shared by the page and by printing.
const SLIDE_CSS = `
.slide{position:relative;width:960px;height:540px;overflow:hidden;background:var(--sbg);color:var(--stext);font:24px/1.35 -apple-system,"Segoe UI",Inter,system-ui,sans-serif;box-sizing:border-box}
.slide h1,.slide h2,.slide h3{font-family:inherit;letter-spacing:normal}.slide.f-serif{font-family:Georgia,"Times New Roman",serif}.slide.f-display h1,.slide.f-display h2,.slide.f-display .num{font-family:"Space Grotesk",Inter,system-ui,sans-serif;letter-spacing:-.02em}
.slide h1,.slide h2{margin:0;font-weight:700;line-height:1.12}.slide h1{font-size:58px}.slide h2{font-size:40px;margin-bottom:22px}
.slide p{margin:0 0 12px}.slide ul,.slide ol{margin:0 0 12px;padding-left:1.2em}.slide li{margin:0 0 8px}.slide li::marker{color:var(--saccent)}
.slide h3{font-size:28px;margin:0 0 10px;color:var(--saccent)}.slide code{font-family:ui-monospace,Menlo,monospace;font-size:.85em;background:rgba(127,127,127,.15);padding:1px 6px;border-radius:4px}
.slide table{border-collapse:collapse;font-size:20px;margin:6px 0 12px}.slide th,.slide td{border-bottom:1px solid rgba(127,127,127,.35);padding:6px 14px;text-align:left}.slide th{color:var(--saccent)}
.slide blockquote{margin:0 0 12px;padding-left:18px;border-left:4px solid var(--saccent);font-style:italic}
.slide .body.dense{font-size:20px}.slide .body.denser{font-size:16px}.slide .body.dense h3{font-size:24px}
.slide figure{margin:0 0 12px}.slide .pic img{max-width:100%;max-height:300px;border-radius:6px;display:block}.slide .slidechart svg{width:100%;max-height:330px}
.slide .slidechart .charttitle{font:600 14px sans-serif;fill:var(--stext)}.slide .slidechart .chartaxis{font:11px sans-serif;fill:var(--smuted)}.slide .slidechart .chartgrid{stroke:rgba(127,127,127,.3)}.slide .slidechart .chartgrid.zero{stroke:var(--smuted)}.slide .slidechart .chartpct{font:600 11px sans-serif;fill:#fff}
.slide .wait{color:var(--smuted);font-size:18px;font-style:italic}.slide .ph{color:var(--smuted);opacity:.6}
.slide .sfoot{position:absolute;left:72px;right:28px;bottom:16px;display:flex;gap:24px;font-size:14px;color:var(--smuted);z-index:1}.slide .sfoot .pageno{margin-left:auto}
.slide .bgpic{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.slide.onpic::before{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.2),rgba(0,0,0,.55));z-index:0}.slide>div{z-index:1}.slide.onpic h1,.slide.onpic h2,.slide.onpic .body,.slide.onpic .sub,.slide.onpic .q{text-shadow:0 1px 10px rgba(0,0,0,.45)}.slide li.later{visibility:hidden}
.lay-title{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 90px}.lay-title h1{font-size:64px}.lay-title .sub{margin-top:22px;font-size:28px;color:var(--smuted)}.lay-title::after{content:"";position:absolute;left:90px;top:calc(50% - 90px);width:80px;height:6px;background:var(--saccent);border-radius:3px}
.lay-section{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 90px}.lay-section .bar{width:120px;height:10px;background:var(--saccent);border-radius:5px;margin-bottom:28px}.lay-section h1{font-size:56px}.lay-section .sub{margin-top:16px;color:var(--smuted)}
.lay-content{position:absolute;inset:0;padding:56px 72px}.lay-content .cols{display:grid;grid-template-columns:1fr 1fr;gap:48px}
.lay-quote{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 110px}.lay-quote .mark{font-size:160px;line-height:.6;color:var(--saccent);font-family:Georgia,serif;height:70px}.lay-quote .q{font-size:38px;line-height:1.3;font-style:italic}.lay-quote .who{margin-top:22px;font-size:24px;color:var(--smuted)}.lay-quote .who:not(:empty)::before{content:"— "}
.lay-big{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;padding:0 80px}.lay-big .num{font-size:150px;font-weight:800;line-height:1;color:var(--saccent)}.lay-big .sub{margin-top:24px;font-size:30px}
.lay-image{position:absolute;inset:0;padding:40px 64px;display:flex;flex-direction:column}.lay-image h2{font-size:34px;margin-bottom:16px}.lay-image .body{flex:1;min-height:0;text-align:center;font-size:20px;color:var(--smuted)}.lay-image .pic img{max-height:380px;margin:0 auto}
.lay-blank{position:absolute;inset:0;padding:56px 72px}
`;
document.head.append(Object.assign(document.createElement("style"), { textContent: SLIDE_CSS }));

// ---------- ready-made decks ----------

const TEMPLATES = [
  {
    id: "pitch",
    name: "Pitch",
    about: "The problem, your answer, why now, and what you ask for.",
    theme: "ocean",
    slides: [
      ["Company name", "!layout title\nWhat you do, in one line", "Introduce yourself and the company in a sentence."],
      ["The problem", "- Who has it\n- What it costs them today\n- Why it is not solved yet", ""],
      ["Our answer", "- What we make\n- How it works, in one line\n- What changes for the customer", ""],
      ["40%", "!layout big\nless time spent on paperwork by our first customers", "Use one number people will remember."],
      ["Why now", "- What changed in the market\n- What we know that others do not", ""],
      ["How we make money", "| Plan | Price | Who buys it |\n| --- | --- | --- |\n| Starter | $10 a month | Small shops |\n| Team | $40 a month | Growing firms |", ""],
      ["What we ask for", "!layout section\nThe amount, and what it pays for", ""],
    ],
  },
  {
    id: "update",
    name: "Project update",
    about: "Where things stand, what is done, what is next and what is in the way.",
    theme: "slate",
    slides: [
      ["Project update", "!layout title\nWeek of …", ""],
      ["Where we stand", "- On track / at risk / late\n- The one thing to know", ""],
      ["Done since last time", "- \n- \n- ", ""],
      ["Next", "!layout two\n### This week\n- \n- \n!col\n### Next week\n- \n- ", ""],
      ["In the way", "- What is blocking us\n- What we need, and from whom", ""],
    ],
  },
  {
    id: "meeting",
    name: "Team meeting",
    about: "Agenda, numbers, wins, and who does what next.",
    theme: "forest",
    slides: [
      ["Team meeting", "!layout title\nThe date", ""],
      ["Today", "1. Numbers\n2. Wins\n3. Problems\n4. Who does what", ""],
      ["Numbers", "| | Last month | This month |\n| --- | --- | --- |\n| Sales | | |\n| New customers | | |", "Add a chart from a sheet with Insert, Chart from a sheet."],
      ["Wins", "- ", ""],
      ["Who does what", "- Name: what, by when", ""],
    ],
  },
  {
    id: "lesson",
    name: "Lesson",
    about: "A talk or a class: the idea, examples, a quote and what to remember.",
    theme: "paper",
    slides: [
      ["The subject", "!layout title\nYour name", ""],
      ["What you will learn", "- \n- \n- ", ""],
      ["The idea", "One or two sentences that say it plainly.", ""],
      ["Write what is true, then make it short.", "!layout quote", "Who said it"],
      ["To remember", "- \n- ", ""],
    ],
  },
];
const templateText = (t) => writeDeck(t.slides.map(([title, body, notes], i) => ({ title, body: i === 0 ? `!theme ${t.theme}\n${body}` : body, notes })));

// ---------- the home screen ----------

async function showHome() {
  document.body.classList.remove("editing");
  closeMenu();
  const box = h("div", { class: "home" });
  fill($app, box);
  let list;
  try {
    list = await talqava.files.list("deck");
  } catch (err) {
    return fill(box, h("h1", {}, "Slides"), h("div", { class: "banner" }, err.message));
  }
  if (dk) return;
  s.files = list.files.filter((f) => f.kind === "deck").sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const q = h("input", { type: "search", value: s.q, placeholder: "Find a deck", "aria-label": "Find a deck", class: "search" });
  const grid = h("div", { class: "deckgrid" });
  const drawList = () => {
    const words = s.q.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = s.files.filter((f) => words.every((w) => `${f.title} ${f.folder} ${f.summary}`.toLowerCase().includes(w)));
    fill(
      grid,
      shown.length
        ? shown.map((f) => h("div", { class: "deckcard" }, h("button", { class: "deckopen", onclick: () => openDeck(f.id) }, h("span", { class: "deckcover", "data-id": f.id }, h("b", {}, f.title || "Untitled slides")), h("b", { class: "decktitle" }, f.title || "Untitled slides"), h("span", { class: "note small" }, `${(f.summary || "").split(":")[0]} · ${day(f.updatedAt)}`), f.suggestions ? h("span", { class: "pill warn" }, `${f.suggestions} waiting`) : null), h("button", { class: "plain deckmore", "aria-label": `More for ${f.title}`, onclick: (e) => fileMenu(f, e.currentTarget) }, "⋯")))
        : h("p", { class: "note" }, s.files.length ? "No deck matches." : "No decks yet. Start one, pick a ready-made one above, or bring in a PowerPoint file."),
    );
    drawCovers(grid);
  };
  q.addEventListener("input", () => ((s.q = q.value), drawList()));
  const what = h("input", { placeholder: "e.g. A 6-slide review of the spring campaign for the team", "aria-label": "What the slides are for" });
  const waiting = s.files.filter((f) => f.suggestions);
  fill(
    box,
    h("header", { class: "homehead" }, h("div", { class: "grow" }, h("h1", {}, "Slides"), h("p", { class: "lead" }, "Presentations: pitches, updates and talks. Write them here, or have a teammate draft them from a document or a sheet; their changes wait for you.")), h("div", { class: "row wrap" }, h("button", { class: "primary", onclick: () => newDeck() }, "+ New deck"), h("button", { onclick: () => importPptx() }, "Bring in PowerPoint"))),
    waiting.length ? h("section", { class: "waiting" }, h("div", { class: "label" }, `Waiting for you (${waiting.length})`), waiting.map((f) => h("button", { class: "card waitcard", onclick: () => openDeck(f.id) }, h("b", {}, f.title), h("span", { class: "note" }, ` ${count(f.suggestions, "change", "changes")} a teammate suggested`)))) : null,
    h("section", {}, h("div", { class: "label" }, "Start from"), h("div", { class: "templates" }, h("button", { class: "tplcard", onclick: () => newDeck() }, h("span", { class: "tplpic blank" }, "+"), h("b", {}, "Blank"), h("span", { class: "note small" }, "A title slide")), TEMPLATES.map((t) => h("button", { class: "tplcard", onclick: () => newDeck(t) }, h("span", { class: "tplpic", style: `background:${THEMES[t.theme].bg};color:${THEMES[t.theme].text}` }, h("span", { class: "tplbar", style: `background:${THEMES[t.theme].accent}` }), h("b", {}, t.name)), h("b", {}, t.name), h("span", { class: "note small" }, t.about))))),
    s.info.hasTeam && can("team.ask") ? h("form", { class: "card form askcard", onsubmit: (e) => (e.preventDefault(), askToDraft(what.value)) }, h("b", {}, "Or ask a teammate to draft one"), h("div", { class: "row" }, what, h("button", {}, "Write the task")), h("p", { class: "note small" }, "You see the task before it is sent.")) : null,
    h("section", {}, h("div", { class: "row listhead" }, h("div", { class: "label grow" }, `Your decks (${s.files.length})`), q), grid),
  );
  drawList();
}
function fileMenu(f, at) {
  menu(at, [
    { label: "Open", run: () => openDeck(f.id) },
    { label: "Rename…", run: () => renameFile(f) },
    { label: "Download as PowerPoint (.pptx)", run: () => act(() => talqava.files.exportOffice(f.id, "pptx")) },
    { label: "Who can see it, comments and history", run: () => talqava.ui.openFile(f.id) },
    "-",
    { label: "Remove", run: () => removeFile(f.id, f.title) },
  ]);
}
async function renameFile(f) {
  const out = await ask("Rename", "Name", f.title, "Rename");
  if (out === null) return;
  if (await act(() => talqava.files.update(f.id, { title: out.trim() || "Untitled slides" }))) showHome();
}
async function removeFile(id, title) {
  if (!(await talqava.ui.confirm(`Remove “${title}”?`, "It goes to Deleted in Office's Workspace, where you can bring it back.", "Remove"))) return;
  if ((await act(() => talqava.files.remove(id), "Removed.")) === null) return;
  if (dk?.id === id) stopDeck();
  showHome();
}
async function newDeck(template = null) {
  if (dk) await flush();
  const out = await act(() => talqava.files.add({ kind: "deck", title: template ? template.name : "Untitled slides", markdown: template ? templateText(template) : "# Title of the presentation\n\n!layout title\nA line about what it covers\n" }));
  if (out) openDeck(out.id);
}
function importPptx() {
  const input = h("input", { type: "file", accept: ".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation" });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    const out = await act(() => talqava.files.importOffice(file, file.name), `Brought in ${file.name}.`);
    if (out?.id) openDeck(out.id);
  });
  input.click();
}
function askToDraft(text) {
  const t = text.trim();
  if (!t) return banner("Say what the slides are for.");
  act(() => talqava.team.ask({ name: `Slides: ${t}`.slice(0, 80), text: `Make a presentation: ${t}.\n\nSave it with the workspace tool: action "file", kind "slides", a clear title, and the slides as Markdown separated by lines of three dashes. One idea and at most five short points on each slide, with "Notes:" for what the presenter should say. Say in your report where it is.` }));
}

// ---------- one deck ----------

/** Each deck's card shows its first slide. Decks are read a few at a time, and a deck already read is not read again. */
const covers = new Map();
async function drawCovers(grid) {
  const wanted = [...grid.querySelectorAll(".deckcover[data-id]")].slice(0, 48);
  for (let i = 0; i < wanted.length; i += 6) {
    await Promise.all(
      wanted.slice(i, i + 6).map(async (el) => {
        const id = el.dataset.id;
        try {
          if (!covers.has(id)) covers.set(id, parseDeck((await talqava.files.get(id)).markdown));
        } catch {
          return;
        }
        if (dk || !el.isConnected) return;
        const slides = covers.get(id);
        const w = el.clientWidth || 210;
        // One deck that can't be drawn leaves its plain card, and the others still get theirs.
        try {
          el.replaceChildren(mini(0, w, slides));
          el.classList.add("drawn");
        } catch {
          /* leave the plain card */
        }
      }),
    );
    if (dk || !grid.isConnected) return;
  }
}

async function openDeck(id) {
  let page;
  let suggestions;
  try {
    [page, suggestions] = await Promise.all([talqava.files.get(id), talqava.files.suggestions(id).catch(() => [])]);
  } catch (err) {
    banner(err.message);
    return showHome();
  }
  if (page.kind !== "deck") {
    talqava.ui.openFile(id);
    return showHome();
  }
  const kept = await talqava.storage.get(`at:${id}`).catch(() => null);
  const slides = parseDeck(page.markdown);
  dk = { id, page, rev: page.rev, slides, savedText: writeDeck(slides), at: Math.min(kept?.at ?? 0, slides.length - 1), picked: new Set(), undo: [], redo: [], timer: 0, saving: Promise.resolve(), view: "edit", panel: suggestions.length ? "waiting" : "design", suggestions, lastSnap: 0 };
  talqava.storage.set("last", id).catch(() => {});
  buildDeck();
  drawAll();
}
function stopDeck() {
  if (!dk) return;
  clearTimeout(dk.timer);
  dk = null;
}
async function closeDeck() {
  if (!dk) return;
  await flush();
  talqava.storage.set(`at:${dk.id}`, { at: dk.at }).catch(() => {});
  stopDeck();
  showHome();
}
function schedule() {
  dk.statusEl.textContent = "Editing…";
  clearTimeout(dk.timer);
  dk.timer = setTimeout(save, 800);
}
function save() {
  if (!dk) return Promise.resolve();
  clearTimeout(dk.timer);
  dk.timer = 0;
  const d = dk;
  covers.delete(d.id);
  const text = writeDeck(d.slides);
  if (text === d.savedText) return d.saving;
  d.statusEl.textContent = "Saving…";
  d.saving = d.saving.then(async () => {
    try {
      const out = await talqava.files.save(d.id, text, d.rev);
      d.rev = out.rev;
      d.savedText = text;
      if (d.timer === 0) d.statusEl.textContent = "Saved";
    } catch (err) {
      d.statusEl.textContent = "Not saved";
      banner(`${err.message} Your last changes are still on this page.`, ["Load the newest version", () => openDeck(d.id)]);
    }
  });
  return d.saving;
}
const flush = () => save();

/** Call before a change, for undo. Typing is kept as one step until it pauses. */
function before(typing = false) {
  const now = Date.now();
  if (typing && now - dk.lastSnap < 1500) return (dk.lastSnap = now);
  dk.lastSnap = typing ? now : 0;
  dk.undo.push({ text: writeDeck(dk.slides), at: dk.at });
  if (dk.undo.length > UNDO_MOST) dk.undo.shift();
  dk.redo.length = 0;
}
function changed(what = "all") {
  if (what === "all") drawAll();
  else if (what === "slide") (drawStage(false), drawThumb(dk.at));
  schedule();
}
function undo(back = true) {
  const from = back ? dk.undo : dk.redo;
  const to = back ? dk.redo : dk.undo;
  const snap = from.pop();
  if (!snap) return talqava.ui.toast(back ? "Nothing to undo." : "Nothing to redo.");
  to.push({ text: writeDeck(dk.slides), at: dk.at });
  dk.slides = parseDeck(snap.text);
  dk.at = Math.min(snap.at, dk.slides.length - 1);
  dk.lastSnap = 0;
  changed();
}

// ---------- slides: adding, moving, removing ----------

function addSlide(layout = "content", after = dk.at) {
  before();
  const slide = { title: "", body: "", notes: "" };
  withMeta(slide, { layout }, layout === "two" ? "- \n!col\n- " : layout === "content" ? "- " : "");
  dk.slides.splice(after + 1, 0, slide);
  dk.at = after + 1;
  dk.picked.clear();
  changed();
  requestAnimationFrame(() => dk?.fields.title.focus());
}
function duplicateSlides() {
  before();
  const list = picked();
  const deck = deckOf(dk.slides);
  const copies = list.map((i) => ({ ...dk.slides[i] }));
  const at = Math.max(...list);
  dk.slides.splice(at + 1, 0, ...copies);
  putDeck(dk.slides, deck);
  dk.at = at + 1;
  dk.picked.clear();
  changed();
}
async function removeSlides() {
  const list = picked();
  if (list.length >= dk.slides.length) return banner("A deck keeps at least one slide.");
  before();
  const deck = deckOf(dk.slides);
  for (const i of [...list].sort((a, b) => b - a)) dk.slides.splice(i, 1);
  // The deck keeps its look when its first slide goes.
  putDeck(dk.slides, deck);
  dk.at = Math.min(Math.min(...list), dk.slides.length - 1);
  dk.picked.clear();
  changed();
  talqava.ui.toast(list.length === 1 ? "Slide removed. Undo brings it back." : `${list.length} slides removed. Undo brings them back.`);
}
/** Moves the chosen slides so they start at index `to`. */
function moveSlides(list, to) {
  const sorted = [...list].sort((a, b) => a - b);
  const deck = deckOf(dk.slides);
  before();
  const moving = sorted.map((i) => dk.slides[i]);
  const rest = dk.slides.filter((_, i) => !sorted.includes(i));
  const at = clamp(to - sorted.filter((i) => i < to).length, 0, rest.length);
  rest.splice(at, 0, ...moving);
  // The deck's look stays on whatever slide is now first.
  putDeck(rest, deck);
  dk.slides = rest;
  dk.at = at;
  dk.picked = new Set(moving.map((_, k) => at + k));
  if (dk.picked.size === 1) dk.picked.clear();
  changed();
}
const picked = () => (dk.picked.size ? [...dk.picked].sort((a, b) => a - b) : [dk.at]);
function go(i) {
  dk.at = clamp(i, 0, dk.slides.length - 1);
  drawAll();
}
function setLayout(layout) {
  before();
  for (const i of picked()) {
    const m = metaOf(dk.slides[i]);
    let text = m.text;
    if (layout === "two" && !/^\s*!col\s*$/m.test(text)) text = `${text}\n!col\n`;
    withMeta(dk.slides[i], { ...m, layout }, text);
  }
  changed();
}
function setBg(color) {
  before();
  for (const i of picked()) withMeta(dk.slides[i], { ...metaOf(dk.slides[i]), bg: color });
  changed();
}
function setTheme(theme) {
  setDeck("theme", theme === "plain" ? "" : theme);
}
/** Changes one of the whole deck's settings (kept on its first slide). */
function setDeck(key, value) {
  before();
  putDeck(dk.slides, { ...deckOf(dk.slides), [key]: value });
  changed();
}
/** Turns a setting of the chosen slides on or off: hidden, or building one point at a time. */
function toggleSlides(key) {
  before();
  const on = !picked().every((i) => metaOf(dk.slides[i])[key]);
  for (const i of picked()) withMeta(dk.slides[i], { ...metaOf(dk.slides[i]), [key]: on ? "on" : "" });
  changed();
  talqava.ui.toast(key === "hidden" ? (on ? "Hidden: skipped when presenting." : "Shown when presenting.") : on ? "Its points appear one at a time when presenting." : "Its points all show at once.");
}
/** Puts a picture from the computer into the library; resolves its library id, or null. */
function pickPicture(then) {
  const input = h("input", { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp,image/svg+xml" });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 15_000_000) return banner("That picture is larger than 15 MB. Make it smaller first.");
    const id = await act(async () => {
      const out = await talqava.library.upload(file, file.name, "Slides pictures");
      const list = await talqava.library.list();
      const found = list.files.find((f) => f.path === out.path) ?? list.files.find((f) => f.name === file.name);
      if (!found) throw new Error("The picture was added to your library, but could not be found again.");
      return found.id;
    }, "The picture is in your library, under Slides pictures.");
    if (id) then(id, file);
  });
  input.click();
}

// ---------- the editor ----------

function buildDeck() {
  document.body.classList.add("editing");
  const d = dk;
  d.statusEl = h("span", { class: "status", role: "status" }, "Saved");
  const title = h("input", { class: "title", value: d.page.title === "Untitled slides" ? "" : d.page.title, placeholder: "Untitled slides", maxlength: 120, "aria-label": "Name of the deck" });
  title.addEventListener("change", () => act(async () => (d.page.title = (await talqava.files.update(d.id, { title: title.value.trim() || "Untitled slides" })).title)));
  title.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), title.blur()));
  d.rail = h("div", { class: "rail", role: "listbox", "aria-label": "Slides", "aria-multiselectable": "true", tabindex: "0" });
  d.stage = h("div", { class: "stage" });
  d.canvas = h("div", { class: "canvas" });
  d.panelEl = h("aside", { class: "panel", "aria-label": "Side panel" });
  d.waitBtn = h("button", { class: "small waitbtn", onclick: () => openPanel("waiting") });
  const fields = (d.fields = {
    title: h("input", { class: "fieldtitle", placeholder: "Slide title", maxlength: 200, "aria-label": "Slide title" }),
    text: h("textarea", { class: "fieldtext", rows: 8, spellcheck: "true", "aria-label": "Words on the slide", placeholder: "Points, one on each line starting with “- ”. A line starting with ### is a small heading. | Tables | like | this |" }),
    notes: h("textarea", { class: "fieldnotes", rows: 3, "aria-label": "Speaker notes", placeholder: "What to say: only you see this, in the presenter view and the printed notes." }),
  });
  fields.title.addEventListener("input", () => (before(true), (cur().title = fields.title.value), changed("slide")));
  fields.text.addEventListener("input", () => (before(true), withMeta(cur(), metaOf(cur()), fields.text.value), changed("slide")));
  fields.notes.addEventListener("input", () => (before(true), (cur().notes = fields.notes.value), schedule()));
  fields.text.addEventListener("keydown", textKeys);
  d.canvas.addEventListener("click", (e) => {
    const t = e.target.closest("h1, h2, .num, .who");
    (t ? fields.title : fields.text).focus();
  });
  const sep = () => h("span", { class: "toolsep", "aria-hidden": "true" });
  const tool = (label, glyph, fn, extra = {}) => h("button", { class: `tool ${extra.class ?? ""}`, type: "button", title: label, "aria-label": label, onclick: fn }, glyph);
  const menuButton = (label, items, cls = "menubtn") => {
    const b = h("button", { class: cls, type: "button", "aria-haspopup": "menu", "aria-expanded": "false" }, label);
    b.addEventListener("click", () => (openMenu?.at === b ? closeMenu() : menu(b, items())));
    return b;
  };
  const layoutItems = (run) => Object.entries(LAYOUTS).map(([k, v]) => ({ label: v, on: run === setLayout ? layoutOf(cur(), dk.at) === k : undefined, run: () => run(k) }));
  const toolbar = h(
    "div",
    { class: "toolbar", role: "toolbar", "aria-label": "Slide tools" },
    tool(`Undo (${KEY}Z)`, "↶", () => undo(true)),
    tool(`Redo (${KEY}Y)`, "↷", () => undo(false)),
    sep(),
    menuButton("+ Slide ▾", () => layoutItems((k) => addSlide(k)), "menubtn strong"),
    menuButton("Layout ▾", () => layoutItems(setLayout)),
    menuButton("Theme ▾", () => Object.entries(THEMES).map(([k, t]) => ({ label: t.name, swatch: t.bg.startsWith("#") ? t.bg : t.accent, on: themeOf(dk.slides) === k, run: () => setTheme(k) }))),
    (() => {
      const b = h("button", { class: "tool", type: "button", title: "Background of this slide", "aria-label": "Background of this slide" }, "◧");
      b.addEventListener("click", () => colorMenu(b, metaOf(cur()).bg, (c) => setBg(c), "As the theme"));
      return b;
    })(),
    sep(),
    tool(`Bold (${KEY}B)`, h("b", {}, "B"), () => wrapText("**")),
    tool(`Italic (${KEY}I)`, h("i", {}, "I"), () => wrapText("*")),
    tool("Points", "•", () => linePrefix("- ")),
    tool("Numbered points", "1.", () => linePrefix("1. ")),
    tool("Small heading", "H", () => linePrefix("### ")),
    tool("Table", "▦", () => insertText("\n| | |\n| --- | --- |\n| | |\n")),
    tool("Picture", "🖼", () => insertPicture()),
    tool("Chart from a sheet", "📊", () => insertChart()),
    sep(),
    h("button", { class: "tool wide", type: "button", "aria-pressed": "false", onclick: () => toggleSorter(), title: "See every slide at once, to rearrange them" }, "Sorter"),
    tool("Find and replace", "⌕", () => openPanel("find")),
  );
  d.sorterBtn = toolbar.querySelector('[title^="See every slide"]');
  const menus = h(
    "nav",
    { class: "menus", "aria-label": "Menus" },
    menuButton("File", () => [
      { label: "New deck", run: () => newDeck() },
      { label: "Make a copy", run: () => copyDeck() },
      { label: "Rename", run: () => setTimeout(() => title.focus(), 0) },
      "-",
      { label: "Download as PowerPoint (.pptx)", run: () => exportPptx() },
      { label: "Download the words as text", run: () => act(() => talqava.ui.save(writeDeck(dk.slides), `${(dk.page.title || "Slides").replace(/[^\w .()-]+/g, " ").trim()}.txt`, "text/plain")) },
      { label: `Print or save as PDF (${KEY}P)`, run: () => printDeck() },
      "-",
      { label: "Who can see it, comments and history", run: () => openInOffice() },
      s.info.hasTeam && can("team.ask") ? { label: "Ask a teammate about this deck…", run: () => askTeam() } : null,
      "-",
      { label: "Remove this deck", run: () => removeFile(dk.id, dk.page.title) },
    ]),
    menuButton("Edit", () => [
      { label: "Undo", key: `${KEY}Z`, off: !dk.undo.length, run: () => undo(true) },
      { label: "Redo", key: `${KEY}Y`, off: !dk.redo.length, run: () => undo(false) },
      "-",
      { label: "Duplicate slide", key: `${KEY}D`, run: () => duplicateSlides() },
      { label: "Remove slide", key: "Delete", run: () => removeSlides() },
      { label: "Hide when presenting", on: picked().every((i) => metaOf(dk.slides[i]).hidden), run: () => toggleSlides("hidden") },
      { label: "Points one at a time", on: picked().every((i) => metaOf(dk.slides[i]).build), run: () => toggleSlides("build") },
      { label: "Move earlier", key: "Alt+↑", off: picked()[0] === 0, run: () => moveSlides(picked(), picked()[0] - 1) },
      { label: "Move later", key: "Alt+↓", off: picked().at(-1) === dk.slides.length - 1, run: () => moveSlides(picked(), picked().at(-1) + 2) },
      "-",
      { label: "Find and replace", key: `${KEY}F`, run: () => openPanel("find") },
    ]),
    menuButton("Insert", () => [
      ...Object.entries(LAYOUTS).map(([k, v]) => ({ label: `Slide: ${v}`, run: () => addSlide(k) })),
      "-",
      { label: "Picture…", run: () => insertPicture() },
      { label: "Chart from a sheet…", run: () => insertChart() },
      { label: "Table", run: () => insertText("\n| | |\n| --- | --- |\n| | |\n") },
      { label: "Column break (two columns)", run: () => (layoutOf(cur(), dk.at) === "two" ? insertText("\n!col\n") : setLayout("two")) },
    ]),
    menuButton("View", () => [
      { label: "Slides and words", on: dk.view === "edit", run: () => setView("edit") },
      { label: "Sorter", on: dk.view === "sort", run: () => setView("sort") },
      { label: "Outline: the whole deck as text", on: dk.view === "outline", run: () => setView("outline") },
      "-",
      { label: "Design", on: dk.panel === "design", run: () => openPanel("design") },
      { label: "Changes waiting for you", on: dk.panel === "waiting", run: () => openPanel("waiting") },
      { label: "Keyboard shortcuts", run: () => shortcuts() },
    ]),
  );
  fill(
    $app,
    h(
      "div",
      { class: "editor" },
      h(
        "header",
        { class: "top" },
        h("button", { class: "plain back", type: "button", onclick: () => closeDeck(), "aria-label": "Back to all decks" }, "‹ Slides"),
        h("div", { class: "titlebox" }, title, menus),
        h(
          "div",
          { class: "row topend" },
          d.statusEl,
          d.waitBtn,
          s.info.hasTeam && can("team.ask") ? h("button", { class: "small", onclick: () => askTeam() }, "Ask a teammate") : null,
          h("button", { class: "small", onclick: () => openInOffice(), title: "Who can see it, comments, attachments and earlier versions, in Office" }, "Share and history"),
          h("div", { class: "split" }, h("button", { class: "primary small", onclick: () => present(dk.at) }, "Present"), menuButton("▾", () => [{ label: "From the start", run: () => present(0) }, { label: "From this slide", run: () => present(dk.at) }, { label: "Presenter view", run: () => present(dk.at, true) }], "primary small splitmore")),
        ),
      ),
      toolbar,
      h("div", { class: "work" }, d.rail, d.stage, d.panelEl),
    ),
  );
  d.rail.addEventListener("keydown", railKeys);
  document.addEventListener("keydown", deckKeys);
}

function drawAll() {
  if (!dk) return;
  drawRail();
  drawStage(true);
  drawPanel();
  drawWait();
}
function drawWait() {
  const n = dk.suggestions.length;
  dk.waitBtn.hidden = !n;
  dk.waitBtn.textContent = `${n} ${n === 1 ? "change" : "changes"} waiting`;
}
/** A slide drawn small, at a given width. */
function mini(i, width, slides = dk.slides) {
  const box = h("div", { class: "mini", style: `width:${width}px;height:${(width * 9) / 16}px` });
  box.innerHTML = `<div class="scaler" style="transform:scale(${width / 960})">${slideHtml(slides[i], i, slides)}</div>`;
  hydrate(box);
  return box;
}
function drawThumb(i) {
  const old = dk.rail.querySelector(`[data-i="${i}"] .mini`);
  if (old) old.replaceWith(mini(i, 168));
}
function drawRail() {
  const d = dk;
  if (d.view === "sort") return drawSorter();
  fill(
    d.rail,
    d.slides.map((x, i) => {
      const m = metaOf(x);
      const b = h("div", { class: `thumb ${i === d.at ? "on" : ""} ${d.picked.has(i) ? "picked" : ""} ${m.hidden ? "hid" : ""}`, role: "option", "aria-selected": String(i === d.at || d.picked.has(i)), "aria-label": `Slide ${i + 1}: ${x.title || "untitled"}${m.hidden ? " (hidden)" : ""}`, draggable: "true", "data-i": i }, h("span", { class: "thumbno" }, String(i + 1)), mini(i, 168), marks(m));
      b.addEventListener("click", (e) => pickSlide(i, e));
      b.addEventListener("contextmenu", (e) => (e.preventDefault(), d.picked.has(i) || pickSlide(i, {}), slideMenu({ x: e.clientX, y: e.clientY })));
      dragParts(b, i);
      return b;
    }),
    h("button", { class: "addthumb", onclick: () => addSlide("content", d.slides.length - 1) }, "+ Slide"),
  );
  d.rail.querySelector(".thumb.on")?.scrollIntoView({ block: "nearest" });
}
/** The small marks on a slide's thumbnail: hidden, and building. */
const marks = (m) => (m.hidden || m.build ? h("span", { class: "thumbmarks" }, m.hidden ? h("span", { title: "Skipped when presenting" }, "Hidden") : null, m.build ? h("span", { title: "Its points appear one at a time" }, "Builds") : null) : null);
function pickSlide(i, e) {
  const d = dk;
  if (e.shiftKey) {
    const [a, b] = [Math.min(d.at, i), Math.max(d.at, i)];
    d.picked = new Set(Array.from({ length: b - a + 1 }, (_, k) => a + k));
  } else if (mod(e)) {
    if (!d.picked.size) d.picked.add(d.at);
    d.picked.has(i) ? d.picked.delete(i) : d.picked.add(i);
  } else d.picked.clear();
  d.at = i;
  drawAll();
  if (d.view === "edit") d.rail.focus({ preventScroll: true });
}
function dragParts(el, i) {
  el.addEventListener("dragstart", (e) => {
    if (!dk.picked.has(i)) dk.picked = new Set([i]);
    e.dataTransfer.setData("text/plain", "slides");
    e.dataTransfer.effectAllowed = "move";
  });
  el.addEventListener("dragover", (e) => {
    e.preventDefault();
    const r = el.getBoundingClientRect();
    const after = dk.view === "sort" ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
    el.classList.toggle("dropafter", after);
    el.classList.toggle("dropbefore", !after);
  });
  el.addEventListener("dragleave", () => el.classList.remove("dropafter", "dropbefore"));
  el.addEventListener("drop", (e) => {
    e.preventDefault();
    const after = el.classList.contains("dropafter");
    el.classList.remove("dropafter", "dropbefore");
    moveSlides([...dk.picked], i + (after ? 1 : 0));
  });
}
function drawSorter() {
  const d = dk;
  fill(
    d.stage,
    h(
      "div",
      { class: "sorter", role: "listbox", "aria-multiselectable": "true", "aria-label": "Every slide" },
      d.slides.map((x, i) => {
        const m = metaOf(x);
        const b = h("div", { class: `sortcard thumb ${i === d.at ? "on" : ""} ${d.picked.has(i) ? "picked" : ""} ${m.hidden ? "hid" : ""}`, role: "option", "aria-selected": String(i === d.at || d.picked.has(i)), draggable: "true", "data-i": i, tabindex: "-1" }, mini(i, 240), marks(m), h("span", { class: "sortno" }, `${i + 1}. ${x.title || "Untitled"}`));
        b.addEventListener("click", (e) => pickSlide(i, e));
        b.addEventListener("dblclick", () => ((d.at = i), toggleSorter()));
        b.addEventListener("contextmenu", (e) => (e.preventDefault(), d.picked.has(i) || pickSlide(i, {}), slideMenu({ x: e.clientX, y: e.clientY })));
        dragParts(b, i);
        return b;
      }),
    ),
    h("p", { class: "note small sorthelp" }, "Drag slides to rearrange them. Shift or ", KEY.replace("+", ""), " and click to pick several. Double-click one to change it."),
  );
  fill(d.rail);
}
function toggleSorter() {
  setView(dk.view === "sort" ? "edit" : "sort");
}
/** edit: one slide at a time; sort: every slide, to rearrange; outline: the whole deck as text. */
function setView(view) {
  dk.view = view;
  document.body.classList.toggle("sorting", view === "sort");
  dk.sorterBtn.setAttribute("aria-pressed", String(view === "sort"));
  drawAll();
}
/** The whole deck as text, changed in one go: slides between lines of three dashes. */
function drawOutline() {
  const d = dk;
  const text = writeDeck(d.slides);
  const had = d.stage.querySelector("textarea.outline");
  if (had) {
    if (document.activeElement !== had && had.value !== text) had.value = text;
    return;
  }
  const ta = h("textarea", { class: "outline", spellcheck: "true", "aria-label": "The whole deck as text" });
  ta.value = text;
  let timer = 0;
  ta.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!dk || dk.view !== "outline") return;
      before(true);
      dk.slides = parseDeck(ta.value);
      dk.at = Math.min(dk.at, dk.slides.length - 1);
      drawRail();
      schedule();
    }, 400);
  });
  ta.addEventListener("keydown", textKeys);
  fill(d.stage, h("div", { class: "outlinebox" }, h("p", { class: "note small" }, "The whole deck as text. Each slide starts with “# Title”, slides are split by a line of three dashes (---), “Notes:” starts what you say, and lines starting with ! are the slide's settings."), ta));
}
function slideMenu(at) {
  const n = picked().length;
  menu(at, [
    { label: "New slide after", run: () => addSlide("content") },
    { label: n > 1 ? `Duplicate ${n} slides` : "Duplicate", run: () => duplicateSlides() },
    { label: n > 1 ? `Remove ${n} slides` : "Remove", run: () => removeSlides() },
    { label: "Hide when presenting", on: picked().every((i) => metaOf(dk.slides[i]).hidden), run: () => toggleSlides("hidden") },
    { label: "Points one at a time", on: picked().every((i) => metaOf(dk.slides[i]).build), run: () => toggleSlides("build") },
    "-",
    { head: "Layout" },
    ...Object.entries(LAYOUTS).map(([k, v]) => ({ label: v, run: () => setLayout(k) })),
    "-",
    { label: "Present from here", run: () => present(picked()[0]) },
  ]);
}
function drawStage(fieldsToo) {
  const d = dk;
  if (d.view === "sort") return;
  if (d.view === "outline") return drawOutline();
  const x = cur();
  const m = metaOf(x);
  if (!d.stage.contains(d.canvas)) {
    fill(
      d.stage,
      h("div", { class: "canvaswrap" }, d.canvas),
      h(
        "div",
        { class: "fields" },
        h("label", {}, "Title", d.fields.title),
        h("label", {}, "Words on the slide", d.fields.text),
        h("label", {}, "Speaker notes", d.fields.notes),
        (d.layoutNote = h("p", { class: "note small" })),
      ),
    );
    new ResizeObserver(() => dk && fitCanvas()).observe(d.stage);
  }
  d.canvas.innerHTML = `<div class="scaler">${slideHtml(x, d.at, d.slides, { edit: true })}</div>`;
  hydrate(d.canvas);
  fitCanvas();
  if (fieldsToo) {
    d.fields.title.value = x.title;
    d.fields.text.value = m.text;
    d.fields.notes.value = x.notes;
  }
  const layout = layoutOf(x, d.at);
  d.layoutNote.textContent = { two: "Two columns: the second column starts at a line that says !col.", quote: "A quote: the words are the quote, the title is who said it.", big: "A big number: the title is the number, the words say what it means.", image: "A picture slide: add a picture with the 🖼 button.", title: "A title slide: the words under the title are its subtitle." }[layout] ?? "";
}
function fitCanvas() {
  const d = dk;
  const wrap = d.canvas.parentElement;
  if (!wrap) return;
  const w = Math.min(wrap.clientWidth, ((d.stage.clientHeight * 0.58) * 16) / 9, 1100);
  d.canvas.style.width = `${w}px`;
  d.canvas.style.height = `${(w * 9) / 16}px`;
  const sc = d.canvas.querySelector(".scaler");
  if (sc) sc.style.transform = `scale(${w / 960})`;
}

// ---------- typing helpers ----------

function textKeys(e) {
  if (mod(e) && e.key.toLowerCase() === "b") return e.preventDefault(), wrapText("**");
  if (mod(e) && e.key.toLowerCase() === "i") return e.preventDefault(), wrapText("*");
  // Tab moves a point in, Shift+Tab out.
  if (e.key === "Tab" && !e.altKey) {
    const t = e.target;
    const start = t.value.lastIndexOf("\n", t.selectionStart - 1) + 1;
    const line = t.value.slice(start, t.value.indexOf("\n", start) < 0 ? undefined : t.value.indexOf("\n", start));
    if (!/^\s*([-*+]|\d+[.)])\s/.test(line)) return;
    e.preventDefault();
    const pos = t.selectionStart;
    if (e.shiftKey) {
      if (!line.startsWith("  ")) return;
      t.setRangeText("", start, start + 2, "end");
      t.setSelectionRange(pos - 2, pos - 2);
    } else {
      t.setRangeText("  ", start, start, "end");
      t.setSelectionRange(pos + 2, pos + 2);
    }
    t.dispatchEvent(new Event("input"));
  }
  // Enter on a point starts the next one.
  if (e.key === "Enter" && !e.shiftKey) {
    const t = e.target;
    const start = t.value.lastIndexOf("\n", t.selectionStart - 1) + 1;
    const line = t.value.slice(start, t.selectionStart);
    const m = /^(\s*)([-*+]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (!m) return;
    e.preventDefault();
    if (!m[4].trim()) {
      t.setRangeText("", start, t.selectionStart, "end");
    } else {
      const next = m[3] ? `${Number(m[3]) + 1}.` : m[2];
      t.setRangeText(`\n${m[1]}${next} `, t.selectionStart, t.selectionEnd, "end");
    }
    t.dispatchEvent(new Event("input"));
  }
}
function wrapText(mark) {
  const t = dk.fields.text;
  if (document.activeElement === dk.fields.title) return;
  const [a, b] = [t.selectionStart, t.selectionEnd];
  const inside = t.value.slice(a, b) || "words";
  t.setRangeText(`${mark}${inside}${mark}`, a, b, "select");
  t.setSelectionRange(a + mark.length, a + mark.length + inside.length);
  t.focus();
  t.dispatchEvent(new Event("input"));
}
function linePrefix(prefix) {
  const t = dk.fields.text;
  const a = t.value.lastIndexOf("\n", t.selectionStart - 1) + 1;
  const endAt = t.value.indexOf("\n", t.selectionEnd);
  const b = endAt < 0 ? t.value.length : endAt;
  const lines = t.value.slice(a, b).split("\n");
  const all = lines.every((l) => l.startsWith(prefix));
  const out = lines.map((l, k) => (all ? l.slice(prefix.length) : `${prefix === "1. " ? `${k + 1}. ` : prefix}${l.replace(/^(\s*)([-*+]|\d+[.)]|#{3,6})\s+/, "$1")}`)).join("\n");
  t.setRangeText(out, a, b, "end");
  t.focus();
  t.dispatchEvent(new Event("input"));
}
function insertText(text) {
  const t = dk.fields.text;
  t.setRangeText(text, t.selectionStart, t.selectionEnd, "end");
  t.focus();
  t.dispatchEvent(new Event("input"));
}
function insertPicture() {
  pickPicture((id, file) => {
    if (!metaOf(cur()).text.trim() && layoutOf(cur(), dk.at) === "content") setLayout("image");
    insertText(`\n!image library:${id} ${file.name.replace(/\.\w+$/, "")}\n`);
  });
}
async function insertChart() {
  const sheetSel = h("select", { "aria-label": "Sheet" });
  const chartSel = h("select", { "aria-label": "Chart" });
  const note = h("p", { class: "note small" }, "Loading your sheets…");
  const preview = h("div", { class: "chartpreview" });
  const loadCharts = async () => {
    fill(chartSel);
    preview.innerHTML = "";
    if (!sheetSel.value) return;
    try {
      const { file } = await sheetFile(sheetSel.value);
      const charts = file.sheets.flatMap((sh) => sh.charts);
      fill(chartSel, charts.map((ch) => h("option", { value: ch.title ?? "" }, ch.title || "Chart")));
      note.textContent = charts.length ? "The chart on the slide always shows the sheet as it is now." : "That sheet has no chart yet. Open it in Sheets, select some numbers and add a chart.";
      if (charts.length) showChart();
    } catch (err) {
      note.textContent = err.message;
    }
  };
  const showChart = () => slideChartSvg(sheetSel.value, chartSel.value, 480, 260).then((x) => (preview.innerHTML = x.svg)).catch(() => (preview.innerHTML = ""));
  sheetSel.addEventListener("change", loadCharts);
  chartSel.addEventListener("change", showChart);
  const p = dialog("Chart from a sheet", h("div", { class: "form" }, h("label", {}, "Sheet", sheetSel), h("label", {}, "Chart", chartSel), preview, note), ["Add to the slide", () => (sheetSel.value && chartSel.options.length ? `!chart ${sheetSel.value} ${chartSel.value}`.trim() : null)]);
  try {
    const sheets = (await talqava.files.list("sheet")).files.filter((f) => f.kind === "sheet");
    fill(sheetSel, sheets.map((f) => h("option", { value: f.id }, f.title)));
    if (!sheets.length) note.textContent = "You have no sheets yet. Make one in Sheets, with a chart in it.";
    else await loadCharts();
  } catch (err) {
    note.textContent = err.message;
  }
  const line = await p;
  if (line) insertText(`\n${line}\n`);
}

// ---------- keys ----------

const typing = (el) => el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
function deckKeys(e) {
  if (!dk || document.querySelector("dialog[open]") || dk.presenting) return;
  const m = mod(e);
  const k = e.key.toLowerCase();
  if (m && k === "p") return e.preventDefault(), printDeck();
  if (m && k === "f") return e.preventDefault(), openPanel("find");
  if (m && k === "s") return e.preventDefault(), save(), talqava.ui.toast("Saved.");
  if (e.key === "F5" || (m && e.key === "Enter")) return e.preventDefault(), present(e.shiftKey ? dk.at : 0);
  if (typing(document.activeElement)) return;
  if (m && k === "z") return e.preventDefault(), undo(!e.shiftKey);
  if (m && k === "y") return e.preventDefault(), undo(false);
  if (m && k === "d") return e.preventDefault(), duplicateSlides();
  if (m && k === "a" && (dk.view === "sort" || document.activeElement === dk.rail)) return e.preventDefault(), (dk.picked = new Set(dk.slides.map((_, i) => i))), drawAll();
  if (dk.view === "sort") railKeys(e);
}
function railKeys(e) {
  if (e.target !== dk.rail && dk.view !== "sort") return;
  const step = dk.view === "sort" && (e.key === "ArrowUp" || e.key === "ArrowDown") ? Math.max(1, Math.floor((dk.stage.clientWidth - 40) / 260)) : 1;
  const dir = { ArrowUp: -step, ArrowLeft: -1, ArrowDown: step, ArrowRight: 1 }[e.key];
  if (dir && e.altKey) return e.preventDefault(), moveSlides(picked(), dir < 0 ? picked()[0] - 1 : picked().at(-1) + 2);
  if (dir && (dk.view === "sort" || e.key === "ArrowUp" || e.key === "ArrowDown")) {
    e.preventDefault();
    const to = clamp(dk.at + dir, 0, dk.slides.length - 1);
    if (e.shiftKey) {
      if (!dk.picked.size) dk.picked.add(dk.at);
      dk.picked.add(to);
    } else dk.picked.clear();
    return go(to);
  }
  if (e.key === "Delete" || e.key === "Backspace") return e.preventDefault(), removeSlides();
  if (e.key === "Enter") return e.preventDefault(), dk.view === "sort" ? toggleSorter() : dk.fields.title.focus();
  if (e.key === "Home") return e.preventDefault(), go(0);
  if (e.key === "End") return e.preventDefault(), go(dk.slides.length - 1);
}
function shortcuts() {
  const rows = [
    ["F5", "Present from the start (Shift+F5: from this slide)"],
    [`${KEY}D`, "Duplicate the slide"],
    ["Delete", "Remove the slide (in the list of slides)"],
    ["Alt+↑, Alt+↓", "Move the slide"],
    [`${KEY}B, ${KEY}I`, "Bold, italic"],
    ["Tab, Shift+Tab", "Move a point in or out"],
    [`${KEY}Z, ${KEY}Y`, "Undo, redo"],
    [`${KEY}F`, "Find and replace"],
    [`${KEY}P`, "Print or save as PDF"],
    ["While presenting", "→ or Space: next · ←: back · a number and Enter: that slide · O: every slide · B: black · W: white · P: presenter view · Esc: stop"],
  ];
  dialog("Keyboard shortcuts", h("table", { class: "keystable" }, h("tbody", {}, rows.map(([k, w]) => h("tr", {}, h("td", {}, h("kbd", {}, k)), h("td", {}, w))))), [null]);
}

// ---------- the side panel ----------

function openPanel(name) {
  dk.panel = dk.panel === name ? null : name;
  drawPanel();
  requestAnimationFrame(() => {
    fitCanvas();
    if (name === "find" && dk.panel) dk.panelEl.querySelector("input")?.focus();
  });
}
function drawPanel() {
  const p = dk.panelEl;
  p.hidden = !dk.panel;
  if (!dk.panel) return;
  const body = { design: designPanel, waiting: waitingPanel, find: findPanel }[dk.panel]();
  fill(p, h("div", { class: "panelhead" }, h("h2", {}, { design: "Design", waiting: "Changes waiting for you", find: "Find and replace" }[dk.panel]), h("button", { class: "plain", "aria-label": "Close the panel", onclick: () => ((dk.panel = null), drawPanel(), fitCanvas()) }, "×")), body);
}
function designPanel() {
  const x = cur();
  const m = metaOf(x);
  const layout = layoutOf(x, dk.at);
  const theme = themeOf(dk.slides);
  const sample = { title: "Title", body: "", notes: "" };
  return h(
    "div",
    { class: "panelbody" },
    h("div", { class: "label" }, picked().length > 1 ? `Layout of ${picked().length} slides` : "Layout of this slide"),
    h(
      "div",
      { class: "layoutgrid" },
      Object.entries(LAYOUTS).map(([k, v]) => {
        const demo = { ...sample, title: k === "big" ? "42" : k === "quote" ? "Someone" : "Title" };
        withMeta(demo, { layout: k, theme }, { title: "Subtitle", section: "", content: "- A point\n- Another", two: "- One\n!col\n- Two", quote: "Words worth repeating", big: "what it means", image: "", blank: "Anything" }[k]);
        const b = h("button", { class: `layoutcard ${layout === k ? "on" : ""}`, "aria-pressed": String(layout === k), onclick: () => setLayout(k) }, h("span", { class: "layoutpic" }), h("span", {}, v));
        b.querySelector(".layoutpic").innerHTML = `<div class="scaler" style="transform:scale(${132 / 960})">${slideHtml(demo, 1, [{ title: "", body: theme !== "plain" ? `!theme ${theme}` : "", notes: "" }, demo])}</div>`;
        return b;
      }),
    ),
    h("div", { class: "label" }, "Background"),
    h("div", { class: "row wrap" }, h("button", { class: `small ${m.bg ? "" : "on"}`, onclick: () => setBg("") }, "As the theme"), SWATCHES.slice(0, 12).map((c) => h("button", { class: `swatchbtn ${m.bg === c ? "on" : ""}`, style: `background:${c}`, "aria-label": `Background ${c}`, onclick: () => setBg(c) })), h("input", { type: "color", value: goodColor(m.bg) ? m.bg : "#ffffff", "aria-label": "Another background colour", onchange: (e) => setBg(e.target.value) })),
    h("div", { class: "row wrap" }, h("button", { class: `small ${/^library:/.test(m.bg) ? "on" : ""}`, onclick: () => pickPicture((id) => setBg(`library:${id}`)) }, /^library:/.test(m.bg) ? "Another picture…" : "A picture…"), h("span", { class: "note small" }, "A picture fills the slide, darkened so words stay easy to read.")),
    h("div", { class: "label" }, picked().length > 1 ? `These ${picked().length} slides` : "This slide"),
    h("label", { class: "check" }, h("input", { type: "checkbox", checked: picked().every((i) => metaOf(dk.slides[i]).hidden), onchange: () => toggleSlides("hidden") }), "Hide when presenting"),
    h("label", { class: "check" }, h("input", { type: "checkbox", checked: picked().every((i) => metaOf(dk.slides[i]).build), onchange: () => toggleSlides("build") }), "Points appear one at a time"),
    h("div", { class: "label" }, "Theme of the whole deck"),
    h(
      "div",
      { class: "themegrid" },
      Object.entries(THEMES).map(([k, t]) =>
        h("button", { class: `themecard ${theme === k ? "on" : ""}`, "aria-pressed": String(theme === k), onclick: () => setTheme(k), style: `background:${t.bg};color:${t.text}` }, h("span", { class: "themebar", style: `background:${t.accent}` }), h("b", { class: `f-${t.font}` }, t.name)),
      ),
    ),
    deckSettings(),
  );
}
/** The whole deck's own accent colour and font, how slides change, and what goes at the foot of each. */
function deckSettings() {
  const deck = deckOf(dk.slides);
  const { theme } = lookOf(dk.slides);
  const choose = (label, list, value, key, first) => {
    const sel = h("select", { "aria-label": label }, first ? h("option", { value: "" }, first) : null, Object.entries(list).map(([k, v]) => h("option", { value: k, selected: value === k }, v)));
    sel.addEventListener("change", () => setDeck(key, sel.value));
    return h("label", {}, label, sel);
  };
  const footer = h("input", { value: deck.footer, maxlength: 120, placeholder: "e.g. Acme Bakery, spring 2026", "aria-label": "Footer" });
  footer.addEventListener("change", () => setDeck("footer", footer.value.trim()));
  return h(
    "div",
    { class: "form decksettings" },
    h("label", {}, "Accent colour", h("span", { class: "row" }, h("input", { type: "color", value: theme.accent, "aria-label": "Accent colour", onchange: (e) => setDeck("accent", e.target.value) }), deck.accent ? h("button", { class: "small", onclick: () => setDeck("accent", "") }, "As the theme") : h("span", { class: "note small" }, "As the theme"))),
    choose("Font", FONTS, deck.font, "font", "As the theme"),
    choose("Between slides", TRANSITIONS, deck.transition || "none", "transition"),
    h("label", {}, "Footer", footer),
    h("label", { class: "check" }, h("input", { type: "checkbox", checked: Boolean(deck.numbers), onchange: (e) => setDeck("numbers", e.target.checked ? "on" : "") }), "Slide numbers"),
    h("label", { class: "check" }, h("input", { type: "checkbox", checked: Boolean(deck.date), onchange: (e) => setDeck("date", e.target.checked ? "on" : "") }), "Today's date"),
    h("p", { class: "note small" }, "The footer, numbers and date show on every slide but the first."),
  );
}
function waitingPanel() {
  if (!dk.suggestions.length) return h("p", { class: "note" }, "Nothing is waiting. When a teammate suggests a change to this deck, it shows here.");
  return h(
    "div",
    { class: "panelbody" },
    dk.suggestions.map((g) => {
      const next = parseDeck(g.markdown);
      const changes = [];
      const n = Math.max(next.length, dk.slides.length);
      for (let i = 0; i < n; i++) {
        const a = dk.slides[i];
        const b = next[i];
        if (!a) changes.push(`Slide ${i + 1} is new: ${b.title || "untitled"}`);
        else if (!b) changes.push(`Slide ${i + 1} goes: ${a.title || "untitled"}`);
        else if (a.title !== b.title || a.body !== b.body || a.notes !== b.notes) changes.push(`Slide ${i + 1} changes${a.title !== b.title ? `: “${a.title}” → “${b.title}”` : `: ${b.title || "untitled"}`}`);
      }
      return h(
        "div",
        { class: "card form" },
        h("div", {}, h("b", {}, g.author), g.note ? h("span", { class: "note" }, `: ${g.note}`) : null),
        h("div", { class: "note small" }, `${day(g.createdAt)} · ${next.length} slides (now ${dk.slides.length})${g.stale ? " · made on an older version" : ""}`),
        h("ul", { class: "changes" }, changes.slice(0, 20).map((c) => h("li", {}, c))),
        changes.length > 20 ? h("p", { class: "note small" }, `and ${changes.length - 20} more`) : null,
        h("div", { class: "row wrap" }, h("button", { class: "small", onclick: () => present(0, false, next) }, "Look at them"), h("button", { class: "small primary", onclick: () => decide(g, "accept") }, "Accept"), h("button", { class: "small", onclick: () => decide(g, "decline") }, "Decline")),
      );
    }),
  );
}
async function decide(g, decision) {
  const id = dk.id;
  await flush();
  try {
    await talqava.files.decide(g.id, decision);
  } catch (err) {
    if (decision !== "accept" || !(await talqava.ui.confirm("Use the teammate's version?", `${err.message} If you accept anyway, their version of the deck replaces yours, and yours stays in the file's history.`, "Use their version"))) return banner(err.message);
    if ((await act(() => talqava.files.decide(g.id, decision, true))) === null) return;
  }
  talqava.ui.toast(decision === "accept" ? "Accepted." : "Declined.");
  const at = dk.at;
  await openDeck(id);
  if (dk) go(Math.min(at, dk.slides.length - 1));
}
function findPanel() {
  const f = (dk.find ??= { q: "", with: "", caseful: false });
  const q = h("input", { value: f.q, placeholder: "Find", "aria-label": "Find" });
  const rep = h("input", { value: f.with, placeholder: "Replace with", "aria-label": "Replace with" });
  const hits = h("div", { class: "hits" });
  const re = () => new RegExp(f.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), f.caseful ? "g" : "gi");
  const list = () =>
    f.q
      ? dk.slides.flatMap((x, i) =>
          ["title", "body", "notes"].flatMap((key) => {
            const text = key === "body" ? metaOf(x).text : x[key];
            return re().test(text) ? [{ i, key, text }] : [];
          }),
        )
      : [];
  const show = () => {
    const found = list();
    fill(hits, f.q ? h("p", { class: "note small" }, found.length ? `Found on ${count(new Set(found.map((x) => x.i)).size, "slide", "slides")}` : "Nothing found.") : null, found.slice(0, 200).map((x) => h("button", { class: "plain hit", onclick: () => go(x.i) }, h("b", {}, `${x.i + 1}`), h("span", { class: "note" }, `${{ title: "Title", body: "Words", notes: "Notes" }[x.key]}: ${x.text.replace(/\s+/g, " ").slice(0, 60)}`))));
  };
  q.addEventListener("input", () => ((f.q = q.value), show()));
  rep.addEventListener("input", () => (f.with = rep.value));
  const replaceAll = () => {
    const found = list();
    if (!found.length) return;
    before();
    for (const x of dk.slides) {
      x.title = x.title.replace(re(), () => f.with);
      withMeta(x, metaOf(x), metaOf(x).text.replace(re(), () => f.with));
      x.notes = x.notes.replace(re(), () => f.with);
    }
    changed();
    talqava.ui.toast(`Replaced on ${count(new Set(found.map((x) => x.i)).size, "slide", "slides")}.`);
  };
  show();
  return h("div", { class: "panelbody" }, h("div", { class: "form" }, q, rep, h("label", { class: "check" }, h("input", { type: "checkbox", checked: f.caseful, onchange: (e) => ((f.caseful = e.target.checked), show()) }), "Match capitals"), h("button", { class: "small", onclick: replaceAll }, "Replace all")), hits);
}

// ---------- the file ----------

async function exportPptx() {
  await flush();
  const hasPics = dk.slides.some((x) => /^!(image|chart)\b/m.test(x.body));
  await act(() => talqava.files.exportOffice(dk.id, "pptx"));
  if (hasPics) talqava.ui.toast("Pictures and charts are marked in words in the PowerPoint file. Print to PDF to keep them.");
}
async function openInOffice() {
  await flush();
  talqava.ui.openFile(dk.id);
}
async function askTeam() {
  await flush();
  act(() => talqava.team.ask({ name: `Slides: ${dk.page.title}`.slice(0, 80), text: `Work on the slides “${dk.page.title}” (page ${dk.id}). Read them with the workspace tool, then suggest the whole new text with action "suggest": slides separated by lines of three dashes, each "# Title", a few short points, and "Notes:" for the presenter. Keep lines that start with ! as they are.\n\nWhat to do: ` }));
}
async function copyDeck() {
  await flush();
  const out = await act(() => talqava.files.add({ kind: "deck", title: `${dk.page.title} copy`.slice(0, 120), markdown: writeDeck(dk.slides) }), "Made a copy.");
  if (out) openDeck(out.id);
}
async function printDeck() {
  const kind = h("select", { "aria-label": "What to print" }, h("option", { value: "slides" }, "Slides, one on each page"), h("option", { value: "handout" }, "Handouts: three slides on a page, with room to write"), h("option", { value: "notes" }, "Speaker notes: each slide with its notes"));
  const numbers = h("input", { type: "checkbox", checked: true });
  const hidden = h("input", { type: "checkbox" });
  const out = await dialog("Print or save as PDF", h("div", { class: "form" }, h("label", {}, "Print", kind), h("label", { class: "check" }, numbers, "Slide numbers"), dk.slides.some((x) => metaOf(x).hidden) ? h("label", { class: "check" }, hidden, "Hidden slides too") : null, h("p", { class: "note small" }, "To keep a PDF, choose “Save as PDF” in the print box.")), ["Print", () => ({ kind: kind.value, numbers: numbers.checked, hidden: hidden.checked })]);
  if (!out) return;
  talqava.ui.toast("Getting the slides ready to print…");
  const faces = [];
  const which = dk.slides.map((x, i) => i).filter((i) => out.hidden || !metaOf(dk.slides[i]).hidden);
  for (const i of which) faces.push(await slideHtmlInline(dk.slides[i], i, dk.slides, { number: out.numbers }));
  const shrink = (w) => `<div class="pslide" style="width:${w}px;height:${(w * 9) / 16}px"><div style="transform:scale(${w / 960});transform-origin:0 0">FACE</div></div>`;
  let body = "";
  if (out.kind === "slides") body = faces.map((f) => `<section class="page">${shrink(1000).replace("FACE", f)}</section>`).join("");
  else if (out.kind === "handout") {
    for (let i = 0; i < faces.length; i += 3) body += `<section class="page handout">${faces.slice(i, i + 3).map((f) => `<div class="hrow">${shrink(330).replace("FACE", f)}<div class="lines"></div></div>`).join("")}</section>`;
  } else body = faces.map((f, k) => `<section class="page notespage">${shrink(640).replace("FACE", f)}<div class="pnotes"><b>${which[k] + 1}.</b> ${md(dk.slides[which[k]].notes || "")}</div></section>`).join("");
  const css = `@page{size:${out.kind === "slides" ? "landscape" : "portrait"};margin:10mm}body{margin:0;font:12pt/1.4 -apple-system,"Segoe UI",system-ui,sans-serif;color:#111}.page{break-after:page;display:flex;flex-direction:column;align-items:center;gap:8mm}.page:last-child{break-after:auto}.pslide{overflow:hidden;border:1px solid #ccc}.hrow{display:flex;gap:6mm;align-items:flex-start;width:100%}.lines{flex:1;height:186px;background:repeating-linear-gradient(transparent 0 27px,#bbb 27px 28px)}.pnotes{width:640px;font-size:12pt}${SLIDE_CSS}`;
  act(() => talqava.ui.print(`<style>${css}</style>${body}`, dk.page.title));
}

// ---------- presenting ----------

/** Shows the deck one slide at a time, filling the screen. With `presenter`, the presenter view: the slide, the next
 * one, the notes and a clock. `slides` lets a suggested deck be looked at without accepting it. Hidden slides are
 * skipped, a building slide shows its points one at a time, and O shows every slide to jump to. */
function present(from = 0, presenter = false, slides = dk.slides) {
  closeMenu();
  const shown = slides.map((x, i) => i).filter((i) => !metaOf(slides[i]).hidden);
  const order = shown.length ? shown : slides.map((x, i) => i);
  const start = order.find((i) => i >= from) ?? order.at(-1);
  const transition = TRANSITIONS[deckOf(slides).transition] ? deckOf(slides).transition : "none";
  const st = { pos: order.indexOf(start), step: 0, presenter, blank: "", typed: "", grid: false, moved: 0, started: Date.now(), paused: 0, pausedAt: 0 };
  const at = () => order[st.pos];
  const steps = (i) => buildSteps(slides[i]);
  dk.presenting = true;
  const box = h("div", { class: "present", tabindex: "0", role: "dialog", "aria-label": "Presenting" });
  const live = h("div", { class: "sr", "aria-live": "polite" });
  let tick = 0;
  const elapsed = () => {
    const ms = (st.pausedAt || Date.now()) - st.started - st.paused;
    const sec = Math.floor(ms / 1000);
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  };
  const big = (i, cls = "", step) => {
    const el = h("div", { class: `pface ${cls}` });
    el.innerHTML = i != null && i < slides.length ? `<div class="scaler">${slideHtml(slides[i], i, slides, { step })}</div>` : '<div class="theend">The end</div>';
    hydrate(el);
    return el;
  };
  const fit = () =>
    box.querySelectorAll(".pface").forEach((el) => {
      const sc = el.querySelector(".scaler");
      if (!sc) return;
      const w = Math.min(el.clientWidth, (el.clientHeight * 16) / 9);
      sc.style.transform = `scale(${w / 960})`;
      sc.style.left = `${(el.clientWidth - w) / 2}px`;
      sc.style.top = `${(el.clientHeight - (w * 9) / 16) / 2}px`;
    });
  const stop = (e) => e.stopPropagation();
  const draw = () => {
    const i = at();
    const building = steps(i);
    const bar = h(
      "div",
      { class: "pbar" },
      h("button", { onclick: (e) => (stop(e), step(-1)), "aria-label": "Back" }, "←"),
      h("span", {}, `${st.pos + 1} / ${order.length}${building ? ` · ${st.step} of ${building}` : ""}`),
      h("button", { onclick: (e) => (stop(e), step(1)), "aria-label": "Next" }, "→"),
      h("button", { onclick: (e) => (stop(e), (st.grid = !st.grid), draw()) }, "Every slide (O)"),
      h("button", { onclick: (e) => (stop(e), (st.presenter = !st.presenter), draw()) }, st.presenter ? "Audience view" : "Presenter view"),
      h("button", { onclick: (e) => (stop(e), leave()) }, "Stop (Esc)"),
    );
    if (st.grid) {
      fill(
        box,
        h(
          "div",
          { class: "pgrid" },
          h("p", { class: "pgridhead" }, "Pick a slide, or press Esc to go back"),
          h(
            "div",
            { class: "pgridlist" },
            order.map((k, n) => {
              const b = h("button", { class: `pgridcard ${n === st.pos ? "on" : ""}`, "aria-label": `Slide ${k + 1}: ${slides[k].title || "untitled"}`, onclick: (e) => (stop(e), (st.pos = n), (st.step = 0), (st.grid = false), (st.moved = 1), draw()) }, mini(k, 220, slides), h("span", {}, `${k + 1}. ${slides[k].title || "Untitled"}`));
              return b;
            }),
          ),
        ),
        bar,
      );
      requestAnimationFrame(() => box.querySelector(".pgridcard.on")?.focus());
      return;
    }
    if (st.presenter) {
      const next = st.step < building ? i : order[st.pos + 1];
      fill(
        box,
        h(
          "div",
          { class: "presenter" },
          h("div", { class: "pmain" }, big(i, "", st.step)),
          h(
            "div",
            { class: "pside" },
            h("div", { class: "pclock" }, h("b", { class: "ptime" }, elapsed()), h("button", { class: "small", onclick: (e) => (stop(e), st.pausedAt ? ((st.paused += Date.now() - st.pausedAt), (st.pausedAt = 0)) : (st.pausedAt = Date.now()), draw()) }, st.pausedAt ? "Go on" : "Pause"), h("button", { class: "small", onclick: (e) => (stop(e), (st.started = Date.now()), (st.paused = 0), (st.pausedAt = st.pausedAt ? Date.now() : 0), draw()) }, "Start again"), h("span", { class: "pnow" }, new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))),
            h("div", { class: "label" }, next === i ? "Next: the next point" : "Next"),
            h("div", { class: "pnext" }, big(next, "", next === i ? st.step + 1 : 0)),
            h("div", { class: "label" }, "Notes"),
            h("div", { class: "pnotes" }, slides[i].notes ? (() => ((n) => ((n.innerHTML = md(slides[i].notes)), n))(h("div")))() : h("p", { class: "note" }, "No notes for this slide.")),
          ),
        ),
        bar,
      );
    } else fill(box, big(i, `full ${st.moved && transition !== "none" ? `tr-${transition}${st.moved < 0 ? " back" : ""}` : ""}`, st.step), st.blank ? h("div", { class: `pblank ${st.blank}` }) : null, bar, live);
    st.moved = 0;
    // Keys keep working after a button that was pressed is drawn again.
    if (box.isConnected && !box.contains(document.activeElement)) box.focus({ preventScroll: true });
    live.textContent = `Slide ${i + 1} of ${slides.length}: ${slides[i].title}`;
    requestAnimationFrame(fit);
  };
  /** Forward shows the next point of a building slide first; back goes to the slide before, all shown. */
  const step = (by) => {
    st.blank = "";
    if (by === 1 && st.step < steps(at())) return st.step++, draw();
    if (by === -1 && st.step > 0) return st.step--, draw();
    const pos = clamp(st.pos + by, 0, order.length - 1);
    if (pos === st.pos) return draw();
    st.moved = pos > st.pos ? 1 : -1;
    st.pos = pos;
    st.step = by < 0 ? steps(at()) : 0;
    draw();
  };
  const jump = (pos) => {
    st.moved = pos === st.pos ? 0 : pos > st.pos ? 1 : -1;
    st.pos = clamp(pos, 0, order.length - 1);
    st.step = 0;
    draw();
  };
  const leave = () => {
    clearInterval(tick);
    window.removeEventListener("resize", fit);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    box.remove();
    if (dk) {
      dk.presenting = false;
      if (slides === dk.slides) go(at());
    }
  };
  box.addEventListener("keydown", (e) => {
    const k = e.key;
    if (st.grid) {
      if (k === "Escape" || k === "o" || k === "O") return e.preventDefault(), (st.grid = false), draw();
      const cards = [...box.querySelectorAll(".pgridcard")];
      const n = cards.indexOf(document.activeElement);
      const across = Math.max(1, Math.round(box.querySelector(".pgridlist").clientWidth / 240));
      const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: across, ArrowUp: -across }[k];
      if (by) return e.preventDefault(), cards[clamp(n + by, 0, cards.length - 1)]?.focus();
      return;
    }
    if (/^\d$/.test(k)) return (st.typed += k);
    if (k === "Enter" && st.typed) {
      e.preventDefault();
      const want = Number(st.typed) - 1;
      st.typed = "";
      const pos = order.indexOf(want);
      return jump(pos >= 0 ? pos : order.findIndex((i) => i >= want));
    }
    st.typed = "";
    if (["ArrowRight", "ArrowDown", " ", "PageDown", "Enter", "n"].includes(k)) return e.preventDefault(), step(1);
    if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(k)) return e.preventDefault(), step(-1);
    if (k === "p") return e.preventDefault(), (st.presenter = !st.presenter), draw();
    if (k === "o" || k === "O") return e.preventDefault(), (st.grid = true), draw();
    if (k === "Home") return e.preventDefault(), jump(0);
    if (k === "End") return e.preventDefault(), jump(order.length - 1);
    if (k === "b" || k === "." || k === "w" || k === ",") return (st.blank = st.blank ? "" : k === "w" || k === "," ? "white" : "black"), draw();
    if (k === "Escape") return e.preventDefault(), st.blank ? ((st.blank = ""), draw()) : leave();
  });
  box.addEventListener("click", (e) => !st.presenter && !st.grid && !e.target.closest("button") && step(1));
  document.body.append(box);
  draw();
  box.focus();
  tick = setInterval(() => {
    const t = box.querySelector(".ptime");
    if (t) t.textContent = elapsed();
  }, 1000);
  window.addEventListener("resize", fit);
  document.documentElement.requestFullscreen?.().catch(() => {});
}

// ---------- start ----------

window.addEventListener("pagehide", () => dk && save());
document.addEventListener("visibilitychange", () => document.hidden && dk && save());
talqava.ready.then((info) => {
  s.info = info;
  if (info.open) return openDeck(info.open);
  showHome();
});
