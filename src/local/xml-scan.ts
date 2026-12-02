// Reading the XML inside Word, Excel and PowerPoint files without regular expressions that can backtrack. Office files
// come from members, apps, cloud peers and the web, and a small zip can inflate to megabytes of "<w:r" with no end:
// patterns like /<w:r\b[^>]*>([\s\S]*?)<\/w:r>/ then take time that grows with the square of the size (security
// findings F49, F61, F107). Everything here takes one pass over the text.

export interface XmlTag {
  /** Where the tag starts ("<") and ends (just after ">"). */
  start: number;
  end: number;
  /** The tag's name as written, with its prefix ("w:p"). */
  name: string;
  closing: boolean;
  selfClosing: boolean;
  /** What is between the name and ">", as written. */
  attrs: string;
}

/** Every tag of some XML, in order. A "<" with no ">" after it ends the list. */
export function xmlTags(xml: string): XmlTag[] {
  const out: XmlTag[] = [];
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) break;
    const gt = xml.indexOf(">", lt + 1);
    if (gt < 0) break;
    const closing = xml[lt + 1] === "/";
    let n = lt + (closing ? 2 : 1);
    const from = n;
    while (n < gt && !/[\s/>]/.test(xml[n])) n++;
    const name = xml.slice(from, n);
    const selfClosing = !closing && xml[gt - 1] === "/";
    out.push({ start: lt, end: gt + 1, name, closing, selfClosing, attrs: xml.slice(n, selfClosing ? gt - 1 : gt) });
    i = gt + 1;
  }
  return out;
}

export interface XmlElement {
  name: string;
  /** The opening tag's attributes, as written. */
  attrs: string;
  /** The whole element, tags included. */
  whole: string;
  /** What is between the opening and closing tags ("" for "<x/>"). */
  inner: string;
}

/**
 * The elements with these names, in order, the way a lazy pattern finds them: each one runs to the first closing tag
 * of its name, and the search goes on after it (so elements inside a match are not listed again). `empty` also takes
 * "<x/>"; `open` takes an opening tag alone, without looking for its end. Elements with no closing tag are skipped.
 */
export function xmlElements(xml: string, names: string[], how: { empty?: boolean; open?: boolean } = {}): XmlElement[] {
  const tags = xmlTags(xml);
  const wanted = new Set(names);
  // For each name, where its closing tags are, and how far along that list the search has got.
  const closers = new Map<string, number[]>();
  tags.forEach((t, k) => t.closing && wanted.has(t.name) && (closers.get(t.name) ?? closers.set(t.name, []).get(t.name)!).push(k));
  const seen = new Map<string, number>();
  const out: XmlElement[] = [];
  for (let k = 0; k < tags.length; k++) {
    const t = tags[k];
    if (t.closing || !wanted.has(t.name)) continue;
    if (t.selfClosing || how.open) {
      if (how.empty || how.open) out.push({ name: t.name, attrs: t.attrs, whole: xml.slice(t.start, t.end), inner: "" });
      continue;
    }
    const list = closers.get(t.name) ?? [];
    let at = seen.get(t.name) ?? 0;
    while (at < list.length && list[at] <= k) at++;
    seen.set(t.name, at);
    if (at >= list.length) continue;
    const close = tags[list[at]];
    out.push({ name: t.name, attrs: t.attrs, whole: xml.slice(t.start, close.end), inner: xml.slice(t.end, close.start) });
    k = list[at];
  }
  return out;
}

/** The first element of a name, or null. */
export const xmlFirst = (xml: string, name: string): XmlElement | null => xmlElements(xml, [name])[0] ?? null;

/** An attribute's value as written (not unescaped), or undefined. */
export function xmlAttr(attrs: string, name: string): string | undefined {
  for (let at = attrs.indexOf(`${name}="`); at >= 0; at = attrs.indexOf(`${name}="`, at + 1)) {
    // "r:id" inside "xr:id" is another attribute: look again past it.
    if (at > 0 && !/\s/.test(attrs[at - 1])) continue;
    const from = at + name.length + 2;
    const end = attrs.indexOf('"', from);
    return end < 0 ? undefined : attrs.slice(from, end);
  }
  return undefined;
}

/** Text with every tag taken out, in one pass. A "<" with no ">" after it, and what follows, is kept as text. */
export function withoutTags(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    if (lt < 0) return out + text.slice(i);
    const gt = text.indexOf(">", lt + 1);
    if (gt < 0) return out + text.slice(i);
    out += text.slice(i, lt);
    i = gt + 1;
  }
  return out;
}

/**
 * XML made safe for the simple patterns used on it: a "<" inside a tag (which well-formed XML never has, since
 * attribute values escape it) becomes a space, and a tag left open at the end is cut off. After this, a pattern like
 * /<a:rPr\b[^>]*>/ stops at the end of each tag, so it can't scan the rest of the text from every "<a:rPr".
 */
export function cleanXml(xml: string): string {
  let out = "";
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) return out + xml.slice(i);
    const gt = xml.indexOf(">", lt + 1);
    if (gt < 0) return out + xml.slice(i, lt);
    out += xml.slice(i, lt + 1) + xml.slice(lt + 1, gt).replaceAll("<", " ") + ">";
    i = gt + 1;
  }
  return out;
}
