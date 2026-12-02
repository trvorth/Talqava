// Help: the user guide as a page of its own, with a search over every guide.
//
// The guides are the Markdown files in guide/. The page lists them by group on the left, shows one in the middle at a
// width that is easy to read, and lists its headings on the right. Typing in the search box shows the parts of every
// guide that match, with the words marked. Nothing here is sent anywhere: the search runs in this window.
import { api, fill, go, h, icon, state, ui } from "/app.js";
import { inline, renderMarkdown } from "/markdown.js";
import { showLegal } from "/workspace.js";
import { showTour } from "/tour.js";

type Guide = { id: string; title: string; group: string; markdown: string };

/** The guides that explain what is new in this version, shown first on the Help page. */
const NEW = ["terms", "account", "backups", "look"];
/** Questions people ask often, and the guide (and heading) that answers each. */
const ASKED: [string, string, string?][] = [
  ["How do I switch to dark, or change the colours?", "look"],
  ["Do I need an account?", "account"],
  ["How do I keep a backup somewhere safe?", "backups", "keep-a-copy-off-site"],
  ["What did I agree to when I started?", "terms"],
  ["When should I use a chat, and when a task?", "chat"],
  ["How do I stop agents spending too much?", "security", "set-spending-limits-and-approvals"],
];
const LEGAL = { "TERMS.md": "terms", "PRIVACY.md": "privacy", "ACCEPTABLE_USE.md": "acceptable-use", LICENSE: "license", "SECURITY.md": "security", "THIRD_PARTY_NOTICES.md": "notices" };

let guides: Guide[] | null = null;
/** Where the page is: the guide open (none: the Help home), a heading to scroll to, and what is typed in the search. */
const at: { doc: string | null; heading: string | null; query: string } = { doc: null, heading: null, query: "" };
let spy: IntersectionObserver | null = null;

/** A heading's words as the id it is reached by: "Keep a copy off-site" becomes "keep-a-copy-off-site". */
export const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[*`]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Markdown as plain reading text: links keep their words, emphasis and list marks go. */
const plain = (md: string) =>
  md
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*`]/g, "")
    .replace(/^\s*([-+]|\d+[.)])\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();

/** A guide cut at its headings, for searching: the part before the first heading has none. */
function parts(g: Guide) {
  const out: { heading: string | null; text: string }[] = [];
  let cur: { heading: string | null; text: string } = { heading: null, text: "" };
  for (const line of g.markdown.replace(/\r/g, "").split("\n")) {
    if (/^#\s/.test(line)) continue;
    const head = /^#{2,4}\s+(.*)$/.exec(line);
    if (head) {
      if (cur.heading || cur.text.trim()) out.push(cur);
      cur = { heading: plain(head[1]), text: "" };
    } else cur.text += `${line}\n`;
  }
  out.push(cur);
  return out.map((p) => ({ heading: p.heading, text: plain(p.text) }));
}

/** The parts of every guide that hold every word typed, best first: a word in a title counts most, then in a heading. */
export function search(all: Guide[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const found: { guide: Guide; heading: string | null; text: string; score: number }[] = [];
  for (const guide of all) {
    for (const p of parts(guide)) {
      const title = guide.title.toLowerCase();
      const head = (p.heading ?? "").toLowerCase();
      const text = p.text.toLowerCase();
      if (!words.every((w) => title.includes(w) || head.includes(w) || text.includes(w))) continue;
      const score = words.reduce((n, w) => n + (title.includes(w) ? 8 : 0) + (head.includes(w) ? 5 : 0) + Math.min(text.split(w).length - 1, 4), 0);
      found.push({ guide, heading: p.heading, text: p.text, score });
    }
  }
  found.sort((a, b) => b.score - a.score);
  // At most three parts from one guide, so one long guide cannot fill the list.
  const per: Record<string, number> = {};
  return found.filter((f) => (per[f.guide.id] = (per[f.guide.id] ?? 0) + 1) <= 3).slice(0, 30);
}

/** About two lines of text around the first word found, with every word found marked. */
function snippet(text: string, words: string[]) {
  const lower = text.toLowerCase();
  const first = Math.min(...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0), text.length);
  const from = first === text.length ? 0 : Math.max(0, first - 60);
  let cut = text.slice(from, from + 200);
  if (from > 0) cut = `…${cut.replace(/^\S*\s/, "")}`;
  if (from + 200 < text.length) cut = `${cut.replace(/\s\S*$/, "")}…`;
  const marked = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return cut.split(marked).map((piece, i) => (i % 2 ? h("mark", {}, piece) : piece));
}

/** Opens Help at a guide (and a heading in it), or at the Help home with none. */
export function showGuide(id: string | null = null, heading: string | null = null) {
  at.doc = id;
  at.heading = heading;
  at.query = "";
  if (state.view === "help" && ui.helpMain?.isConnected) {
    if (ui.helpSearch) ui.helpSearch.value = "";
    return draw();
  }
  go("help");
}
window.talqavaShowGuide = showGuide;

/** The Help page. */
export function helpView() {
  ui.body.className = "body helpbody";
  ui.helpSearch = h("input", {
    type: "search",
    placeholder: "Search the guide",
    "aria-label": "Search the guide",
    autocomplete: "off",
    value: at.query,
    oninput: (e) => ((at.query = e.target.value), draw()),
    onkeydown: (e) => {
      if (e.key === "Escape" && at.query) return e.preventDefault(), (e.target.value = ""), (at.query = ""), draw();
      if (e.key === "Enter") ui.helpMain?.querySelector(".helpresult")?.click();
    },
  });
  ui.helpNav = h("nav", { class: "helpnav", "aria-label": "Guides" });
  ui.helpMain = h("div", { class: "helpmain" }, h("p", { class: "note" }, "Loading…"));
  fill(
    ui.body,
    h(
      "div",
      { class: "helppage" },
      h(
        "header",
        { class: "helphead" },
        h("button", { class: "plain helptitle", onclick: () => showGuide(null) }, h("span", { class: "helpname" }, "Help"), h("span", { class: "helpsub" }, "Talqava user guide")),
        h("label", { class: "helpfind" }, icon("search"), ui.helpSearch, h("kbd", { "aria-hidden": "true" }, "/")),
      ),
      h("div", { class: "helpcols" }, ui.helpNav, ui.helpMain),
    ),
  );
  if (guides) return draw();
  api("GET", "guide")
    .then((list) => ((guides = list), state.view === "help" && draw()))
    .catch((err) => fill(ui.helpMain, h("p", { class: "note" }, `The guide could not be loaded: ${err.message}`)));
}

function draw() {
  if (!guides || !ui.helpMain) return;
  spy?.disconnect();
  spy = null;
  const doc = at.doc ? guides.find((g) => g.id === at.doc) : null;
  const searching = at.query.trim() !== "";
  drawNav(searching ? null : (doc?.id ?? null));
  if (searching) drawResults();
  else if (doc) drawGuide(doc);
  else drawHome();
}

function drawNav(on: string | null) {
  const groups: Record<string, Guide[]> = {};
  for (const g of guides!) (groups[g.group] ??= []).push(g);
  fill(
    ui.helpNav,
    Object.entries(groups).map(([name, list]) =>
      h(
        "div",
        { class: "helpgroup" },
        h("div", { class: "helpgrouplabel" }, name),
        list.map((g) => h("button", { class: `helpnavitem ${g.id === on ? "on" : ""}`, "aria-current": g.id === on ? "page" : null, onclick: () => showGuide(g.id) }, g.title)),
      ),
    ),
  );
  // In a narrow window the list is one row across the top: bring the open guide into view along it.
  const current = ui.helpNav.querySelector(".on") as HTMLElement | null;
  if (current && matchMedia("(max-width: 760px)").matches) ui.helpNav.scrollLeft = current.offsetLeft - ui.helpNav.clientWidth / 2 + current.offsetWidth / 2;
}

const find = (id: string) => guides!.find((g) => g.id === id);
/** A guide's first paragraph: what it is about, in a sentence or two. */
const leadOf = (g: Guide) => plain(g.markdown.replace(/^#[^\n]*\n+/, "").split(/\n\s*\n/)[0] ?? "");

const firstSentence = (text: string) => /^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;

function drawHome() {
  const fresh = NEW.map(find).filter(Boolean) as Guide[];
  fill(
    ui.helpMain,
    h(
      "div",
      { class: "helphome" },
      h("div", {}, h("h1", {}, "How can we help?"), h("p", { class: "helplead" }, "Short answers about every part of Talqava. Search above, or pick a guide. Each one starts with the answer, then the steps."), h("button", { class: "primary helptour", onclick: () => showTour() }, "Watch the 1-minute tour")),
      fresh.length
        ? h(
            "section",
            {},
            h("h2", {}, "New in this version"),
            h(
              "div",
              { class: "helpcards" },
              fresh.map((g) => h("button", { class: "helpcard", onclick: () => showGuide(g.id) }, h("span", { class: "helpnew" }, "New"), h("b", {}, g.title), h("span", {}, firstSentence(leadOf(g))))),
            ),
          )
        : null,
      h(
        "section",
        {},
        h("h2", {}, "People often ask"),
        h(
          "div",
          { class: "helpasked" },
          ASKED.filter(([, id]) => find(id)).map(([ask, id, heading]) => h("button", { class: "helprow", onclick: () => showGuide(id, heading ?? null) }, h("span", {}, ask), h("span", { class: "helpwhere" }, `${find(id)!.title} ›`))),
        ),
      ),
    ),
  );
  ui.helpMain.closest(".helppage")?.scrollTo(0, 0);
}

function drawResults() {
  const q = at.query.trim();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = search(guides!, q);
  fill(
    ui.helpMain,
    h(
      "div",
      { class: "helpresults" },
      h("h1", { "aria-live": "polite" }, found.length ? `${found.length === 30 ? "The first 30" : found.length} ${found.length === 1 ? "result" : "results"} for “${q}”` : `Nothing found for “${q}”`),
      found.length
        ? found.map((f) =>
            h(
              "button",
              { class: "helpresult", onclick: () => showGuide(f.guide.id, f.heading ? slug(f.heading) : null) },
              h("span", { class: "helpwhere" }, f.heading ? `${f.guide.group} › ${f.guide.title}` : f.guide.group),
              h("b", {}, f.heading ?? f.guide.title),
              h("span", { class: "helpsnip" }, snippet(f.text, words)),
            ),
          )
        : h("p", { class: "helplead" }, "Try a shorter word, or a different one. You can also ask your assistant in a chat: it knows how Talqava works."),
    ),
  );
}

function drawGuide(g: Guide) {
  const body = g.markdown.replace(/^#\s+[^\n]*\n+/, "");
  const [first, ...rest] = body.split(/\n\s*\n/);
  const isLead = first && !/^\s*(#|[-*+]\s|\d+[.)]\s|```|\|)/.test(first);
  const doc = h("div", { class: "md helpdoc" }, renderMarkdown(isLead ? rest.join("\n\n") : body));
  // Headings get ids to be reached by; "In short" becomes a box, and the related guides a row of buttons.
  const heads = [...doc.querySelectorAll("h2, h3")] as HTMLElement[];
  for (const head of heads) head.id = slug(head.textContent ?? "");
  for (const head of doc.querySelectorAll("h2")) {
    const name = head.textContent?.trim();
    if (name !== "In short" && name !== "Related guides") continue;
    const box = h("div", { class: name === "In short" ? "helpshort" : "helprelated" });
    head.before(box);
    let next = head.nextElementSibling;
    box.append(head);
    while (next && next.tagName !== "H2") {
      const after = next.nextElementSibling;
      box.append(next);
      next = after;
    }
  }
  doc.addEventListener("click", (e) => {
    const a = (e.target as Element).closest("a[href]") as HTMLAnchorElement | null;
    if (!a) return;
    const href = a.dataset.doc ?? a.getAttribute("href") ?? "";
    const other = href.match(/^(?:\.\/)?([a-z-]+)\.md(?:#([\w-]+))?$/);
    if (other) return e.preventDefault(), showGuide(other[1], other[2] ?? null);
    const legal = LEGAL[href.split("/").pop()!.split("#")[0]];
    if (legal) return e.preventDefault(), showLegal(legal);
    if (/^https?:/.test(href)) a.target = "_blank";
  });
  const sections = heads.filter((x) => x.tagName === "H2" && x.id !== "related-guides");
  const toc = sections.map((head) =>
    h("button", { class: "helptocitem", "data-for": head.id, onclick: () => head.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }) }, head.textContent),
  );
  fill(
    ui.helpMain,
    h(
      "div",
      { class: "helparticle" },
      h(
        "article",
        { class: "helptext" },
        h("div", { class: "helpcrumb" }, h("button", { class: "plain link", onclick: () => showGuide(null) }, "Help"), ` › ${g.group}`),
        h("h1", {}, g.title),
        isLead ? h("p", { class: "helplead" }, inline(first.replace(/\s*\n\s*/g, " "))) : null,
        doc,
      ),
      toc.length > 1 ? h("aside", { class: "helptoc", "aria-label": "On this page" }, h("div", { class: "helpgrouplabel" }, "On this page"), toc) : null,
    ),
  );
  const scroller = ui.helpMain.closest(".helppage") as HTMLElement | null;
  const target = at.heading ? doc.querySelector(`#${CSS.escape(at.heading)}`) : null;
  if (target) target.scrollIntoView({ block: "start" });
  else scroller?.scrollTo(0, 0);
  at.heading = null;
  // The heading being read is marked in the list on the right.
  const mark = (id: string) => toc.forEach((b) => b.classList.toggle("on", b.dataset.for === id));
  if (sections[0]) mark(target?.closest("h2") ? target.id : sections[0].id);
  if (toc.length > 1 && "IntersectionObserver" in window) {
    spy = new IntersectionObserver(
      (entries) => {
        const seen = entries.filter((x) => x.isIntersecting).map((x) => x.target as HTMLElement);
        if (seen.length) mark(seen[0].id);
      },
      { root: scroller, rootMargin: "0px 0px -70% 0px" },
    );
    sections.forEach((s) => spy!.observe(s));
  }
}

// "/" from anywhere on the Help page goes to the search box, unless something else is being typed in.
document.addEventListener("keydown", (e) => {
  if (e.key !== "/" || state.view !== "help" || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target as HTMLElement;
  if (t.closest("input, textarea, select, [contenteditable]")) return;
  e.preventDefault();
  ui.helpSearch?.focus();
});
