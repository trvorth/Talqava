// The files of the page: the screens' code, the styles, fonts and pictures.
//
// The screens are written in TypeScript and have no build step: when the browser asks for app.js, the types are taken
// out here, the way Node does for the server's own files. A TypeScript file is never handed over as it is.
//
// The browser keeps its copy of each file and asks every time whether it changed. An unchanged file is answered with
// a few bytes, and text is sent squeezed, so opening the app does not fetch and read a megabyte of code again.
// Nothing is ever shown stale: a changed file has a new tag.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { stripTypeScriptTypes } from "node:module";
import type { IncomingHttpHeaders } from "node:http";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webm": "video/webm",
  ".m4a": "audio/mp4",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".woff2": "font/woff2",
};
/** The page's own security rules, sent with every file of the page. */
export const PAGE_CSP = "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'";
const SQUEEZABLE = new Set([".html", ".js", ".css", ".svg"]);

/** Each file as last sent, kept while it is unchanged, with a squeezed copy of the text ones. */
const kept = new Map<string, { stamp: string; raw: Buffer; squeezed: Buffer | null; tag: string }>();

export interface PageFile {
  status: 200 | 304;
  body: Buffer;
  headers: Record<string, string>;
}

/** The file the page asked for, ready to send; null when there is no such file or it may not be handed over. */
export function pageFile(folder: string, urlPath: string, asked: IncomingHttpHeaders): PageFile | null {
  const file = path.join(folder, urlPath === "/" ? "index.html" : urlPath);
  if (!file.startsWith(folder + path.sep) || file.endsWith(".ts")) return null;
  const written = file.endsWith(".js") && !fs.existsSync(file) ? `${file.slice(0, -3)}.ts` : "";
  const source = written && fs.existsSync(written) ? written : file;
  let st: fs.Stats;
  try {
    st = fs.statSync(source);
  } catch {
    return null;
  }
  if (!st.isFile()) return null;
  const stamp = `${st.mtimeMs}:${st.size}`;
  const ext = path.extname(file);
  let had = kept.get(source);
  if (had?.stamp !== stamp) {
    const raw = source === written ? Buffer.from(stripTypeScriptTypes(fs.readFileSync(source, "utf8"))) : fs.readFileSync(source);
    had = { stamp, raw, squeezed: SQUEEZABLE.has(ext) ? zlib.gzipSync(raw) : null, tag: `"${Math.round(st.mtimeMs).toString(36)}-${st.size.toString(36)}"` };
    // Large media is not held in memory.
    if (raw.length < 3_000_000) kept.set(source, had);
  }
  const headers: Record<string, string> = { "content-type": TYPES[ext] || "application/octet-stream", "cache-control": "no-cache", etag: had.tag, vary: "accept-encoding", "content-security-policy": PAGE_CSP };
  if (asked["if-none-match"] === had.tag) return { status: 304, body: Buffer.alloc(0), headers };
  if (had.squeezed && /\bgzip\b/.test(String(asked["accept-encoding"] ?? ""))) return { status: 200, body: had.squeezed, headers: { ...headers, "content-encoding": "gzip" } };
  return { status: 200, body: had.raw, headers };
}
