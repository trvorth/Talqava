// HTML to plain text, in one pass. Pages come from anywhere, so nothing here uses a pattern that can backtrack: an
// unclosed "<!--", "<script" or a long run of "<" costs no more than its length (security findings F56, F57).

/** Elements whose content is never text worth reading. */
const SKIP = new Set(["script", "style", "noscript", "svg", "template", "head", "title"]);
const TAG = /<\/?([a-zA-Z][a-zA-Z0-9-]{0,40})/y;

/**
 * The text of some HTML, with each tag replaced by what `breakFor` says (a line break for blocks, a space
 * otherwise) and comments and the content of SKIP elements left out. Entities are not decoded.
 */
export function stripTags(html: string, breakFor: (tag: string, closing: boolean) => string, skip: Set<string> = SKIP): string {
  const lower = html.toLowerCase();
  let out = "";
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, lt);
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      out += " ";
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    const gt = html.indexOf(">", lt + 1);
    if (gt < 0) {
      // No end to this tag anywhere after it, so there is no markup left: the rest is text.
      out += html.slice(lt);
      break;
    }
    TAG.lastIndex = lt;
    const m = TAG.exec(html);
    if (!m) {
      // "<" before a space, as in "a < b", is text, as a browser reads it. Anything else ("<!DOCTYPE …>", "<?xml …>")
      // is markup without words.
      if (/[\s<]/.test(html[lt + 1] ?? " ")) {
        out += "<";
        i = lt + 1;
      } else {
        out += " ";
        i = gt + 1;
      }
      continue;
    }
    const name = m[1].toLowerCase();
    const closing = html[lt + 1] === "/";
    if (!closing && skip.has(name)) {
      const close = lower.indexOf(`</${name}`, gt + 1);
      if (close >= 0) {
        const after = html.indexOf(">", close);
        out += " ";
        i = after < 0 ? html.length : after + 1;
        continue;
      }
    }
    out += breakFor(name, closing);
    i = gt + 1;
  }
  return out;
}

/** The text inside the first <title>, if there is one. */
export function titleOf(html: string): string {
  const lower = html.toLowerCase();
  const open = lower.indexOf("<title");
  if (open < 0) return "";
  const gt = html.indexOf(">", open);
  if (gt < 0) return "";
  const close = lower.indexOf("</title", gt);
  return close < 0 ? "" : html.slice(gt + 1, close);
}
