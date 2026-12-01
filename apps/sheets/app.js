// Talqava Sheets: spreadsheets that calculate. This page lists the sheet files and opens one (grid.js, editor.js and
// panels.js). Sheets are kept by Office as files (talqava.files), so removing this app keeps every one of them, and
// agents read them through Office's own sheet tool; their changes wait for the owner unless the owner lets them
// through. The formulas are worked out by Office's own sheet engine (sheet-engine.js, window.SheetEngine), so the
// numbers here are the numbers agents and Excel files get.
"use strict";

const $app = document.getElementById("app");
const s = { info: null, open: null, q: "", folder: "", files: [] };

// ---------- ready-made sheets ----------

const C = (ref, v) => `${ref}\t${String(v).replace(/\\/g, "\\\\").replace(/\n/g, "\\n")}`;
const rowsOf = (top, list) => list.flatMap((cells, i) => cells.map((v, j) => (v === null || v === "" ? null : C(`${E.colName(j)}${top + i}`, v))).filter(Boolean));
const TEMPLATES = [
  {
    id: "budget",
    name: "Monthly budget",
    about: "Planned and actual spending, the difference, and a chart.",
    text: () => {
      const items = [["Rent", 1500, 1500], ["Groceries", 600, 640], ["Utilities", 200, 185], ["Transport", 150, 172], ["Insurance", 120, 120], ["Phone and internet", 90, 90], ["Eating out", 200, 265], ["Savings", 500, 500], ["Other", 150, 95]];
      return [
        "!sheet Budget",
        "!freeze 1 0",
        "!col A 190",
        "!col B 110",
        "!col C 110",
        "!col D 160",
        "!style A1:D1 b;fill=#1c7ed6;color=#ffffff",
        "!style A12:D12 b;bt",
        "!fmt B2:D12 money-USD",
        `!when D2:D10 gt\t0\t\tcolor=#b42318`,
        `!when D2:D10 lt\t0\t\tcolor=#2f9e44`,
        "!chart column A1:C10 Planned and actual",
        ...rowsOf(1, [["Item", "Planned", "Actual", "Over (+) or under (-)"]]),
        ...rowsOf(2, items.map(([n, p, a], i) => [n, p, a, `=C${i + 2}-B${i + 2}`])),
        ...rowsOf(12, [["Total", "=SUM(B2:B10)", "=SUM(C2:C10)", "=C12-B12"]]),
      ].join("\n");
    },
  },
  {
    id: "invoice",
    name: "Invoice",
    about: "Lines with quantity and price, tax and a total due.",
    text: () =>
      [
        "!sheet Invoice",
        "!col A 260",
        "!col B 80",
        "!col C 110",
        "!col D 120",
        "!style A1 b;size=20",
        "!row 1 40",
        "!style A9:D9 b;bb;fill=#f1f3f5",
        "!style C16:D18 b",
        "!style C18:D18 bt;size=12",
        "!fmt C10:D18 money-USD",
        "!fmt D17 money-USD",
        "!fmt B17 percent",
        "!fmt B5 date",
        "!fmt B6 date",
        "!check B10:B14 decimal\t0\t\tType how many, 0 or more.",
        ...rowsOf(1, [["Invoice"], [], ["Invoice number", "1001"], ["Bill to", "Client name"], ["Issued", "=TODAY()"], ["Due", "=B5+30"], [], [], ["What", "How many", "Price", "Amount"]]),
        ...rowsOf(10, [["Consulting, hours", 10, 120, "=B10*C10"], ["Travel", 1, 240, "=B11*C11"], ["", "", "", "=B12*C12"], ["", "", "", "=B13*C13"], ["", "", "", "=B14*C14"]]),
        ...rowsOf(16, [["", "", "Subtotal", "=SUM(D10:D14)"], ["", 0.08, "Tax", "=D16*B17"], ["", "", "Total due", "=D16+D17"]]),
      ].join("\n"),
  },
  {
    id: "forecast",
    name: "Cash forecast",
    about: "Six months of money in and out, with the balance carried along.",
    text: () => {
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"];
      const L = (i) => E.colName(i + 1);
      return [
        "!sheet Forecast",
        "!freeze 1 1",
        "!col A 170",
        "!style A1:G1 b;fill=#2f9e44;color=#ffffff;align=center",
        "!style A1 align=left",
        "!style A2 b",
        "!style A9:G9 b;bt",
        "!style A11:G11 b",
        "!fmt B3:G11 money.0-USD",
        `!when B9:G9 lt\t0\t\tcolor=#b42318;b`,
        "!chart column A1:G4 Money in each month",
        ...rowsOf(1, [["", ...months]]),
        "A2\tMoney in",
        ...rowsOf(3, [["Sales", 8000, 8500, 9000, 9500, 9800, 10500], ["Other income", 300, 300, 300, 300, 300, 300]]),
        "A5\tMoney out",
        ...rowsOf(6, [["Wages", 5000, 5000, 5200, 5200, 5200, 5400], ["Rent and bills", 1800, 1800, 1800, 1850, 1850, 1850]]),
        ...rowsOf(8, [["Other costs", 600, 700, 650, 900, 700, 750]]),
        ...rowsOf(9, [["Net", ...months.map((_, i) => `=SUM(${L(i)}3:${L(i)}4)-SUM(${L(i)}6:${L(i)}8)`)]]),
        ...rowsOf(10, [["Starting balance", 12000, ...months.slice(1).map((_, i) => `=${L(i)}11`)]]),
        ...rowsOf(11, [["Balance at month end", ...months.map((_, i) => `=${L(i)}10+${L(i)}9`)]]),
      ].join("\n");
    },
  },
  {
    id: "prices",
    name: "Price list",
    about: "Cost, markup and price for each product, with a margin check.",
    text: () =>
      [
        "!sheet Prices",
        "!freeze 1 0",
        "!col A 200",
        "!style A1:F1 b;fill=#6741d9;color=#ffffff",
        "!fmt C2:C20 money-USD",
        "!fmt D2:D20 percent",
        "!fmt E2:E20 money-USD",
        "!fmt F2:F20 percent.1",
        `!when F2:F20 lt\t0.25\t\tfill=#ffe3e3;color=#b42318`,
        "!filter A1:F7\t{}",
        ...rowsOf(1, [["Product", "Code", "Cost", "Markup", "Price", "Margin"]]),
        ...rowsOf(2, [["Notebook", "NB-01", 2.4, 1.5, "=ROUND(C2*(1+D2),2)", "=(E2-C2)/E2"], ["Pen, pack of 5", "PN-05", 1.1, 1.2, "=ROUND(C3*(1+D3),2)", "=(E3-C3)/E3"], ["Desk lamp", "LM-10", 14, 0.6, "=ROUND(C4*(1+D4),2)", "=(E4-C4)/E4"], ["Backpack", "BP-20", 18.5, 0.9, "=ROUND(C5*(1+D5),2)", "=(E5-C5)/E5"], ["Mug", "MG-02", 3.2, 0.3, "=ROUND(C6*(1+D6),2)", "=(E6-C6)/E6"], ["Planner", "PL-12", 6.75, 1, "=ROUND(C7*(1+D7),2)", "=(E7-C7)/E7"]]),
      ].join("\n"),
  },
  {
    id: "tasks",
    name: "Task tracker",
    about: "Tasks with owners, a status to choose, due dates and late ones in red.",
    text: () =>
      [
        "!sheet Tasks",
        "!freeze 1 0",
        "!col A 260",
        "!col B 120",
        "!col C 110",
        "!col D 110",
        "!col E 70",
        "!style A1:E1 b;fill=#343a40;color=#ffffff",
        "!fmt D2:D50 date",
        "!check C2:C50 list\tTo do,Doing,Waiting,Done",
        "!check D2:D50 date\t\t\tType a date, such as 2026-12-01.",
        "!check E2:E50 checkbox",
        `!when C2:C50 eq\tDone\t\tcolor=#868e96;s`,
        `!when C2:C50 eq\tWaiting\t\tfill=#fff3bf`,
        "!filter A1:E50\t{}",
        ...rowsOf(1, [["Task", "Who", "Status", "Due", "Done"]]),
        ...rowsOf(2, [["Write the plan", "Sam", "Doing", "2026-12-04", "FALSE"], ["Ask for quotes", "Ana", "Waiting", "2026-12-08", "FALSE"], ["Book the room", "Sam", "Done", "2026-11-28", "TRUE"], ["Send the invitations", "Lee", "To do", "2026-12-12", "FALSE"]]),
        ...Array.from({ length: 45 }, (_, i) => C(`E${i + 6}`, "FALSE")),
      ].join("\n"),
  },
  {
    id: "loan",
    name: "Loan payments",
    about: "The monthly payment and a schedule of interest and balance.",
    text: () => {
      const lines = [
        "!sheet Loan",
        "!col A 170",
        "!col B 120",
        "!col C 120",
        "!col D 120",
        "!col E 130",
        "!style A1 b;size=16",
        "!row 1 34",
        "!style A3:A6 b",
        "!style A8:E8 b;fill=#f1f3f5;bb",
        "!fmt B3 money-USD",
        "!fmt B4 percent.2",
        "!fmt B6 money-USD",
        "!fmt B9:E68 money-USD",
        "!name Amount B3",
        "!name Rate B4",
        "!name Years B5",
        "!freeze 8 0",
        ...rowsOf(1, [["Loan payments"], [], ["Amount", 25000], ["Yearly interest", 0.065], ["Years", 5], ["Monthly payment", "=-PMT(Rate/12,Years*12,Amount)"], [], ["Month", "Payment", "Interest", "Principal", "Balance"]]),
      ];
      for (let m = 1; m <= 60; m++) {
        const r = m + 8;
        const prev = m === 1 ? "Amount" : `E${r - 1}`;
        lines.push(C(`A${r}`, `=IF(${m}<=Years*12,${m},"")`), C(`B${r}`, `=IF(A${r}="","",$B$6)`), C(`C${r}`, `=IF(A${r}="","",${prev}*Rate/12)`), C(`D${r}`, `=IF(A${r}="","",B${r}-C${r})`), C(`E${r}`, `=IF(A${r}="","",${prev}-D${r})`));
      }
      return lines.join("\n");
    },
  },
];

// ---------- the home screen ----------

async function showHome() {
  document.body.classList.remove("editing");
  closeMenu();
  const box = h("div", { class: "home" });
  fill($app, box);
  let list;
  try {
    list = await talqava.files.list("sheet");
  } catch (err) {
    return fill(box, h("h1", {}, "Sheets"), h("div", { class: "banner" }, err.message));
  }
  if (ed) return;
  s.files = list.files.filter((f) => f.kind === "sheet").sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  drawHome(box);
}
function drawHome(box) {
  const folders = [...new Set(s.files.map((f) => f.folder).filter(Boolean))].sort();
  const q = h("input", { type: "search", value: s.q, placeholder: "Find a sheet", "aria-label": "Find a sheet", class: "search" });
  const table = h("div", { class: "filelist" });
  const drawList = () => {
    const words = s.q.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = s.files.filter((f) => (!s.folder || f.folder === s.folder) && words.every((w) => `${f.title} ${f.folder} ${f.summary} ${(f.tags ?? []).join(" ")}`.toLowerCase().includes(w)));
    fill(
      table,
      shown.length
        ? h(
            "table",
            {},
            h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Name"), h("th", { scope: "col", class: "wide" }, "Folder"), h("th", { scope: "col" }, "Changed"), h("th", { scope: "col", class: "wide" }, "Who can read it"), h("th", {}, h("span", { class: "sr" }, "More")))),
            h(
              "tbody",
              {},
              shown.map((f) =>
                h(
                  "tr",
                  {},
                  h("td", {}, h("button", { class: "plain link filename", onclick: () => openSheet(f.id) }, f.title || "Untitled"), f.suggestions ? h("span", { class: "pill warn", title: "An agent suggested changes" }, `${f.suggestions} waiting`) : null, f.protected ? h("span", { class: "pill" }, "protected") : null, f.summary ? h("div", { class: "note small summary" }, f.summary) : null),
                  h("td", { class: "wide" }, f.folder || "—"),
                  h("td", {}, `${day(f.updatedAt)}${f.updatedBy ? `, ${f.updatedBy}` : ""}`),
                  h("td", { class: "wide" }, f.private ? "Only you" : f.readers ? String(f.readers) : "Your agents"),
                  h("td", {}, h("button", { class: "plain", "aria-label": `More for ${f.title}`, onclick: (e) => fileMenu(f, e.currentTarget) }, "⋯")),
                ),
              ),
            ),
          )
        : h("p", { class: "note" }, s.files.length ? "No sheet matches." : "No sheets yet. Start one, pick a ready-made one below, or bring in an Excel or CSV file."),
    );
  };
  q.addEventListener("input", () => ((s.q = q.value), drawList()));
  const folderSel = folders.length ? h("select", { "aria-label": "Folder", onchange: (e) => ((s.folder = e.target.value), drawList()) }, h("option", { value: "" }, "Every folder"), folders.map((f) => h("option", { value: f, selected: f === s.folder }, f))) : null;
  const waiting = s.files.filter((f) => f.suggestions);
  const what = h("input", { placeholder: "e.g. A cash forecast for the next three months, with a total for each month", "aria-label": "What the sheet should work out" });
  fill(
    box,
    h("header", { class: "homehead" }, h("div", { class: "grow" }, h("h1", {}, "Sheets"), h("p", { class: "lead" }, "Budgets, forecasts and lists that calculate. Agents read the worked-out numbers, and their changes to your cells wait for you.")), h("div", { class: "row wrap" }, h("button", { class: "primary", onclick: () => newSheet() }, "+ New sheet"), h("button", { onclick: () => importFile() }, "Bring in Excel or CSV"))),
    waiting.length ? h("section", { class: "waiting" }, h("div", { class: "label" }, `Waiting for you (${waiting.length})`), waiting.map((f) => h("button", { class: "card waitcard", onclick: () => openSheet(f.id) }, h("b", {}, f.title), h("span", { class: "note" }, ` ${count(f.suggestions, "change", "changes")} an agent suggested`)))) : null,
    h("section", {}, h("div", { class: "label" }, "Start from"), h("div", { class: "templates" }, h("button", { class: "tplcard blank", onclick: () => newSheet() }, h("span", { class: "tplpic" }, "+"), h("b", {}, "Blank"), h("span", { class: "note small" }, "An empty grid")), TEMPLATES.map((t) => h("button", { class: "tplcard", onclick: () => newSheet(t) }, h("span", { class: `tplpic t-${t.id}` }), h("b", {}, t.name), h("span", { class: "note small" }, t.about))))),
    s.info.hasTeam && can("team.ask")
      ? h("form", { class: "card form askcard", onsubmit: (e) => (e.preventDefault(), askToBuild(what.value)) }, h("b", {}, "Or ask a teammate to build one"), h("div", { class: "row" }, what, h("button", {}, "Write the task")), h("p", { class: "note small" }, "You see the task before it is sent. The sheet appears here when it is done."))
      : null,
    h("section", {}, h("div", { class: "row listhead" }, h("div", { class: "label grow" }, `Your sheets (${s.files.length})`), folderSel, q), table),
  );
  drawList();
}
function fileMenu(f, at) {
  menu(at, [
    { label: "Open", run: () => openSheet(f.id) },
    { label: "Rename…", run: () => renameFile(f) },
    { label: "Move to a folder…", run: () => moveFile(f) },
    { label: "Download as Excel (.xlsx)", run: () => act(() => talqava.files.exportOffice(f.id, "xlsx")) },
    { label: "Who can see it, comments and history", run: () => talqava.ui.openFile(f.id) },
    "-",
    { label: "Remove", run: () => removeFile(f.id, f.title) },
  ]);
}
async function renameFile(f) {
  const out = await ask("Rename", "Name", f.title, "Rename");
  if (out === null) return;
  if (await act(() => talqava.files.update(f.id, { title: out.trim() || "Untitled" }))) showHome();
}
async function moveFile(f) {
  const out = await ask("Move to a folder", "Folder (leave empty for none)", f.folder ?? "", "Move");
  if (out === null) return;
  if (await act(() => talqava.files.update(f.id, { folder: out.trim() }))) showHome();
}
async function newSheet(template = null) {
  if (ed) await flush();
  const out = await act(() => talqava.files.add({ kind: "sheet", title: template ? template.name : "Untitled", ...(template ? { markdown: template.text() } : {}) }));
  if (out) openSheet(out.id);
}
function importFile() {
  const input = h("input", { type: "file", accept: ".xlsx,.csv,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    if (/\.xlsx$/i.test(file.name)) {
      const out = await act(() => talqava.files.importOffice(file, file.name), `Brought in ${file.name}.`);
      if (out?.id) openSheet(out.id);
      return;
    }
    if (file.size > 20_000_000) return banner("That file is larger than 20 MB. Split it into smaller files.");
    const rows = parseCsv(await file.text(), /\.tsv$/i.test(file.name) ? "\t" : "");
    if (rows.length > E.MAX_ROWS) return banner(`That file has ${rows.length.toLocaleString()} rows. A sheet holds up to ${E.MAX_ROWS.toLocaleString()}.`);
    const sh = E.emptySheet(file.name.replace(/\.\w+$/, "").slice(0, 40) || "Sheet 1");
    rows.forEach((line, r) => line.slice(0, E.MAX_COLS).forEach((v, c) => v !== "" && (sh.cells[E.refName(c, r)] = /^[=+@-]/.test(v) && !/^-?[\d.,]+$/.test(v) ? `'${v}` : v)));
    // Headings look like headings and stay in view.
    if (rows.length > 1 && rows[0].every((v) => v && isNaN(Number(v)))) {
      E.setStyle(sh, { c1: 0, r1: 0, c2: Math.min(rows[0].length, E.MAX_COLS) - 1, r2: 0 }, { b: true });
      sh.freeze = { rows: 1, cols: 0 };
    }
    const out = await act(() => talqava.files.add({ kind: "sheet", title: file.name.replace(/\.\w+$/, ""), markdown: E.writeFile({ sheets: [sh], names: {} }) }), `Brought in ${file.name}.`);
    if (out?.id) openSheet(out.id);
  });
  input.click();
}
function askToBuild(text) {
  const t = text.trim();
  if (!t) return banner("Say what the sheet should work out.");
  act(() => talqava.team.ask({ name: `Sheet: ${t}`.slice(0, 80), text: `Build this sheet: ${t}\n\nUse the sheet tool: create a sheet file with a clear title, then fill it with set. Put headings in row 1, one kind of thing in each column, and use formulas for every total so it recalculates. Say in your report where it is and where its numbers came from.` }));
}

// ---------- start ----------

window.addEventListener("mousemove", (e) => ed && dragMove(e));
window.addEventListener("mouseup", () => ed && dragEnd());
window.addEventListener("blur", () => ed && dragEnd());
// Whatever was typed is saved before the page goes.
window.addEventListener("pagehide", () => ed && save());
document.addEventListener("visibilitychange", () => document.hidden && ed && save());

talqava.ready.then(async (info) => {
  s.info = info;
  if (info.open) return openSheet(info.open);
  showHome();
});
