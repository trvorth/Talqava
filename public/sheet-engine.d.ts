// Types for the sheet engine (public/sheet-engine.js), which runs in the window, in the Sheets app and in Office itself.
export interface Range { c1: number; r1: number; c2: number; r2: number }
export interface Style { b?: boolean; i?: boolean; u?: boolean; s?: boolean; wrap?: boolean; size?: number; color?: string; fill?: string; align?: "left" | "center" | "right" | ""; valign?: "top" | "middle" | "bottom" | ""; bt?: boolean; bb?: boolean; bl?: boolean; br?: boolean; bc?: string; font?: "sans" | "serif" | "mono" | "" }
export interface Rule { range: Range; rule: string; a: string; b: string; style: Style }
export interface Check { range: Range; kind: string; a: string; b: string; message: string }
export interface Chart { type: string; range: Range; title: string }
export interface Sheet {
  name: string;
  cells: Record<string, string>;
  locks: Range[];
  formats: { range: Range; format: string }[];
  charts: Chart[];
  styles: { range: Range; style: Style }[];
  merges: Range[];
  rules: Rule[];
  checks: Check[];
  notes: Record<string, string>;
  cols: Record<number, number>;
  rows: Record<number, number>;
  hiddenCols: number[];
  hiddenRows: number[];
  freeze: { rows: number; cols: number };
  filter: { range: Range; hide: Record<string, string[]> } | null;
  tabColor: string;
  hidden: boolean;
}
export interface SheetFile { sheets: Sheet[]; names: Record<string, { sheet: string; range: Range; label: string }> }
export class SheetError { code: string; constructor(code: string) }
export type CellValue = number | string | boolean | SheetError;
export interface Values {
  (sheet: number, col: number, row: number): CellValue;
  format(sheet: number, col: number, row: number): string;
  shown(sheet: number, col: number, row: number): string;
}
export const MAX_COLS: number;
export const MAX_ROWS: number;
export const FORMATS: string[];
export const CHART_TYPES: string[];
export const RULES: string[];
export const CHECKS: string[];
export const CURRENCIES: Record<string, string>;
export const MONTHS: string[];
export const WEEKDAYS: string[];
export const FUNCTION_NAMES: string[];
export const FUNCTION_HELP: Record<string, string>;
export function colIndex(letters: string): number;
export function colName(i: number): string;
export function parseRef(ref: string): { col: number; row: number } | null;
export function refName(col: number, row: number): string;
export function parseRange(range: string): Range | null;
export function rangeName(r: Range): string;
export function inRange(r: Range, col: number, row: number): boolean;
export function goodRangeName(name: string): boolean;
export function emptySheet(name?: string): Sheet;
export function emptyFile(name?: string): SheetFile;
export function parseFile(text: string): SheetFile;
export function writeFile(file: SheetFile | { sheets: Partial<Sheet>[]; names?: SheetFile["names"] }): string;
export function parseStyle(text: string): Style;
export function writeStyle(style: Style): string;
export function styleAt(sheet: Sheet, col: number, row: number): Style;
export function setStyle(sheet: Sheet, range: Range, style: Style): void;
export function clearStyle(sheet: Sheet, range: Range): void;
export function isLocked(sheet: Sheet, col: number, row: number): boolean;
export function formatOf(sheet: Sheet, col: number, row: number): string;
export function setFormat(sheet: Sheet, range: Range, format: string): void;
export function mergeAt(sheet: Sheet, col: number, row: number): Range | null;
export function extent(sheet: Sheet): { rows: number; cols: number };
export function isError(v: unknown): v is SheetError;
export function readLiteral(raw: string): { v: number | string | boolean; fmt: string };
export function literal(raw: string): number | string | boolean;
export function toSerial(y: number, m: number, d: number): number;
export function fromSerial(n: number): { y: number; m: number; d: number; wd: number };
export function goodFormat(f: unknown): boolean;
export function formatParts(f: string): { kind: string; places: number | null; currency: string };
export function makeFormat(kind: string, places: number | null, currency?: string): string;
export function textFormat(v: unknown, code: string): string;
export function matcher(cond: unknown): (v: unknown) => boolean;
export function compute(file: SheetFile): Values;
export function show(v: CellValue, format?: string): string;
export function sheetPrefix(name: string): string;
export function rewriteRefs(raw: string, fn: (r: Range & { sheet: string | null; abs: boolean[]; kind: string }) => (Range & { sheet: string | null }) | null): string;
export function moveFormula(raw: string, dc: number, dr: number): string;
export function shiftLines(file: SheetFile, si: number, axis: "row" | "col", at: number, delta: number): void;
export function renameSheet(file: SheetFile, si: number, to: string): string;
export function copySheet(file: SheetFile, si: number): number;
export function sortRange(file: SheetFile, si: number, range: Range, keys: { col: number; desc?: boolean }[], header?: boolean): void;
export function filteredRows(sheet: Sheet, si: number, value: Values): Set<number>;
export function fillSeries(raws: string[], count: number): string[];
export function rulesFor(file: SheetFile, value: Values): (si: number, col: number, row: number) => Style | null;
export function checkAt(sheet: Sheet, col: number, row: number): Check | null;
export function choicesOf(check: Check | null): string[];
export function refuse(check: Check | null, raw: string): string | null;
/** Cell changes, and (with `setting`) any other line of the file that changed; `unlocks` marks a lock taken off. */
export function diffFiles(before: SheetFile, after: SheetFile): { sheet: string; ref: string; from: string; to: string; setting?: boolean; unlocks?: boolean }[];
export function chartData(file: SheetFile, value: Values, si: number, range: Range): { labels: string[]; series: { name: string; format: string; values: (number | null)[] }[] };
