# Sheets

Sheets is the spreadsheet of Talqava Office: budgets, price lists, forecasts and anything kept in rows. It is an app
(`apps/sheets`, signed into `app-catalog/`) that runs in its own sealed frame. A sheet is a file Office keeps
(`talqava.files`), so removing the app never deletes one, and the agents' sheet tool, search, history, suggested
changes and the Excel import and export all read the same plain-text file.

The formula engine is Office's own (`public/sheet-engine.js`), copied into the app at build time as `sheet-engine.js`
(`window.SheetEngine`), so a sheet works out the same in the app, for agents and in an Excel file. Charts are drawn by
`apps/sheets/charts.js`, which Slides uses too.

The requirements were written after studying four MIT-licensed projects: x-spreadsheet, Jspreadsheet CE, FortuneSheet
and Formula.js. Ideas were taken from them, not code. Tests: `test/local/app-catalog.test.ts` (the app),
`test/local/sheet-engine.test.ts` and `test/local/sheets.test.ts` (the engine) and `test/local/officefiles.test.ts` (Excel files).

| | Requirement | Where |
| --- | --- | --- |
| S1 | Only the cells in view are drawn, so 10,000 rows scroll smoothly. Columns and rows resize by dragging, hide and show, and the top rows and left columns freeze. | `grid.js` |
| S2 | Moving and selecting as in Excel: arrows, Tab, Enter, Shift, Ctrl and arrows, Home, End, Page Up and Down, Ctrl+A, dragging, column and row headings. | `grid.js` |
| S3 | Typing replaces a cell, F2 or a double click edits it, Escape cancels, Delete clears. The formula bar suggests functions and shows their arguments; F4 cycles `$` in a reference; clicking cells while typing a formula points at them. | `grid.js` |
| S4 | Copy, cut and paste within Office and with Excel and Google Sheets. Formulas move with the cells; `$A$1` stays. Paste values only (Ctrl+Shift+V). | `grid.js` |
| S5 | The fill handle copies a cell, continues a series (numbers, months, weekdays, dates) or copies a formula; Ctrl+D and Ctrl+R. | `grid.js` |
| S6 | Undo and redo for every change, 200 steps. | `grid.js` |
| S7 | Insert and delete rows and columns; every formula pointing across them is fixed, on every sheet. | engine |
| S8 | 177 functions: maths, statistics, text, dates, logic, lookups (VLOOKUP, XLOOKUP, INDEX, MATCH), money (PMT, NPV, IRR) and checks. Errors read plainly. | engine |
| S9 | Number formats, including money in a chosen currency and custom formats; `$5`, `12%` and `2026-12-01` pick their format by themselves. | `editor.js` |
| S10 | Bold, italic, underline, strikethrough, font, size, colours, alignment, wrap, borders, merge, and a format painter. | `editor.js`, `grid.js` |
| S11 | Colour rules: above, below, between, equal, contains, blank, duplicates, and colour scales. | `panels.js` |
| S12 | Checks on cells: a list, whole or decimal numbers in a range, dates, text length, checkboxes. A wrong entry is refused. | `panels.js` |
| S13 | Sort by one or more columns with a header row; a filter row hides rows by value or condition. | `editor.js`, `grid.js` |
| S14 | Find and replace, in this sheet or all, in values or formulas, matching capitals or whole cells. | `panels.js` |
| S15 | Named ranges in formulas, such as `=SUM(Revenue)`. | `panels.js` |
| S16 | Column, bar, line, area, pie and scatter charts with titles, legends and several series; shown on slides by Slides. | `charts.js` |
| S17 | Several sheets in a file: add, rename, copy, move, colour, hide, remove; formulas reach across them. | `grid.js` |
| S18 | Cell notes, with a corner mark. | `grid.js` |
| S19 | The status bar sums, averages, counts and gives the least and most of the selection. | `grid.js` |
| S20 | Locked ranges agents may not change; agents' suggested changes shown cell by cell to accept or decline. | `panels.js` |
| S21 | Excel (.xlsx) and CSV in and out, keeping values, formulas, formats, widths, merges, freezes and sheets. Print or save as PDF. | `editor.js`, `panels.js` |
| S22 | The agents' sheet tool keeps working, and apps reach sheets through `talqava.files`. | Office |

Ready-made sheets on the app's home: a monthly budget, an invoice, a cash forecast, a price list, a task tracker and
loan payments.

Still to come: several people typing in one sheet at once (it needs the organisation sync from the accounts work),
pivot tables, and pictures or drawings placed freely on a sheet.
