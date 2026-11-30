// Talqava Files: documents, notes, pages and the files you bring in. Its screens are moving out of Office one kind of
// file at a time; this page holds the ones that have moved (Notes, so far), and Office draws the rest.
//
// Notes are kept by Office (talqava.files), so removing this app keeps them. A note is private until the owner shares
// it: no agent can find or read it. Who may see a note, its comments, attachments and history are in Office's full
// editor, which this page opens with talqava.ui.openFile; an app is never given a way to share a note.
"use strict";

const $side = document.getElementById("side");
const $main = document.getElementById("main");
const s = { screen: "notes", notebook: null, tag: null, q: "", open: null, writing: true };
let list = { files: [], notebooks: [], tags: [] };
let note = null; // the open note, with its text
let pending = null; // text typed and not yet saved
let timer = 0;

// ---------- small helpers ----------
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
const day = (iso) => {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString([], { day: "numeric", month: "short", ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
};
const tagsOf = (text) => [...new Set(String(text).split(",").map((t) => t.trim()).filter(Boolean))];

function banner(text) {
  const b = h("div", { class: "banner", role: "alert" }, text);
  $main.prepend(b);
  setTimeout(() => b.remove(), 9000);
}
async function act(fn, done = "") {
  try {
    const out = await fn();
    if (done) talqava.ui.toast(done);
    return out;
  } catch (err) {
    banner(err.message);
    return null;
  }
}
function dialog(title, body, yes) {
  return new Promise((resolve) => {
    const d = h("dialog", { class: "dialog" });
    const done = (v) => (d.close(), d.remove(), resolve(v));
    fill(d, h("h2", {}, title), body, h("div", { class: "row end" }, h("button", { class: "plain", onclick: () => done(null) }, "Cancel"), h("button", { class: "primary", onclick: () => done(yes[1]()) }, yes[0])));
    d.addEventListener("cancel", (e) => (e.preventDefault(), done(null)));
    d.addEventListener("keydown", (e) => e.key === "Enter" && e.target.tagName === "INPUT" && (e.preventDefault(), done(yes[1]())));
    document.body.append(d);
    d.showModal();
  });
}
// What the owner had open and chose, kept between visits.
const remember = () => talqava.storage.set("notes", { notebook: s.notebook, tag: s.tag, open: s.open, writing: s.writing }).catch(() => {});

// ---------- saving as the owner types ----------
async function flush() {
  clearTimeout(timer);
  if (pending == null || !note) return;
  const text = pending;
  pending = null;
  setStatus("Saving…");
  try {
    const saved = await talqava.files.save(note.id, text, note.rev);
    // What came back may hold an agent's change merged in; the box is only replaced when nothing was typed meanwhile.
    note = { ...saved, markdown: pending ?? saved.markdown };
    const box = $main.querySelector("textarea.body");
    if (pending == null && box && box.value !== saved.markdown) box.value = saved.markdown;
    const i = list.files.findIndex((f) => f.id === saved.id);
    if (i >= 0) list.files[i] = { ...list.files[i], summary: saved.summary, updatedAt: saved.updatedAt };
    setStatus("Saved");
    drawSide();
  } catch (err) {
    pending = text;
    setStatus("Not saved");
    banner(err.message);
  }
}
function typed(text) {
  pending = text;
  if (note) note.markdown = text;
  setStatus("Editing");
  clearTimeout(timer);
  timer = setTimeout(flush, 800);
}
const setStatus = (text) => {
  const el = $main.querySelector(".status");
  if (el) el.textContent = text;
};
window.addEventListener("pagehide", () => flush());
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());

// ---------- the list of notes ----------
async function load() {
  try {
    list = await talqava.files.list("note");
  } catch (err) {
    fill($side);
    return fill($main, h("div", { class: "banner" }, err.message));
  }
  if (s.notebook && !list.notebooks.includes(s.notebook)) s.notebook = null;
  if (s.tag && !list.tags.includes(s.tag)) s.tag = null;
  drawSide();
}

function shown() {
  const needle = s.q.trim().toLowerCase();
  return list.files.filter((n) => (!s.notebook || n.folder === s.notebook) && (!s.tag || n.tags.includes(s.tag)) && (!needle || `${n.title} ${n.summary} ${n.tags.join(" ")} ${n.folder} ${n.attached ?? ""}`.toLowerCase().includes(needle)));
}

function drawSide() {
  const notes = list.files;
  const tags = [...new Set(notes.flatMap((n) => n.tags))].sort();
  const here = shown();
  const q = h("input", { type: "search", class: "search", value: s.q, placeholder: "Search notes", "aria-label": "Search notes" });
  q.addEventListener("input", () => {
    s.q = q.value;
    drawSide();
    const again = $side.querySelector("input[type=search]");
    again.focus();
    again.setSelectionRange(again.value.length, again.value.length);
  });
  const pick = (label, on, set, n) => h("button", { class: `plain pick ${on ? "on" : ""}`, "aria-pressed": String(on), onclick: () => (set(), remember(), drawSide()) }, h("span", { class: "grow" }, label), h("span", { class: "note small" }, String(n)));
  fill(
    $side,
    h("div", { class: "row sidehead" }, h("button", { class: `plain home ${s.open ? "" : "on"}`, onclick: () => openNote(null) }, "Notes"), h("button", { class: "small", onclick: () => newNote() }, "+ Note")),
    h("button", { class: "plain small clip", onclick: clip }, "Save a web page as a note"),
    q,
    h("div", { class: "label" }, "Notebooks"),
    pick("All notes", !s.notebook, () => (s.notebook = null), notes.length),
    list.notebooks.map((name) => pick(name, s.notebook === name, () => (s.notebook = name), notes.filter((n) => n.folder === name).length)),
    tags.length ? [h("div", { class: "label" }, "Tags"), h("div", { class: "row wrap tags" }, tags.map((t) => h("button", { class: `chip ${s.tag === t ? "on" : ""}`, "aria-pressed": String(s.tag === t), onclick: () => ((s.tag = s.tag === t ? null : t), remember(), drawSide()) }, t)))] : null,
    h("div", { class: "label" }, count(here.length, "note", "notes")),
    h(
      "div",
      { class: "cards" },
      here.map((n) =>
        h(
          "button",
          { class: `plain notecard ${s.open === n.id ? "on" : ""}`, "aria-current": s.open === n.id ? "true" : null, onclick: () => openNote(n.id) },
          h("b", {}, n.pinned ? "📌 " : "", n.title || "Untitled"),
          n.summary ? h("span", { class: "sum" }, n.summary.slice(0, 110)) : null,
          h("span", { class: "note small" }, `${day(n.updatedAt)}${n.folder ? `, ${n.folder}` : ""}${n.private ? ", private" : ", shared with agents"}`),
        ),
      ),
    ),
    notes.length ? null : h("p", { class: "note small calm" }, "No notes yet."),
  );
  document.body.classList.toggle("reading", Boolean(s.open));
}

// ---------- making, opening and removing notes ----------
async function newNote() {
  await flush();
  const made = await act(() => talqava.files.add({ kind: "note", title: "", folder: s.notebook ?? "", tags: s.tag ? [s.tag] : [] }));
  if (!made) return;
  list.files.unshift(made);
  await openNote(made.id, made);
  $main.querySelector("input.title")?.select();
}

async function clip() {
  const box = h("input", { type: "url", placeholder: "https://", "aria-label": "The page's address" });
  const got = await dialog("Save a web page as a note", h("div", { class: "form" }, h("label", {}, "Paste the page's address. Office reads the page and keeps its words as a private note.", box)), ["Save as a note", () => box.value.trim()]);
  if (!got) return;
  await flush();
  const made = await act(() => talqava.files.clip(got), "Saved as a note. It is private until you share it.");
  if (!made) return;
  await load();
  await openNote(made.id, made);
}

async function openNote(id, got = null) {
  await flush();
  s.open = id;
  note = null;
  remember();
  drawSide();
  if (!id) return drawHome();
  try {
    note = got ?? (await talqava.files.get(id));
  } catch (err) {
    s.open = null;
    remember();
    drawSide();
    drawHome();
    return banner(err.message);
  }
  if (s.open === id) drawNote();
}

async function removeNote() {
  if (!note) return;
  if (!(await talqava.ui.confirm(`Remove “${note.title || "Untitled"}”?`, "It goes to Deleted in Files, where you can bring it back for 30 days.", "Remove"))) return;
  pending = null;
  clearTimeout(timer);
  const id = note.id;
  if (await act(() => talqava.files.remove(id), "Removed. It is in Deleted for 30 days.")) {
    list.files = list.files.filter((f) => f.id !== id);
    await openNote(null);
    load();
  }
}

const change = (patch) =>
  act(async () => {
    await flush();
    const id = note.id;
    const saved = await talqava.files.update(id, patch);
    await load();
    if (note?.id !== id) return;
    note = { ...note, ...saved, markdown: note.markdown };
    // Drawn again with what was saved; the field the owner moved on to keeps its place.
    const on = document.activeElement?.getAttribute("aria-label");
    drawNote();
    if (on) $main.querySelector(`[aria-label="${CSS.escape(on)}"]`)?.focus();
  });

// ---------- the screens ----------
function drawHome() {
  fill(
    $main,
    h("div", { class: "intro" }, h("h1", {}, "Notes"), h("p", { class: "lead" }, "Quick notes, meeting notes and ideas. A note is private: no agent can find or read it, and it is never sent to an AI model, until you choose who can see it.")),
    h("div", { class: "row" }, h("button", { class: "primary", onclick: () => newNote() }, "+ New note")),
    h("div", { class: "card quiet" }, h("b", {}, "What a note can become"), h("ul", {}, h("li", {}, "A task: open the note in the full editor and give it to an agent."), h("li", {}, "A document, when it grows into a letter or proposal."), h("li", {}, "A Workspace page, when it becomes a procedure agents should follow."))),
  );
}

function drawNote() {
  const n = note;
  const title = h("input", { class: "title", value: n.title === "Untitled" ? "" : n.title, placeholder: "Untitled", maxlength: 200, "aria-label": "Title" });
  title.addEventListener("change", () => change({ title: title.value }));
  const notebook = h("input", { value: n.folder, list: "notebooks", placeholder: "No notebook", maxlength: 80, "aria-label": "Notebook" });
  notebook.addEventListener("change", () => change({ folder: notebook.value.trim() }));
  const tags = h("input", { value: n.tags.join(", "), placeholder: "Tags, with commas between", "aria-label": "Tags" });
  tags.addEventListener("change", () => change({ tags: tagsOf(tags.value) }));
  const body = h("textarea", { class: "body", placeholder: "Write here. # for a heading, - for a list, [ ] for a to-do.", "aria-label": "The note" });
  body.value = n.markdown;
  body.addEventListener("input", () => typed(body.value));
  body.addEventListener("blur", () => flush());
  const full = () => flush().then(() => talqava.ui.openFile(n.id));
  const menu = h(
    "details",
    { class: "menu" },
    h("summary", { "aria-label": `More for ${n.title}`, title: "More" }, "⋯"),
    h("div", { class: "menulist" }, h("button", { class: "plain", onclick: full }, "Who can see it, comments and history"), h("button", { class: "plain danger", onclick: removeNote }, "Remove note")),
  );
  const mode = (writing) => h("button", { class: `chip ${s.writing === writing ? "on" : ""}`, "aria-pressed": String(s.writing === writing), onclick: () => (flush(), (s.writing = writing), remember(), drawNote()) }, writing ? "Write" : "Read");
  const extras = [n.files.length ? count(n.files.length, "attachment", "attachments") : "", n.comments ? count(n.comments, "comment", "comments") : "", n.suggestions ? count(n.suggestions, "suggested change", "suggested changes") : ""].filter(Boolean);
  fill(
    $main,
    h(
      "div",
      { class: "row notehead" },
      h("button", { class: "plain small back", onclick: () => openNote(null) }, "← Notes"),
      h("span", { class: `tag ${n.private ? "" : "shared"}`, title: n.private ? "No agent can find or read this note." : "Agents you chose can read this note." }, n.private ? "Private" : "Shared with agents"),
      h("span", { class: "status note small", role: "status" }, ""),
      h("span", { class: "grow" }),
      h("button", { class: `plain small ${n.pinned ? "on" : ""}`, "aria-pressed": String(n.pinned), onclick: () => change({ pinned: !n.pinned }) }, n.pinned ? "Pinned" : "Pin"),
      menu,
    ),
    title,
    h("div", { class: "row two" }, h("label", {}, "Notebook", notebook), h("label", {}, "Tags", tags)),
    h("datalist", { id: "notebooks" }, list.notebooks.map((x) => h("option", { value: x }))),
    h("div", { class: "row modes", role: "group", "aria-label": "Write or read" }, mode(true), mode(false)),
    s.writing ? body : h("div", { class: "read" }, n.markdown.trim() ? markdown(n.markdown) : h("p", { class: "note" }, "Nothing written yet.")),
    extras.length || !n.private ? h("p", { class: "note small foot" }, extras.length ? `${extras.join(", ")}. ` : "", h("button", { class: "plain link", onclick: full }, "Open in the full editor")) : null,
  );
  document.body.classList.add("reading");
}

// ---------- reading a note: Markdown, drawn without ever putting text in as HTML ----------
function inline(text) {
  const out = [];
  const re = /(\*\*([^*]+)\*\*|\*([^*]+)\*|_([^_]+)_|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    if (m[2]) out.push(h("strong", {}, m[2]));
    else if (m[3] || m[4]) out.push(h("em", {}, m[3] || m[4]));
    else if (m[5]) out.push(h("code", {}, m[5]));
    else {
      // A link to another of the owner's pages opens it in Office; any other address is shown, since this page can go nowhere.
      const page = /^#page\/([\w-]+)$/.exec(m[7]);
      out.push(page ? h("button", { class: "plain link", onclick: () => talqava.ui.openFile(page[1]) }, m[6]) : h("span", { class: "link", title: m[7] }, m[6]));
    }
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
function markdown(md) {
  const out = [];
  const lines = md.replace(/\r/g, "").split("\n");
  let listEl = null;
  let para = [];
  const endPara = () => (para.length && out.push(h("p", {}, inline(para.join(" ")))), (para = []));
  const endList = () => (listEl = null);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line)) {
      endPara(), endList();
      const code = [];
      while (++i < lines.length && !/^```/.test(lines[i])) code.push(lines[i]);
      out.push(h("pre", {}, h("code", {}, code.join("\n"))));
      continue;
    }
    const head = /^(#{1,4})\s+(.*)$/.exec(line);
    const item = /^\s*(?:[-*+]|(\d+)[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(line);
    if (head) {
      endPara(), endList();
      out.push(h(`h${Math.min(head[1].length + 1, 5)}`, {}, inline(head[2])));
    } else if (item) {
      endPara();
      const tag = item[1] ? "ol" : "ul";
      if (!listEl || listEl.tagName.toLowerCase() !== tag) out.push((listEl = h(tag, {})));
      listEl.append(h("li", { class: item[2] ? "todo" : null }, item[2] ? h("input", { type: "checkbox", checked: item[2] !== " ", disabled: true, "aria-label": item[2] !== " " ? "Done" : "Not done" }) : null, inline(item[3])));
    } else if (/^>\s?/.test(line)) {
      endPara(), endList();
      out.push(h("blockquote", {}, inline(line.replace(/^>\s?/, ""))));
    } else if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      endPara(), endList();
      out.push(h("hr"));
    } else if (!line.trim()) {
      endPara(), endList();
    } else {
      endList();
      para.push(line.trim());
    }
  }
  endPara();
  return out;
}

// ---------- start ----------
talqava.ready.then(async (info) => {
  s.screen = info.screen || "notes";
  const kept = await talqava.storage.get("notes").catch(() => null);
  if (kept && typeof kept === "object") Object.assign(s, { notebook: kept.notebook ?? null, tag: kept.tag ?? null, open: kept.open ?? null, writing: kept.writing !== false });
  await load();
  const open = s.open && list.files.some((f) => f.id === s.open) ? s.open : null;
  await openNote(open);
});
