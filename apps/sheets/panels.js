// Talqava Sheets: the side panel (charts, colour rules, checks, named ranges, find and replace, notes, and changes
// agents suggested) and printing.
"use strict";

const RULE_WORDS = {
  gt: "Greater than",
  lt: "Less than",
  ge: "At least",
  le: "At most",
  eq: "Equal to",
  ne: "Not equal to",
  between: "Between",
  notbetween: "Not between",
  contains: "Text contains",
  notcontains: "Text does not contain",
  begins: "Text begins with",
  ends: "Text ends with",
  blank: "Is empty",
  notblank: "Is not empty",
  error: "Is an error",
  duplicate: "Appears more than once",
  unique: "Appears once",
  top: "Among the highest",
  bottom: "Among the lowest",
  above: "Above average",
  below: "Below average",
  scale: "Colour scale, low to high",
};
const RULE_ARGS = { gt: 1, lt: 1, ge: 1, le: 1, eq: 1, ne: 1, contains: 1, notcontains: 1, begins: 1, ends: 1, between: 2, notbetween: 2, top: 1, bottom: 1, scale: 2 };
const CHECK_WORDS = { list: "One of a list", whole: "A whole number", decimal: "A number", date: "A date", length: "Text of a length", checkbox: "A checkbox" };
const PANEL_TITLES = { charts: "Charts", rules: "Colour by rules", checks: "Checks on what is typed", names: "Named ranges", find: "Find and replace", notes: "Notes", waiting: "Changes waiting for you" };

function openPanel(name, replace = false) {
  if (ed.editing && !commitEdit(0, 0)) return;
  ed.panel = ed.panel === name && !replace ? null : name;
  ed.panelReplace = replace;
  drawPanel();
  requestAnimationFrame(() => {
    soon();
    if (name === "find" && ed.panel) ed.panelEl.querySelector("input")?.focus();
  });
}
function drawPanel() {
  const p = ed.panelEl;
  if (!ed.panel) {
    p.hidden = true;
    return soon();
  }
  const keep = p.contains(document.activeElement) && document.activeElement.tagName === "INPUT" ? document.activeElement.dataset.keep : null;
  p.hidden = false;
  const body = { charts: chartsPanel, rules: rulesPanel, checks: checksPanel, names: namesPanel, find: findPanel, notes: notesPanel, waiting: waitingPanel }[ed.panel]();
  fill(p, h("div", { class: "panelhead" }, h("h2", {}, PANEL_TITLES[ed.panel]), h("button", { class: "plain", "aria-label": "Close the panel", onclick: () => ((ed.panel = null), drawPanel(), focusGrid()) }, "×")), body);
  if (keep) p.querySelector(`[data-keep="${keep}"]`)?.focus();
}
const rangeInput = (value, label) => h("input", { value, class: "mono", "aria-label": label, placeholder: "e.g. B2:B20", "data-keep": label });
const readRange = (input) => {
  const r = E.parseRange(input.value.trim().replace(/^.*!/, ""));
  if (!r) throw new Error(`“${input.value}” is not a range. Write it as B2:B20.`);
  return r;
};
const selName = () => E.rangeName(clipRange());

// ---------- charts ----------

function chartsPanel() {
  const sh = sheet();
  const type = h("select", { "aria-label": "Kind of chart" }, E.CHART_TYPES.map((t) => h("option", { value: t }, CHART_WORDS[t])));
  return h(
    "div",
    { class: "panelbody" },
    h("div", { class: "row" }, type, h("button", { class: "small primary", onclick: () => addChart(type.value) }, "Chart the selection")),
    h("p", { class: "note small" }, "Select the cells first, with their headings: labels down the first column, a line or bar for each column after it."),
    sh.charts.length ? null : h("p", { class: "note" }, "This sheet has no charts yet."),
    sh.charts.map((ch, i) => {
      const data = E.chartData(ed.file, ed.value, ed.tab, ch.range);
      const { svg, words } = chartSvg(ch, data, 360, 250);
      const pic = h("div", { class: "chartpic", role: "img", "aria-label": words });
      pic.innerHTML = svg;
      const titleIn = h("input", { value: ch.title, placeholder: "Title", "aria-label": "Chart title", "data-keep": `ct${i}` });
      titleIn.addEventListener("change", () => (before(), (ch.title = titleIn.value.trim().slice(0, 80)), changed()));
      const kind = h("select", { "aria-label": "Kind of chart" }, E.CHART_TYPES.map((t) => h("option", { value: t, selected: t === ch.type }, CHART_WORDS[t])));
      kind.addEventListener("change", () => (before(), (ch.type = kind.value), changed()));
      const rg = rangeInput(E.rangeName(ch.range), `Cells of chart ${i + 1}`);
      rg.addEventListener("change", () => act(() => ((r) => (before(), (ch.range = r), changed()))(readRange(rg))));
      return h(
        "figure",
        { class: "chartcard" },
        pic,
        h("div", { class: "row" }, titleIn),
        h("div", { class: "row" }, kind, rg),
        h("div", { class: "row" }, h("button", { class: "plain small", onclick: () => goTo(E.rangeName(ch.range)) }, "Show the cells"), h("span", { class: "grow" }), h("button", { class: "plain small danger", onclick: () => (before(), sh.charts.splice(i, 1), changed()) }, "Remove")),
      );
    }),
  );
}

// ---------- colour rules ----------

function rulesPanel() {
  const sh = sheet();
  const editing = ed.ruleEdit ?? null;
  const w = editing !== null ? sh.rules[editing] : null;
  const range = rangeInput(w ? E.rangeName(w.range) : selName(), "Cells the rule colours");
  const rule = h("select", { "aria-label": "When" }, E.RULES.map((r) => h("option", { value: r, selected: w ? w.rule === r : r === "gt" }, RULE_WORDS[r])));
  const a = h("input", { value: w?.a ?? "", "aria-label": "Value", "data-keep": "ra" });
  const b = h("input", { value: w?.b ?? "", "aria-label": "Second value", "data-keep": "rb" });
  const lo = h("input", { type: "color", value: w?.rule === "scale" && w.a ? w.a : "#f8696b", "aria-label": "Colour for the lowest" });
  const hi = h("input", { type: "color", value: w?.rule === "scale" && w.b ? w.b : "#63be7b", "aria-label": "Colour for the highest" });
  const fillC = h("input", { type: "color", value: w?.style?.fill || "#ffe3e3", "aria-label": "Fill colour" });
  const textC = h("input", { type: "color", value: w?.style?.color || "#b42318", "aria-label": "Text colour" });
  const useFill = h("input", { type: "checkbox", checked: w ? Boolean(w.style?.fill) : true });
  const useText = h("input", { type: "checkbox", checked: w ? Boolean(w.style?.color) : true });
  const bold = h("input", { type: "checkbox", checked: Boolean(w?.style?.b) });
  const args = h("div", { class: "form" });
  const look = h("div", { class: "form" });
  const shape = () => {
    const n = RULE_ARGS[rule.value] ?? 0;
    const scale = rule.value === "scale";
    a.placeholder = rule.value === "top" || rule.value === "bottom" ? "How many, e.g. 10" : /contains|begins|ends/.test(rule.value) ? "Text" : "A number or text";
    fill(args, scale ? h("div", { class: "row" }, h("label", {}, "Lowest", lo), h("label", {}, "Highest", hi)) : [n >= 1 ? a : null, n >= 2 ? h("span", { class: "note small" }, "and") : null, n >= 2 ? b : null]);
    fill(look, scale ? null : [h("div", { class: "label" }, "Then"), h("label", { class: "check" }, useFill, "Fill", fillC), h("label", { class: "check" }, useText, "Text", textC), h("label", { class: "check" }, bold, "Bold")]);
  };
  rule.addEventListener("change", shape);
  shape();
  const save = () =>
    act(() => {
      const r = readRange(range);
      const scale = rule.value === "scale";
      const style = scale ? {} : { ...(useFill.checked ? { fill: fillC.value } : {}), ...(useText.checked ? { color: textC.value } : {}), ...(bold.checked ? { b: true } : {}) };
      if (!scale && !Object.keys(style).length) throw new Error("Choose how matching cells look.");
      const next = { range: r, rule: rule.value, a: scale ? lo.value : (RULE_ARGS[rule.value] ?? 0) >= 1 ? a.value.trim() : "", b: scale ? hi.value : (RULE_ARGS[rule.value] ?? 0) >= 2 ? b.value.trim() : "", style };
      if ((RULE_ARGS[rule.value] ?? 0) >= 1 && !scale && next.a === "") throw new Error("Fill in the value to compare with.");
      before();
      if (editing !== null) sh.rules[editing] = next;
      else sh.rules.push(next);
      ed.ruleEdit = null;
      changed();
    });
  const describe = (x) => `${RULE_WORDS[x.rule]}${x.rule === "scale" ? "" : x.a !== "" ? ` ${x.a}` : ""}${x.b !== "" && x.rule !== "scale" ? ` and ${x.b}` : ""}`;
  return h(
    "div",
    { class: "panelbody" },
    sh.rules.length
      ? h(
          "ol",
          { class: "plainlist" },
          sh.rules.map((x, i) =>
            h(
              "li",
              { class: `ruleitem ${editing === i ? "on" : ""}` },
              h("span", { class: "swatch big", style: x.rule === "scale" ? `background:linear-gradient(90deg,${x.a || "#f8696b"},${x.b || "#63be7b"})` : `background:${x.style.fill || "transparent"};color:${x.style.color || "inherit"};font-weight:${x.style.b ? 700 : 400}` }, "Aa"),
              h("button", { class: "plain grow left", onclick: () => ((ed.ruleEdit = i), drawPanel()) }, h("b", { class: "mono" }, E.rangeName(x.range)), " ", describe(x)),
              h("button", { class: "plain small", "aria-label": "Earlier", disabled: i === 0 || null, onclick: () => (before(), sh.rules.splice(i - 1, 0, sh.rules.splice(i, 1)[0]), changed()) }, "↑"),
              h("button", { class: "plain small danger", "aria-label": `Remove the rule on ${E.rangeName(x.range)}`, onclick: () => (before(), sh.rules.splice(i, 1), (ed.ruleEdit = null), changed()) }, "×"),
            ),
          ),
        )
      : h("p", { class: "note" }, "No rules on this sheet. A rule colours cells by what is in them, and keeps doing so as the numbers change."),
    h("div", { class: "card form" }, h("b", {}, editing !== null ? "Change the rule" : "A new rule"), h("label", {}, "Cells", range), h("label", {}, "When the value is", rule), args, look, h("div", { class: "row" }, h("button", { class: "small primary", onclick: save }, editing !== null ? "Save the rule" : "Add the rule"), editing !== null ? h("button", { class: "small plain", onclick: () => ((ed.ruleEdit = null), drawPanel()) }, "Cancel") : null)),
    h("p", { class: "note small" }, "Later rules win when two colour the same cell."),
  );
}

// ---------- checks ----------

function checksPanel() {
  const sh = sheet();
  const range = rangeInput(selName(), "Cells to check");
  const kind = h("select", { "aria-label": "What may be typed" }, E.CHECKS.map((k) => h("option", { value: k }, CHECK_WORDS[k])));
  const a = h("input", { "aria-label": "First value", "data-keep": "ka" });
  const b = h("input", { "aria-label": "Second value", "data-keep": "kb" });
  const msg = h("input", { placeholder: "What to say when it is refused (optional)", "aria-label": "Message", maxlength: 200, "data-keep": "km" });
  const args = h("div", { class: "form" });
  const shape = () => {
    const k = kind.value;
    a.placeholder = k === "list" ? "The choices, with commas: Paid, Owed, Late" : k === "date" ? "From, e.g. 2026-01-01" : k === "length" ? "Fewest characters" : "Lowest";
    b.placeholder = k === "date" ? "To, e.g. 2026-12-31" : k === "length" ? "Most characters" : "Highest";
    fill(args, k === "checkbox" ? h("p", { class: "note small" }, "Each cell shows a box to tick.") : [h("label", {}, k === "list" ? "Choices" : "From (leave empty for no lowest)", a), k === "list" ? null : h("label", {}, "To (leave empty for no highest)", b)]);
  };
  kind.addEventListener("change", shape);
  shape();
  const add = () =>
    act(() => {
      const r = readRange(range);
      if (kind.value === "list" && !E.choicesOf({ a: a.value }).length) throw new Error("Write the choices, with commas between them.");
      before();
      sh.checks.push({ range: r, kind: kind.value, a: kind.value === "checkbox" ? "" : a.value.trim(), b: kind.value === "checkbox" || kind.value === "list" ? "" : b.value.trim(), message: msg.value.trim() });
      if (kind.value === "checkbox") for (let rr = r.r1; rr <= Math.min(r.r2, r.r1 + 2000); rr++) for (let c = r.c1; c <= Math.min(r.c2, r.c1 + 50); c++) if (typeof ed.value(ed.tab, c, rr) !== "boolean") sh.cells[refOf(c, rr)] = "FALSE";
      changed();
    });
  const describe = (x) => `${CHECK_WORDS[x.kind]}${x.kind === "list" ? `: ${E.choicesOf(x).join(", ")}` : x.a || x.b ? `${x.a ? ` from ${x.a}` : ""}${x.b ? ` to ${x.b}` : ""}` : ""}`;
  // Cells already holding something a check would refuse.
  const bad = [];
  for (const x of sh.checks) for (const [c, r, ref] of filledIn(x.range)) if (E.checkAt(sh, c, r) === x && E.refuse(x, sh.cells[ref])) bad.push(ref);
  return h(
    "div",
    { class: "panelbody" },
    sh.checks.length
      ? h(
          "ul",
          { class: "plainlist" },
          sh.checks.map((x, i) => h("li", { class: "ruleitem" }, h("button", { class: "plain grow left", onclick: () => goTo(E.rangeName(x.range)) }, h("b", { class: "mono" }, E.rangeName(x.range)), " ", describe(x)), h("button", { class: "plain small danger", "aria-label": `Remove the check on ${E.rangeName(x.range)}`, onclick: () => (before(), sh.checks.splice(i, 1), changed()) }, "×"))),
        )
      : h("p", { class: "note" }, "No checks on this sheet. A check refuses what does not fit, such as a date in a column of amounts, or offers a list to choose from."),
    bad.length ? h("p", { class: "problem" }, `${count(bad.length, "cell already holds", "cells already hold")} something its check would refuse: `, bad.slice(0, 12).map((ref, i) => [i ? ", " : "", h("button", { class: "plain link", onclick: () => goTo(ref) }, ref)]), bad.length > 12 ? "…" : "") : null,
    h("div", { class: "card form" }, h("b", {}, "A new check"), h("label", {}, "Cells", range), h("label", {}, "What may be typed", kind), args, msg, h("button", { class: "small primary", onclick: add }, "Add the check")),
  );
}

// ---------- named ranges ----------

function namesPanel() {
  const names = Object.values(ed.file.names).sort((a, b) => a.label.localeCompare(b.label));
  const label = h("input", { placeholder: "e.g. Revenue", "aria-label": "Name", maxlength: 60, "data-keep": "nl" });
  const range = rangeInput(selName(), "Cells it names");
  const add = () =>
    act(() => {
      const n = label.value.trim();
      if (!E.goodRangeName(n)) throw new Error("A name starts with a letter and has only letters, digits, dots and _, and does not look like a cell (such as AB12).");
      if (ed.file.names[n.toUpperCase()]) throw new Error(`“${n}” already names ${E.rangeName(ed.file.names[n.toUpperCase()].range)}.`);
      const r = readRange(range);
      before();
      ed.file.names[n.toUpperCase()] = { sheet: sheet().name, range: r, label: n };
      changed();
    });
  return h(
    "div",
    { class: "panelbody" },
    names.length
      ? h(
          "ul",
          { class: "plainlist" },
          names.map((n) => h("li", { class: "ruleitem" }, h("button", { class: "plain grow left", onclick: () => goTo(n.label) }, h("b", {}, n.label), " ", h("span", { class: "mono note" }, `${ed.file.sheets.length > 1 ? `${n.sheet}!` : ""}${E.rangeName(n.range)}`)), h("button", { class: "plain small danger", "aria-label": `Remove the name ${n.label}`, onclick: () => (before(), delete ed.file.names[n.label.toUpperCase()], changed()) }, "×"))),
        )
      : h("p", { class: "note" }, "No names yet. A name stands for a range in formulas, so =SUM(Revenue) reads better than =SUM(B2:B13)."),
    h("div", { class: "card form" }, h("b", {}, "Name some cells"), h("label", {}, "Name", label), h("label", {}, "Cells", range), h("button", { class: "small primary", onclick: add }, "Add the name")),
    h("p", { class: "note small" }, "Formulas that use a name you remove show #NAME?."),
  );
}

// ---------- find and replace ----------

function findPanel() {
  const f = (ed.find ??= { q: "", with: "", caseful: false, whole: false, formulas: false, all: false, at: -1, hits: [] });
  const q = h("input", { value: f.q, placeholder: "Find", "aria-label": "Find", "data-keep": "fq" });
  const rep = h("input", { value: f.with, placeholder: "Replace with", "aria-label": "Replace with", "data-keep": "fw" });
  const opt = (key, text) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: f[key], onchange: (e) => ((f[key] = e.target.checked), search(), drawPanel()) }), text);
  const results = h("div", { class: "hits" });
  const test = (text) => {
    const a = f.caseful ? text : text.toLowerCase();
    const b = f.caseful ? f.q : f.q.toLowerCase();
    return f.whole ? a === b : a.includes(b);
  };
  const search = () => {
    f.hits = [];
    if (!f.q) return;
    ed.file.sheets.forEach((sh, si) => {
      if (!f.all && si !== ed.tab) return;
      const refs = Object.keys(sh.cells).map((ref) => [ref, E.parseRef(ref)]).filter(([, p]) => p).sort((x, y) => x[1].row - y[1].row || x[1].col - y[1].col);
      for (const [ref, p] of refs) {
        const raw = sh.cells[ref];
        const text = f.formulas || !raw.startsWith("=") ? raw : ed.value.shown(si, p.col, p.row);
        if (test(text)) f.hits.push({ si, ref, col: p.col, row: p.row, text });
      }
    });
    f.at = -1;
  };
  const show = () =>
    fill(
      results,
      !f.q ? null : f.hits.length ? h("p", { class: "note small" }, `${count(f.hits.length, "cell", "cells")} found`) : h("p", { class: "note small" }, "Nothing found."),
      f.hits.slice(0, 300).map((x, i) => h("button", { class: `plain hit ${i === f.at ? "on" : ""}`, onclick: () => jump(i) }, h("b", { class: "mono" }, `${f.all && ed.file.sheets.length > 1 ? `${ed.file.sheets[x.si].name}!` : ""}${x.ref}`), " ", h("span", { class: "note" }, x.text.slice(0, 60)))),
    );
  const jump = (i) => {
    if (!f.hits.length) return;
    f.at = (i + f.hits.length) % f.hits.length;
    const x = f.hits[f.at];
    if (x.si !== ed.tab) switchTab(x.si, true);
    select(x.col, x.row);
    show();
  };
  q.addEventListener("input", () => ((f.q = q.value), search(), show()));
  q.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), jump(f.at + (e.shiftKey ? -1 : 1))));
  rep.addEventListener("input", () => (f.with = rep.value));
  const swap = (raw) => {
    if (f.whole) return f.with;
    const re = new RegExp(f.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), f.caseful ? "g" : "gi");
    return raw.replace(re, () => f.with);
  };
  const replaceIn = (list) => {
    const changes = list.filter((x) => f.formulas || !ed.file.sheets[x.si].cells[x.ref].startsWith("="));
    if (!changes.length) return talqava.ui.toast(f.formulas ? "Nothing to replace." : "Only values are replaced. Tick “Look inside formulas” to change formulas too.");
    before();
    for (const x of changes) {
      const sh = ed.file.sheets[x.si];
      const next = swap(sh.cells[x.ref]);
      if (next === "") delete sh.cells[x.ref];
      else sh.cells[x.ref] = next;
    }
    changed();
    talqava.ui.toast(`Replaced in ${count(changes.length, "cell", "cells")}.`);
    search();
    show();
  };
  search();
  show();
  return h(
    "div",
    { class: "panelbody" },
    h("div", { class: "form" }, q, h("div", { class: "row" }, h("button", { class: "small", onclick: () => jump(f.at - 1) }, "Previous"), h("button", { class: "small", onclick: () => jump(f.at + 1) }, "Next")), rep, h("div", { class: "row" }, h("button", { class: "small", onclick: () => f.at >= 0 && replaceIn([f.hits[f.at]]) }, "Replace"), h("button", { class: "small", onclick: () => replaceIn(f.hits) }, "Replace all")), opt("caseful", "Match capitals"), opt("whole", "The whole cell"), opt("formulas", "Look inside formulas"), opt("all", "Every sheet")),
    results,
  );
}

// ---------- notes ----------

function notesPanel() {
  const all = ed.file.sheets.flatMap((sh, si) => Object.entries(sh.notes ?? {}).map(([ref, text]) => ({ si, ref, text })));
  return h(
    "div",
    { class: "panelbody" },
    all.length ? null : h("p", { class: "note" }, `No notes yet. Select a cell and press ${KEY}K to add one.`),
    h(
      "ul",
      { class: "plainlist" },
      all.map((n) => h("li", {}, h("button", { class: "plain hit", onclick: () => (n.si !== ed.tab && switchTab(n.si, true), goTo(n.ref)) }, h("b", { class: "mono" }, `${ed.file.sheets.length > 1 ? `${ed.file.sheets[n.si].name}!` : ""}${n.ref}`), h("span", { class: "notetext" }, n.text)))),
    ),
  );
}

// ---------- changes agents suggested ----------

function waitingPanel() {
  const diffs = ed.waitDiffs ?? [];
  const label = (c) => {
    const sh = ed.file.sheets.find((x) => x.name === c.sheet);
    const p = E.parseRef(c.ref);
    if (!sh || !p || p.col === 0) return "";
    const head = sh.cells[refOf(0, p.row)];
    return head && !head.startsWith("=") ? head : "";
  };
  return h(
    "div",
    { class: "panelbody" },
    diffs.length ? h("p", { class: "note small" }, "Cells an agent wants to change are outlined in the grid. Nothing changes until you accept.") : h("p", { class: "note" }, "Nothing is waiting. When an agent suggests a change to this sheet, it shows here."),
    diffs.map(({ g, cells }) =>
      h(
        "div",
        { class: "card form" },
        h("div", {}, h("b", {}, g.author), g.note ? h("span", { class: "note" }, `: ${g.note}`) : null),
        h("div", { class: "note small" }, day(g.createdAt), g.stale ? ", made on an older version of the sheet" : ""),
        h(
          "table",
          { class: "difftable" },
          h(
            "tbody",
            {},
            cells.slice(0, 60).map((c) =>
              h(
                "tr",
                {},
                h("td", {}, c.setting ? h("span", { class: c.unlocks ? "warn" : "" }, ed.file.sheets.length > 1 ? `${c.sheet}: setting` : "Setting") : c.ref ? h("button", { class: "plain link mono", onclick: () => goTo(`${ed.file.sheets.length > 1 ? `'${c.sheet}'!` : ""}${c.ref}`) }, `${ed.file.sheets.length > 1 ? `${c.sheet}!` : ""}${c.ref}`) : c.sheet, label(c) ? h("div", { class: "note small" }, label(c)) : null),
                h("td", { class: "mono" }, h("s", { class: "from" }, c.from || "(empty)"), " → ", h("span", { class: "to" }, c.to || "(empty)")),
              ),
            ),
          ),
        ),
        cells.length > 60 ? h("p", { class: "note small" }, `and ${cells.length - 60} more`) : null,
        cells.some((c) => c.unlocks) ? h("p", { class: "note small warn" }, "This change takes the lock off cells you locked, so it can't be accepted. Decline it, or ask the agent to leave the locks as they are.") : null,
        h("div", { class: "row" }, cells.some((c) => c.unlocks) ? null : h("button", { class: "small primary", onclick: () => decide(g, "accept") }, cells.length === 1 ? "Accept" : `Accept all ${cells.length}`), h("button", { class: "small", onclick: () => decide(g, "decline") }, "Decline")),
      ),
    ),
  );
}
async function decide(g, decision) {
  const id = ed.id;
  if (ed.editing) commitEdit(0, 0);
  await flush();
  try {
    await talqava.files.decide(g.id, decision);
  } catch (err) {
    if (decision !== "accept" || !(await talqava.ui.confirm("Use the agent's version?", `${err.message} If you accept anyway, the agent's version of the sheet replaces yours, and yours stays in the file's history.`, "Use the agent's version"))) return banner(err.message);
    if ((await act(() => talqava.files.decide(g.id, decision, true))) === null) return;
  }
  talqava.ui.toast(decision === "accept" ? "Accepted." : "Declined.");
  // The file may have changed: open it again as it now is.
  const keep = { tab: ed.tab, sel: ed.sel, panel: ed.panel };
  await openSheet(id);
  if (ed?.id === id && ed.file.sheets[keep.tab]) {
    if (keep.tab !== ed.tab) switchTab(keep.tab, true);
    setSel(keep.sel);
    ed.panel = ed.suggestions.length ? keep.panel : null;
    drawPanel();
    render();
  }
}

// ---------- printing ----------

async function printSheet() {
  if (ed.editing && !commitEdit(0, 0)) return;
  const what = h("select", { "aria-label": "What to print" }, h("option", { value: "sheet" }, "This sheet"), area(ed.sel) > 1 ? h("option", { value: "sel" }, `The selected cells (${selName()})`) : null, ed.file.sheets.length > 1 ? h("option", { value: "all" }, "Every sheet") : null);
  const grid = h("input", { type: "checkbox", checked: true });
  const heads = h("input", { type: "checkbox" });
  const wide = h("select", { "aria-label": "Page" }, h("option", { value: "portrait" }, "Upright"), h("option", { value: "landscape" }, "Sideways"));
  const charts = h("input", { type: "checkbox", checked: true });
  const out = await dialog("Print or save as PDF", h("div", { class: "form" }, h("label", {}, "Print", what), h("label", {}, "Page", wide), h("label", { class: "check" }, grid, "Lines between cells"), h("label", { class: "check" }, heads, "Column letters and row numbers"), h("label", { class: "check" }, charts, "Charts"), h("p", { class: "note small" }, "To keep a PDF, choose “Save as PDF” in the print box.")), ["Print", () => ({ what: what.value, grid: grid.checked, heads: heads.checked, wide: wide.value, charts: charts.checked })]);
  focusGrid();
  if (!out) return;
  const parts = [];
  const list = out.what === "all" ? ed.file.sheets.map((x, i) => [x, i]).filter(([x]) => !x.hidden) : [[sheet(), ed.tab]];
  for (const [sh, si] of list) {
    const used = E.extent(sh);
    const rg = out.what === "sel" ? clipRange() : { c1: 0, r1: 0, c2: Math.max(0, used.cols), r2: Math.max(0, used.rows) };
    parts.push(printTable(sh, si, rg, out));
    if (out.charts) for (const ch of sh.charts) parts.push(`<div class="chart">${chartSvg(ch, E.chartData(ed.file, ed.value, si, ch.range), 640, 340).svg}</div>`);
  }
  const css = `@page{size:${out.wide};margin:12mm}body{font:10pt/1.3 -apple-system,"Segoe UI",system-ui,sans-serif;color:#111;margin:0}h1{font-size:14pt;margin:0 0 8px}h2{font-size:12pt;margin:14px 0 6px}table{border-collapse:collapse;table-layout:fixed}td,th{padding:2px 5px;vertical-align:bottom;overflow:hidden;white-space:nowrap}td.wrap{white-space:pre-wrap}table.grid td{border:1px solid #d0d0d0}th{background:#f1f3f2;font-weight:600;color:#555;border:1px solid #d0d0d0;font-size:8pt}.num{text-align:right}.bool{text-align:center}.chart{break-inside:avoid;margin:12px 0}.chart svg{width:640px;height:340px}.charttitle{font-weight:600;font-size:13px}.chartaxis{font-size:10px;fill:#555}.chartgrid{stroke:#e4e4e4}.chartgrid.zero{stroke:#999}.chartpct{font-size:11px;fill:#fff;font-weight:600}.chartmuted{fill:#888}.sheet+.sheet{break-before:page}`;
  const html = `<style>${css}</style><h1>${esc(ed.page.title)}</h1>${parts.join("")}`;
  act(() => talqava.ui.print(html, ed.page.title));
}
function printTable(sh, si, rg, opt) {
  const cols = [];
  for (let c = rg.c1; c <= rg.c2; c++) if (!sh.hiddenCols.includes(c)) cols.push(c);
  const hidden = new Set([...sh.hiddenRows, ...E.filteredRows(sh, si, ed.value)]);
  const covered = new Set();
  let rows = "";
  for (let r = rg.r1; r <= rg.r2; r++) {
    if (hidden.has(r)) continue;
    let tds = opt.heads ? `<th>${r + 1}</th>` : "";
    for (const c of cols) {
      if (covered.has(`${c}:${r}`)) continue;
      const m = E.mergeAt(sh, c, r);
      let span = "";
      if (m) {
        if (m.c1 !== c || m.r1 !== r) continue;
        for (let y = m.r1; y <= m.r2; y++) for (let x = m.c1; x <= m.c2; x++) covered.add(`${x}:${y}`);
        span = ` colspan="${m.c2 - m.c1 + 1}" rowspan="${m.r2 - m.r1 + 1}"`;
      }
      const v = ed.value(si, c, r);
      const st = { ...E.styleAt(sh, c, r), ...(ed.look(si, c, r) ?? {}) };
      const css = [st.fill && `background:${st.fill}`, st.color && `color:${st.color}`, st.b && "font-weight:700", st.i && "font-style:italic", (st.u || st.s) && `text-decoration:${st.u ? "underline " : ""}${st.s ? "line-through" : ""}`, st.size && `font-size:${st.size}pt`, st.align && `text-align:${st.align}`, st.valign && `vertical-align:${st.valign}`, st.font === "mono" && "font-family:monospace", st.font === "serif" && "font-family:Georgia,serif", st.bt && `border-top:1px solid ${st.bc || "#000"}`, st.bb && `border-bottom:1px solid ${st.bc || "#000"}`, st.bl && `border-left:1px solid ${st.bc || "#000"}`, st.br && `border-right:1px solid ${st.bc || "#000"}`].filter(Boolean).join(";");
      const cls = [typeof v === "number" ? "num" : typeof v === "boolean" ? "bool" : "", st.wrap ? "wrap" : ""].filter(Boolean).join(" ");
      const text = sh.cells[refOf(c, r)] === undefined ? "" : ed.value.shown(si, c, r);
      tds += `<td${span}${cls ? ` class="${cls}"` : ""}${css ? ` style="${css}"` : ""}>${esc(text)}</td>`;
    }
    rows += `<tr style="height:${sh.rows[r] ?? ROW_H}px">${tds}</tr>`;
  }
  const colgroup = `<colgroup>${opt.heads ? '<col style="width:32px">' : ""}${cols.map((c) => `<col style="width:${sh.cols[c] ?? COL_W}px">`).join("")}</colgroup>`;
  const head = opt.heads ? `<tr><th></th>${cols.map((c) => `<th>${E.colName(c)}</th>`).join("")}</tr>` : "";
  return `<section class="sheet">${ed.file.sheets.length > 1 ? `<h2>${esc(sh.name)}</h2>` : ""}<table class="${opt.grid ? "grid" : ""}">${colgroup}${head}${rows}</table></section>`;
}
