// Talqava Slides: what a deck is, and how a slide is drawn.
//
// A deck is plain text, the same form Office and agents use: slides separated by a line of three dashes, each with a
// "# Title", its words in Markdown, and "Notes:" for the presenter. A slide's own settings are lines that start with
// "!", which Office's PowerPoint export and older Offices leave off the slide.
//
// On any slide:
//   !layout title | section | content | two | quote | big | image | blank
//   !bg #0b3954            the slide's background: a colour, or a picture (!bg library:42)
//   !hidden                skipped when presenting
//   !build                 its points appear one at a time when presenting
//   !image library:42 A photo of the shop
//   !chart <sheet file id> <chart title>     a chart from a sheet, as the sheet is now
//   !col                   in a two-column slide, where the second column starts
// On the first slide, for the whole deck:
//   !theme ocean           the look: colours and font
//   !accent #e8590c        the deck's own accent colour, over the theme's
//   !font serif            sans, serif or display, over the theme's
//   !transition fade       none, fade or slide, between slides when presenting
//   !footer Acme, 2026     a line at the foot of every slide but the first
//   !numbers  !date        slide numbers, and today's date, at the foot
"use strict";

const LAYOUTS = {
  title: "Title",
  section: "Section",
  content: "Title and text",
  two: "Two columns",
  quote: "Quote",
  big: "Big number",
  image: "Picture",
  blank: "Blank",
};
const THEMES = {
  plain: { name: "Plain", bg: "#ffffff", text: "#1b1f1c", muted: "#5f6b66", accent: "#00a050", font: "sans" },
  ink: { name: "Ink", bg: "#14171a", text: "#f2f4f3", muted: "#9aa5a0", accent: "#00d26a", font: "sans" },
  paper: { name: "Paper", bg: "#f7f1e3", text: "#2b2620", muted: "#7a6f60", accent: "#b5542c", font: "serif" },
  ocean: { name: "Ocean", bg: "#0b3954", text: "#ffffff", muted: "#bfd7ea", accent: "#ffd166", font: "sans" },
  forest: { name: "Forest", bg: "#eef6ef", text: "#163d2a", muted: "#4f6f5d", accent: "#2f9e44", font: "serif" },
  sunset: { name: "Sunset", bg: "linear-gradient(135deg, #ff7e5f, #feb47b)", text: "#2d1606", muted: "#5c3317", accent: "#ffffff", font: "sans" },
  bold: { name: "Bold", bg: "#ffd43b", text: "#111111", muted: "#3b3b3b", accent: "#111111", font: "display" },
  slate: { name: "Slate", bg: "#e9ecef", text: "#212529", muted: "#6c757d", accent: "#1c7ed6", font: "sans" },
};
/** A slide's own settings, and the deck's (kept on its first slide). Flags hold "on" when present. */
const SLIDE_KEYS = ["layout", "bg", "hidden", "build"];
const DECK_KEYS = ["theme", "accent", "font", "transition", "footer", "numbers", "date"];
const FLAGS = new Set(["hidden", "build", "numbers", "date"]);
const META_KEYS = new Set([...SLIDE_KEYS, ...DECK_KEYS]);
/** A settings line ("!bg #fff") as [key, value], or null. The value is cut off by position, not matched. */
function metaLine(line) {
  const m = /^\s*!([a-z]+)\b/.exec(line);
  return m && META_KEYS.has(m[1]) ? [m[1], line.slice(m[0].length).trim()] : null;
}
const FONTS = { sans: "Sans", serif: "Serif", display: "Display" };
const TRANSITIONS = { none: "None", fade: "Fade", slide: "Slide in" };

/** Every kind of line break as "\n", so a stray CR or U+2028 can't hide inside a line. */
const lf = (text) => String(text ?? "").replace(/\r\n?|[\u2028\u2029]/g, "\n");
/** A deck's text split at its "---" lines, one line at a time (no regex that could backtrack across many lines). */
function deckParts(text) {
  const parts = [[]];
  for (const line of lf(text).split("\n")) {
    if (line.trim() === "---") parts.push([]);
    else parts.at(-1).push(line);
  }
  return parts.map((p) => p.join("\n"));
}
/** A deck's text as slides, and back. The same form Office itself uses (src/local/workspace.ts). */
function parseDeck(text) {
  const slides = deckParts(text)
    .map((part) => {
      const lines = part.replace(/^\n+/, "").trimEnd().split("\n");
      const at = lines.findIndex((l) => /^notes:/i.test(l.trim()));
      const main = at < 0 ? lines : lines.slice(0, at);
      const notes = at < 0 ? "" : [lines[at].trim().replace(/^notes:\s*/i, ""), ...lines.slice(at + 1)].join("\n").trim();
      const head = main.findIndex((l) => /^#{1,2}\s+/.test(l));
      const title = head < 0 ? "" : main[head].replace(/^#{1,2}\s+/, "").trim();
      const body = (head < 0 ? main : [...main.slice(0, head), ...main.slice(head + 1)]).join("\n").trim();
      return { title, body, notes };
    })
    .filter((x) => x.title || x.body || x.notes);
  return slides.length ? slides : [{ title: "", body: "", notes: "" }];
}
const writeDeck = (slides) => `${slides.map((x) => [`# ${x.title.replace(/\s+/g, " ").trim() || "Untitled slide"}`, x.body.trim(), x.notes.trim() ? `Notes: ${x.notes.trim()}` : ""].filter(Boolean).join("\n\n")).join("\n\n---\n\n")}\n`;

/** A slide's settings, and its words without them. */
function metaOf(slide) {
  const out = { text: "" };
  for (const k of [...SLIDE_KEYS, ...DECK_KEYS]) out[k] = "";
  const rest = [];
  for (const line of lf(slide.body).split("\n")) {
    const m = metaLine(line);
    if (m) out[m[0]] = FLAGS.has(m[0]) ? "on" : m[1];
    else rest.push(line);
  }
  out.text = rest.join("\n").replace(/^\n+/, "");
  if (!LAYOUTS[out.layout]) out.layout = "";
  return out;
}
/** Puts a slide's settings back in front of its words. */
function withMeta(slide, meta, text = metaOf(slide).text) {
  const lines = [];
  for (const k of [...DECK_KEYS, ...SLIDE_KEYS]) {
    const v = String(meta[k] ?? "").trim();
    if (!v || (k === "layout" && v === "content") || (k === "transition" && v === "none")) continue;
    lines.push(FLAGS.has(k) ? `!${k}` : `!${k} ${v.replace(/\s+/g, " ")}`);
  }
  slide.body = [...lines, text.trim()].filter(Boolean).join("\n");
}
/** The whole deck's settings, from its first slide. */
function deckOf(slides) {
  const m = metaOf(slides[0] ?? {});
  return Object.fromEntries(DECK_KEYS.map((k) => [k, m[k]]));
}
/** Puts the deck's settings on whatever slide is first, and takes them off the others. */
function putDeck(slides, deck) {
  slides.forEach((x, i) => {
    const m = metaOf(x);
    if (i > 0 && !DECK_KEYS.some((k) => m[k])) return;
    for (const k of DECK_KEYS) m[k] = i === 0 ? (deck[k] ?? "") : "";
    withMeta(x, m);
  });
}
const layoutOf = (slide, i) => metaOf(slide).layout || (i === 0 ? "title" : "content");
const themeOf = (slides) => (THEMES[metaOf(slides[0] ?? {}).theme] ? metaOf(slides[0]).theme : "plain");
const goodColor = (c) => /^#[0-9a-f]{6}$/i.test(c) || /^#[0-9a-f]{3}$/i.test(c);

// ---------- Markdown, small and safe: everything is escaped, links are shown as words ----------

function inline(t) {
  return esc(t)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/__([^_]+)__/g, "<b>$1</b>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>")
    .replace(/(^|\W)_([^_\s][^_]*)_(?=\W|$)/g, "$1<i>$2</i>")
    .replace(/~~([^~]+)~~/g, "<s>$1</s>")
    .replace(/\[([^\][]{1,500})\]\([^()]{0,2000}\)/g, "<u>$1</u>");
}
/** A slide's words as HTML. Pictures and charts come as placeholders that are filled in once drawn (hydrate). */
function md(text) {
  const lines = lf(text).split("\n");
  let html = "";
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    if (!t) {
      i++;
      continue;
    }
    let m;
    if ((m = /^!image\s+library:(\d+)\s*(.*)$/.exec(t))) {
      html += `<figure class="pic"><img data-lib="${m[1]}" alt="${esc(m[2])}"></figure>`;
      i++;
      continue;
    }
    if ((m = /^!chart\s+([\w-]{4,80})(?:\s+(.*))?$/.exec(t))) {
      html += `<figure class="slidechart" data-sheet="${esc(m[1])}" data-title="${esc(m[2] ?? "")}"><span class="wait">Chart: ${esc(m[2] || "from a sheet")}</span></figure>`;
      i++;
      continue;
    }
    if (/^!/.test(t)) {
      i++;
      continue;
    }
    if ((m = /^(#{3,6})\s+(.*)$/.exec(t))) {
      html += `<h3>${inline(m[2])}</h3>`;
      i++;
      continue;
    }
    if (/^\|.*\|$/.test(t)) {
      const rows = [];
      while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) rows.push(lines[i++].trim().slice(1, -1).split("|").map((c) => c.trim()));
      const body = rows.filter((r) => !r.every((c) => /^:?-{2,}:?$/.test(c)));
      const head = rows.length > 1 && rows[1].every((c) => /^:?-{2,}:?$/.test(c));
      html += `<table>${body.map((r, k) => `<tr>${r.map((c) => (k === 0 && head ? `<th>${inline(c)}</th>` : `<td>${inline(c)}</td>`)).join("")}</tr>`).join("")}</table>`;
      continue;
    }
    if (/^>\s?/.test(t)) {
      const q = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) q.push(lines[i++].trim().replace(/^>\s?/, ""));
      html += `<blockquote>${q.map(inline).join("<br>")}</blockquote>`;
      continue;
    }
    if (/^(\s*)([-*+]|\d+[.)])(\s+|$)/.test(line)) {
      // A list, nested by how far each line is indented.
      const items = [];
      while (i < lines.length && /^(\s*)([-*+]|\d+[.)])(\s+|$)/.test(lines[i])) {
        const mm = /^(\s*)([-*+]|\d+[.)])(?:\s+|$)(.*)$/.exec(lines[i++]);
        items.push({ level: Math.min(3, Math.floor(mm[1].replace(/\t/g, "  ").length / 2)), ordered: /\d/.test(mm[2]), text: mm[3] });
      }
      let level = -1;
      const open = [];
      for (const it of items) {
        while (level < it.level) (html += it.ordered ? "<ol>" : "<ul>"), open.push(it.ordered ? "</ol>" : "</ul>"), level++;
        while (level > it.level) (html += open.pop()), level--;
        html += `<li>${inline(it.text.replace(/^\[[ xX]\]\s+/, (x) => (/x/i.test(x) ? "☑ " : "☐ ")))}</li>`;
      }
      while (open.length) html += open.pop();
      continue;
    }
    // The first line is always taken, so a line that looks like the start of a table or a heading
    // but is not one ("| a") can't stop the loop from moving on.
    const para = [lines[i++].trim()];
    while (i < lines.length && lines[i].trim() && !/^(\s*)([-*+]|\d+[.)])(\s+|$)|^\||^>|^!|^#{3,6}\s/.test(lines[i].trim())) para.push(lines[i++].trim());
    html += `<p>${para.map(inline).join("<br>")}</p>`;
  }
  return html;
}

/** How full a slide is, so long slides get smaller words. */
function density(text) {
  const lines = String(text).split("\n").filter((l) => l.trim() && !/^!/.test(l.trim())).length;
  const chars = String(text).length;
  return lines > 12 || chars > 900 ? "denser" : lines > 7 || chars > 450 ? "dense" : "";
}

/** The deck's look: its theme, with the deck's own accent colour and font over it. */
function lookOf(slides) {
  const deck = deckOf(slides);
  const theme = { ...THEMES[themeOf(slides)] };
  if (goodColor(deck.accent)) theme.accent = deck.accent;
  if (FONTS[deck.font]) theme.font = deck.font;
  return { theme, deck };
}
/** How many steps a slide's points take to appear when it builds (0 when it does not). */
const buildSteps = (slide) => (metaOf(slide).build ? (md(metaOf(slide).text).match(/<li>/g) ?? []).length : 0);

/**
 * One slide as HTML, drawn at 960 × 540 and scaled to fit wherever it is shown. opts: edit (placeholders for empty
 * parts), number (a slide number even when the deck has none), step (presenting a building slide: how many points show).
 */
function slideHtml(slide, i, slides, opts = {}) {
  const meta = metaOf(slide);
  const layout = meta.layout || (i === 0 ? "title" : "content");
  const { theme, deck } = lookOf(slides);
  const pic = /^library:(\d+)$/.exec(meta.bg);
  const bg = goodColor(meta.bg) ? meta.bg : pic ? "#111" : theme.bg;
  const vars = `--sbg:${bg};--stext:${pic ? "#fff" : theme.text};--smuted:${pic ? "rgba(255,255,255,.82)" : theme.muted};--saccent:${theme.accent}`;
  const title = slide.title ? inline(slide.title) : opts.edit ? '<span class="ph">Click to add a title</span>' : "";
  const text = meta.text;
  let inner = "";
  if (layout === "title") inner = `<div class="lay-title"><h1>${title}</h1><div class="sub">${md(text)}</div></div>`;
  else if (layout === "section") inner = `<div class="lay-section"><div class="bar"></div><h1>${title}</h1><div class="sub">${md(text)}</div></div>`;
  else if (layout === "two") {
    const [a, b = ""] = text.split(/^\s*!col\s*$/m);
    inner = `<div class="lay-content"><h2>${title}</h2><div class="cols"><div class="body ${density(a)}">${md(a)}</div><div class="body ${density(b)}">${md(b)}</div></div></div>`;
  } else if (layout === "quote") inner = `<div class="lay-quote"><div class="mark">“</div><div class="q">${md(text)}</div><div class="who">${title}</div></div>`;
  else if (layout === "big") inner = `<div class="lay-big"><div class="num">${title}</div><div class="sub">${md(text)}</div></div>`;
  else if (layout === "image") inner = `<div class="lay-image"><h2>${title}</h2><div class="body">${md(text)}</div></div>`;
  else if (layout === "blank") inner = `<div class="lay-blank"><div class="body ${density(text)}">${md(text)}</div></div>`;
  else inner = `<div class="lay-content"><h2>${title}</h2><div class="body ${density(text)}">${md(text)}</div></div>`;
  // A building slide shows its points one at a time; the rest keep their place, unseen.
  if (meta.build && typeof opts.step === "number") {
    let k = 0;
    inner = inner.replace(/<li>/g, () => (k++ < opts.step ? "<li>" : '<li class="later">'));
  }
  const foot = i > 0 ? [deck.footer ? `<span>${esc(deck.footer)}</span>` : "", deck.date ? `<span>${esc(new Date().toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" }))}</span>` : "", deck.numbers || opts.number ? `<span class="pageno">${i + 1}</span>` : ""].filter(Boolean) : [];
  const back = pic ? `<img data-lib="${pic[1]}" class="bgpic" alt="">` : "";
  return `<div class="slide f-${theme.font} t-${themeOf(slides)}${pic ? " onpic" : ""}" style="${vars}">${back}${inner}${foot.length ? `<div class="sfoot">${foot.join("")}</div>` : ""}</div>`;
}

// ---------- pictures and charts on slides ----------

const picUrls = new Map(); // library id → a blob URL, while the page is open
const sheetFiles = new Map(); // sheet file id → { at, file promise }
async function picUrl(id) {
  if (!picUrls.has(id)) picUrls.set(id, talqava.library.raw(Number(id)).then((blob) => URL.createObjectURL(blob)));
  return picUrls.get(id);
}
function sheetFile(id) {
  const had = sheetFiles.get(id);
  if (had && Date.now() - had.at < 30_000) return had.p;
  const p = talqava.files.get(id).then((page) => {
    if (page.kind !== "sheet") throw new Error("not a sheet");
    const file = E.parseFile(page.markdown);
    return { page, file, value: E.compute(file) };
  });
  sheetFiles.set(id, { at: Date.now(), p });
  return p;
}
/** The chart a slide names, as SVG, drawn from the sheet as it is now. */
async function slideChartSvg(sheetId, title, w = 640, ht = 340) {
  const { page, file, value } = await sheetFile(sheetId);
  const want = String(title ?? "").trim().toLowerCase();
  for (let tab = 0; tab < file.sheets.length; tab++)
    for (const ch of file.sheets[tab].charts)
      if (!want || String(ch.title ?? "").trim().toLowerCase() === want) return { svg: chartSvg(ch, E.chartData(file, value, tab, ch.range), w, ht).svg, from: page.title };
  throw new Error(want ? `The sheet “${page.title}” has no chart called “${title}”.` : `The sheet “${page.title}” has no chart yet.`);
}
/** Fills in the pictures and charts of slides just put on the page. */
function hydrate(root) {
  for (const img of root.querySelectorAll("img[data-lib]")) {
    if (img.src) continue;
    picUrl(img.dataset.lib)
      .then((u) => (img.src = u))
      .catch(() => img.replaceWith(Object.assign(document.createElement("span"), { className: "wait", textContent: "This picture is no longer in your library." })));
  }
  for (const fig of root.querySelectorAll("figure.slidechart:not(.done)")) {
    fig.classList.add("done");
    slideChartSvg(fig.dataset.sheet, fig.dataset.title)
      .then(({ svg }) => (fig.innerHTML = svg))
      .catch((err) => (fig.innerHTML = `<span class="wait">${esc(err.message === "not a sheet" ? "That file is not a sheet." : /no chart/.test(err.message) ? err.message : "This chart's sheet could not be opened.")}</span>`));
  }
}
/** A slide as HTML with its pictures and charts put inside, for printing (where nothing is fetched). */
async function slideHtmlInline(slide, i, slides, opts) {
  let html = slideHtml(slide, i, slides, opts);
  for (const m of html.matchAll(/<img data-lib="(\d+)"/g)) {
    try {
      const blob = await talqava.library.raw(Number(m[1]));
      const data = await new Promise((done) => {
        const r = new FileReader();
        r.onload = () => done(r.result);
        r.readAsDataURL(blob);
      });
      html = html.replace(m[0], `<img src="${data}"`);
    } catch {}
  }
  for (const m of html.matchAll(/<figure class="slidechart" data-sheet="([^"]+)" data-title="([^"]*)">[\s\S]*?<\/figure>/g)) {
    const title = m[2].replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const svg = await slideChartSvg(m[1], title).then((x) => x.svg).catch(() => `<span class="wait">Chart: ${esc(title)}</span>`);
    html = html.replace(m[0], `<figure class="slidechart">${svg}</figure>`);
  }
  return html;
}
