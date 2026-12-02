// The Sheets engine (public/sheet-engine.js): functions, formats, styles, moving formulas, inserting and deleting rows,
// sorting, filling series, rules, checks and charts. The requirement each test covers is in docs/sheets.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as e from "../../public/sheet-engine.js";

const sheetOf = (text: string) => {
  const file = e.parseFile(text);
  const value = e.compute(file);
  return { file, value, at: (ref: string, si = 0) => ((p) => value.shown(si, p!.col, p!.row))(e.parseRef(ref)) };
};

test("S8: about 150 functions work as in Excel, and their errors read plainly", () => {
  assert.ok(e.FUNCTION_NAMES.length >= 150, `${e.FUNCTION_NAMES.length} functions`);
  const { at } = sheetOf(
    [
      "B1\t1",
      "B2\t2",
      "B3\t3",
      "C1\tx",
      "C2\ty",
      "C3\tz",
      "A1\t=DATE(2026,1,31)",
      "A2\t=EDATE(A1,1)",
      "A3\t=EOMONTH(A1,1)",
      "A4\t=NETWORKDAYS(A1,A2)",
      'A5\t=DATEDIF(A1,A2,"D")',
      'A6\t=XLOOKUP(2,B1:B3,C1:C3,"none")',
      "A7\t=INDEX(C1:C3,3)",
      'A8\t=MATCH("y",C1:C3,0)',
      'A9\t=COUNTIFS(B1:B3,">1",C1:C3,"<>y")',
      "A10\t=SUMPRODUCT(B1:B3,B1:B3)",
      'A11\t=IFS(B1>5,"big",TRUE,"small")',
      'A12\t=SWITCH(B2,1,"one",2,"two")',
      "A13\t=ISERROR(1/0)",
      'A14\t=TEXT(1234.5,"#,##0.00")',
      'A15\t=PROPER("hello wORLD")',
      "A16\t=ROW()",
      "A17\t=SUBTOTAL(9,B1:B3)",
      "A18\t=ROUND(STDEV.S(B1:B3),4)",
      "A19\t=MEDIAN(1,2,3,4)",
      'A20\t=IFNA(VLOOKUP(9,B1:C3,2,FALSE),"-")',
      "A21\t=ROUND(PMT(5%/12,360,-200000),2)",
      "A22\t=IRR({-100,30,40,50})",
      "A23\t=SUM(B:B)",
      'A24\t=VLOOKUP("Y",C1:C3,1,FALSE)',
      "A25\t=NA()",
      "A26\t=SQRT(-1)",
      'A27\t=SUMIF(C1:C3,"?",B1:B3)',
      'A28\t=TEXTJOIN(", ",TRUE,C1:C3)',
      'A29\t=LEFT("Talqava",3)&MID("Talqava",4,2)',
      "A30\t=WEEKDAY(A1,2)",
    ].join("\n"),
  );
  assert.deepEqual(
    Array.from({ length: 30 }, (_, i) => at(`A${i + 1}`)),
    ["31 Jan 2026", "28 Feb 2026", "28 Feb 2026", "20", "28", "y", "z", "2", "1", "14", "small", "two", "TRUE", "1,234.50", "Hello World", "16", "6", "1", "2.5", "-", "1,073.64", "8.9%", "6", "y", "#N/A", "#NUM!", "6", "x, y, z", "Talqa", "6"],
  );
});

test("S9: what is typed picks its own format; formats carry decimals and a currency", () => {
  const { at, value } = sheetOf("A1\t$1,200\nA2\t12%\nA3\t2026-12-01\nA4\t=A1*2\nA5\t=A3+30\nA6\t=A3-DATE(2026,1,1)\nA7\t14:30\nA8\t'00123\nA9\t1.5e3");
  assert.deepEqual(["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9"].map((r) => at(r)), ["$1,200.00", "12%", "1 Dec 2026", "$2,400.00", "31 Dec 2026", "334", "14:30", "00123", "1.50E+3"]);
  assert.equal(value(0, 0, 7), "00123");
  assert.equal(e.show(1234.567, "money.0-EUR"), "€1,235");
  assert.equal(e.show(-5, "money-GBP"), "-£5.00");
  assert.equal(e.show(0.1234, "percent.2"), "12.34%");
  assert.equal(e.show(1234.5, "number.0"), "1,235");
  assert.ok(e.goodFormat("money.2-USD") && !e.goodFormat("percent-USD") && !e.goodFormat("fancy"));
  // A cell formatted as text keeps a formula as text.
  const t = e.parseFile("!fmt A1 text\nA1\t=1+1");
  assert.equal(e.compute(t)(0, 0, 0), "=1+1");
});

test("S10 and S17: styles, merges, widths, freezes, notes, names, rules and checks survive the file's text", () => {
  const file = e.emptyFile();
  const s = file.sheets[0];
  e.setStyle(s, e.parseRange("A1:B2")!, { b: true, fill: "#ffeeaa" });
  e.setStyle(s, e.parseRange("A1:C3")!, { b: true, fill: "#000000", align: "center" });
  // A later style that covers an earlier one replaces it in the file.
  assert.equal(s.styles.length, 1);
  assert.deepEqual(e.styleAt(s, 0, 0), { b: true, fill: "#000000", align: "center" });
  e.setStyle(s, e.parseRange("A1")!, { b: false });
  assert.deepEqual(e.styleAt(s, 0, 0), { fill: "#000000", align: "center" });
  s.merges = [e.parseRange("A5:C5")!];
  s.freeze = { rows: 1, cols: 1 };
  s.cols = { 0: 180 };
  s.rows = { 4: 40 };
  s.hiddenCols = [3];
  s.tabColor = "#22c55e";
  s.rules = [{ range: e.parseRange("B2:B9")!, rule: "lt", a: "0", b: "", style: { color: "#b42318" } }];
  s.checks = [{ range: e.parseRange("C2:C9")!, kind: "list", a: "Paid,Owed", b: "", message: "" }];
  s.notes = { B2: "Checked\twith the bank" };
  s.filter = { range: e.parseRange("A1:C9")!, hide: { 2: ["Owed"] } };
  file.names = { REV: { sheet: "Sheet 1", range: e.parseRange("B2:B9")!, label: "Rev" } };
  const text = e.writeFile(file);
  assert.equal(e.writeFile(e.parseFile(text)), text);
  const back = e.parseFile(`${text}B2\t5\nB3\t-2\nC3\tOwed\nD1\t=SUM(Rev)\n`);
  const value = e.compute(back);
  assert.equal(value(0, 3, 0), 3);
  assert.deepEqual(e.rulesFor(back, value)(0, 1, 2), { color: "#b42318" });
  assert.equal(e.rulesFor(back, value)(0, 1, 1), null);
  assert.equal(e.refuse(e.checkAt(back.sheets[0], 2, 3), "Late"), "Choose one of: Paid, Owed.");
  assert.equal(e.refuse(e.checkAt(back.sheets[0], 2, 3), "paid"), null);
  assert.deepEqual([...e.filteredRows(back.sheets[0], 0, value)], [2]);
  assert.equal(e.mergeAt(back.sheets[0], 1, 4)?.c2, 2);
  assert.equal(back.sheets[0].notes.B2, "Checked\twith the bank");
  // An older file, and lines this Office does not know, still read.
  assert.deepEqual(e.parseFile("!sheet Old\n!someday A1\nA1\t5\n").sheets[0].cells, { A1: "5" });
  assert.ok(!e.goodRangeName("A1") && !e.goodRangeName("TRUE") && e.goodRangeName("Revenue_2026"));
});

test("S11 and S12: rules colour cells by value, duplicates and scales; checks refuse wrong entries", () => {
  const file = e.parseFile("A1\t5\nA2\t5\nA3\t9\nA4\t1\n!when A1:A4 duplicate\t\t\tfill=#fee2e2\n!when A1:A4 top\t1\t\tb\n!when A1:A4 scale\t#ff0000\t#00ff00\t");
  const look = e.rulesFor(file, e.compute(file));
  assert.equal(look(0, 0, 0)?.fill, "#808000");
  assert.equal(look(0, 0, 2)?.b, true);
  assert.equal(look(0, 0, 2)?.fill, "#00ff00");
  assert.equal(look(0, 0, 3)?.fill, "#ff0000");
  const whole = { kind: "whole", a: "1", b: "10", message: "", range: e.parseRange("A1")! };
  assert.match(e.refuse(whole, "11")!, /whole number from 1 to 10/);
  assert.equal(e.refuse(whole, "7"), null);
  assert.match(e.refuse({ ...whole, kind: "date", a: "", b: "" }, "soon")!, /a date/);
  assert.equal(e.refuse({ ...whole, kind: "checkbox" }, "TRUE"), null);
});

test("S4 and S5: formulas move as they are copied, and the fill handle continues series", () => {
  assert.equal(e.moveFormula('=SUM(A1:B2)+$C$3+Sheet2!D4+"A1"+LOG10(A1)', 1, 2), '=SUM(B3:C4)+$C$3+Sheet2!E6+"A1"+LOG10(B3)');
  assert.equal(e.moveFormula("=A1", 0, -1), "=#REF!");
  assert.equal(e.moveFormula("='My Sheet'!A$1+SUM(B:B)", 1, 1), "='My Sheet'!B$1+SUM(C:C)");
  assert.deepEqual(e.fillSeries(["1", "3"], 3), ["5", "7", "9"]);
  assert.deepEqual(e.fillSeries(["7"], 2), ["7", "7"]);
  assert.deepEqual(e.fillSeries(["Jan"], 2), ["Feb", "Mar"]);
  assert.deepEqual(e.fillSeries(["Monday", "Tuesday"], 2), ["Wednesday", "Thursday"]);
  assert.deepEqual(e.fillSeries(["2026-01-30"], 2), ["2026-01-31", "2026-02-01"]);
  assert.deepEqual(e.fillSeries(["Week 1"], 2), ["Week 2", "Week 3"]);
});

test("S7: inserting and deleting rows mends every formula that points across them, on every sheet", () => {
  const file = e.parseFile("!sheet One\nA1\t1\nA2\t2\nA3\t=SUM(A1:A2)\nA4\t=A2*2\n!lock A1:A4\n!sheet Two\nA1\t=One!A3+One!A4");
  e.shiftLines(file, 0, "row", 1, 1);
  assert.deepEqual(file.sheets[0].cells, { A1: "1", A3: "2", A4: "=SUM(A1:A3)", A5: "=A3*2" });
  assert.equal(file.sheets[1].cells.A1, "=One!A4+One!A5");
  assert.equal(e.rangeName(file.sheets[0].locks[0]), "A1:A5");
  e.shiftLines(file, 0, "row", 2, -1);
  assert.deepEqual(file.sheets[0].cells, { A1: "1", A3: "=SUM(A1:A2)", A4: "=#REF!*2" });
  e.shiftLines(file, 0, "col", 0, 1);
  assert.deepEqual(file.sheets[0].cells, { B1: "1", B3: "=SUM(B1:B2)", B4: "=#REF!*2" });
  assert.equal(file.sheets[1].cells.A1, "=One!B3+One!B4");
  e.renameSheet(file, 0, "Costs 2026");
  assert.equal(file.sheets[1].cells.A1, "='Costs 2026'!B3+'Costs 2026'!B4");
  assert.throws(() => e.renameSheet(file, 1, "costs 2026"), /already a sheet/);
  assert.equal(e.copySheet(file, 0), 1);
  assert.equal(file.sheets[1].name, "Costs 2026 copy");
});

test("S13: sorting keeps a header row, moves formulas with their row, and puts empty cells last", () => {
  const file = e.parseFile("A1\tName\nB1\tAmt\nA2\tb\nB2\t3\nA3\ta\nB3\t1\nA4\tc\nC2\t=B2*2\nC3\t=B3*2\nC4\t=B4*2\nA5\td\nB5\t2");
  e.sortRange(file, 0, e.parseRange("A1:C5")!, [{ col: 1, desc: false }], true);
  assert.deepEqual(file.sheets[0].cells, { A1: "Name", B1: "Amt", A2: "a", B2: "1", C2: "=B2*2", A3: "d", B3: "2", A4: "b", B4: "3", C4: "=B4*2", A5: "c", C5: "=B5*2" });
  e.sortRange(file, 0, e.parseRange("A2:C5")!, [{ col: 0, desc: true }]);
  assert.deepEqual(["A2", "A3", "A4", "A5"].map((r) => file.sheets[0].cells[r]), ["d", "c", "b", "a"]);
});

test("S16: a chart's points come from labels and one or more series", () => {
  const file = e.parseFile("A1\tMonth\nB1\tSales\nC1\tCosts\nA2\tJan\nB2\t10\nC2\t4\nA3\tFeb\nB3\t12\nC3\t5");
  const data = e.chartData(file, e.compute(file), 0, e.parseRange("A1:C3")!);
  assert.deepEqual(data.labels, ["Jan", "Feb"]);
  assert.deepEqual(data.series.map((s: any) => [s.name, s.values]), [["Sales", [10, 12]], ["Costs", [4, 5]]]);
  assert.deepEqual(e.CHART_TYPES, ["column", "bar", "line", "area", "pie", "scatter"]);
});

test("S21: an Excel file keeps formats, the look of cells, widths, merges, freezes and names, there and back", async () => {
  const { toXlsx, fromXlsx } = await import("../../src/local/officefiles.ts");
  const text = [
    "!sheet Budget",
    "!freeze 1 0",
    "!fmt B2:B3 money-EUR",
    "!fmt C2 date",
    "!style A1:C1 b;fill=#eef2ff;align=center",
    "!col A 180",
    "!merge A5:C5",
    "!name Spend B2:B3",
    "A1\tLine",
    "B1\tAmount",
    "A2\tRent",
    "B2\t1200",
    "C2\t2026-12-01",
    "A3\tPower",
    "B3\t300",
    "B4\t=SUM(Spend)",
    "A5\tNotes across three columns",
    "A6\t'00123",
  ].join("\n");
  const back = e.parseFile(fromXlsx(toXlsx(text)));
  const s = back.sheets[0];
  assert.equal(s.name, "Budget");
  assert.deepEqual(s.freeze, { rows: 1, cols: 0 });
  assert.equal(s.cols[0], 180);
  assert.equal(e.rangeName(s.merges[0]), "A5:C5");
  assert.deepEqual(e.styleAt(s, 1, 0), { b: true, fill: "#eef2ff", align: "center" });
  assert.equal(e.formatOf(s, 1, 1), "money.2-EUR");
  assert.equal(e.formatOf(s, 2, 1), "date");
  assert.equal(s.cells.B4, "=SUM(Spend)");
  assert.equal(s.cells.A6, "'00123");
  const value = e.compute(back);
  assert.equal(value.shown(0, 1, 3), "€1,500.00");
  assert.equal(value.shown(0, 2, 1), "1 Dec 2026");
});

test("formulas from an agent or a file can't keep the engine busy or fill its memory", () => {
  const big = "x".repeat(16000);
  let text = `!sheet S\nA1\t${big}\nA2\t${"a".repeat(70)}\n`;
  text += 'B1\t=SUBSTITUTE(A1,"x","yyyyyyyyyyyyyyyy")\nB2\t=A1&A1&A1\nB3\t=COUNTIF(A2,"*a*a*a*a*a*a*a*a*a*a*a*a*a*a*b")\nB4\t=COUNTIF(A2,"a*a")\n';
  text += 'B5\t=WORKDAY(0,1E17)\nB6\t=NETWORKDAYS(0,1E17)\nB7\t=TEXT(1,"h"&REPT("m:",200))\nB8\t=SEARCH("c*e","abcdeXce",4)\nB9\t=SEARCH("b?d","abcde")\n';
  text += `C1\t=SUM(${"A1:CZ10000,".repeat(10)}A1)\n`;
  const v = e.compute(e.parseFile(text));
  const at = (ref: string) => ((p) => v(0, p!.col, p!.row) as any)(e.parseRef(ref));
  const started = Date.now();
  assert.deepEqual([at("B1"), at("B2")].map((x) => x.code), ["#VALUE!", "#VALUE!"]);
  assert.equal(at("B3"), 0);
  assert.equal(at("B4"), 1);
  assert.deepEqual([at("B5"), at("B6"), at("B7")].map((x) => x.code), ["#NUM!", "#NUM!", "#VALUE!"]);
  assert.equal(at("B8"), 7);
  assert.equal(at("B9"), 2);
  assert.equal(at("C1").code, "#NUM!");
  assert.ok(Date.now() - started < 5000);
});
