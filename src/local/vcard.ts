// vCard: the address-book file every phone, mail program and contacts service reads and writes (.vcf).
//
// Reading takes versions 2.1, 3.0 and 4.0 (RFC 2426, RFC 6350), as Apple, Google, Outlook and Android write them:
// folded lines, grouped properties (item1.EMAIL), TYPE= labels, quoted-printable text from older phones, and
// photos given inline. Writing makes version 3.0, the one all of them read. Written for Talqava; no code was taken
// from elsewhere.

export interface CardDetail {
  label: string;
  value: string;
}
export interface CardAddress {
  label: string;
  street: string;
  city: string;
  region: string;
  postcode: string;
  country: string;
}
/** One person as read from a file, before it becomes a person in Contacts. */
export interface Card {
  name: string;
  nickname: string;
  role: string;
  department: string;
  company: string;
  kind: string;
  birthday: string;
  emails: CardDetail[];
  phones: CardDetail[];
  addresses: CardAddress[];
  links: CardDetail[];
  tags: string[];
  custom: Record<string, unknown>;
  about: string;
  /** A note to add to their timeline, from a CSV column the owner pointed there. */
  note: string;
  /** A small picture as a data: address, when the file had one small enough to keep. */
  photo: string;
}

interface Prop {
  name: string;
  params: Record<string, string[]>;
  value: string;
}

/** The lines of a vCard file, unfolded: a line starting with a space or tab carries on the one before. */
function unfold(text: string): string[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  // Each line is built from its pieces and joined once, so a file of many carried-on lines costs no more than its
  // length (security finding F50).
  const out: string[][] = [];
  let qp = false;
  let last = "";
  for (const l of lines) {
    const cur = out[out.length - 1];
    if (/^[ \t]/.test(l) && cur) cur.push((last = l.slice(1)));
    // Quoted-printable (version 2.1) carries on with a "=" at the end of the line instead.
    else if (cur && qp && last.endsWith("=")) {
      cur[cur.length - 1] = last.slice(0, -1);
      cur.push((last = l));
    } else {
      out.push([(last = l)]);
      const colon = l.indexOf(":");
      qp = /QUOTED-PRINTABLE/i.test(colon < 0 ? l : l.slice(0, colon));
    }
  }
  return out.map((p) => p.join("")).filter((l) => l.trim());
}

function parseLine(line: string): Prop | null {
  // The name and parameters end at the first colon that is not inside quotes.
  let i = 0;
  let quoted = false;
  for (; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ":" && !quoted) break;
  }
  if (i >= line.length) return null;
  const [rawName, ...rawParams] = line.slice(0, i).split(";").slice(0, 200);
  const name = rawName.replace(/^[^.]*\./, "").toUpperCase();
  const params: Record<string, string[]> = {};
  for (const p of rawParams) {
    const eq = p.indexOf("=");
    // Version 2.1 writes bare types: TEL;WORK;VOICE:
    const [k, v] = eq < 0 ? ["TYPE", p] : [p.slice(0, eq).toUpperCase(), p.slice(eq + 1)];
    // Pushed onto the list, not copied each time: a line of many parameters stays quick (finding F105).
    (params[k] ??= []).push(...v.replace(/"/g, "").split(",").map((x) => x.trim()));
  }
  let value = line.slice(i + 1);
  if ((params.ENCODING ?? []).some((e) => /quoted-printable/i.test(e))) value = quotedPrintable(value, (params.CHARSET ?? ["utf-8"])[0]);
  return { name, params, value };
}

function quotedPrintable(s: string, charset: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "=" && /^[0-9A-F]{2}$/i.test(s.slice(i + 1, i + 3))) (bytes.push(parseInt(s.slice(i + 1, i + 3), 16)), (i += 2));
    else bytes.push(...Buffer.from(s[i], "utf8"));
  }
  try {
    return new TextDecoder(charset.toLowerCase()).decode(new Uint8Array(bytes));
  } catch {
    return new TextDecoder().decode(new Uint8Array(bytes));
  }
}

/** A value's parts, split at unescaped semicolons, each unescaped. */
function parts(value: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "\\" && i + 1 < value.length) (cur += value[i] + value[i + 1]), i++;
    else if (value[i] === ";") (out.push(cur), (cur = ""));
    else cur += value[i];
  }
  out.push(cur);
  return out.map(unescape);
}
const unescape = (s: string) => s.replace(/\\([nN,;:\\])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c)).trim();
const list = (value: string) => value.split(/(?<!\\),/).map(unescape).filter(Boolean);

const TYPE_WORDS: Record<string, string> = { work: "work", home: "home", cell: "mobile", mobile: "mobile", iphone: "mobile", main: "work", fax: "fax", pager: "pager", other: "other", internet: "", pref: "", voice: "", x400: "" };
/** What an email, phone or address is, from its TYPE parameters: the first word that says something. */
function labelOf(p: Prop, fallback: string): string {
  for (const t of (p.params.TYPE ?? []).map((x) => x.toLowerCase())) {
    const w = TYPE_WORDS[t];
    if (w) return w;
    if (w === undefined && /^[a-z][a-z -]{0,20}$/.test(t) && !t.startsWith("x-")) return t;
  }
  return fallback;
}

function photoOf(p: Prop): string {
  const v = p.value.replace(/\s+/g, "");
  if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(v)) return v.length <= 120_000 ? v : "";
  const enc = (p.params.ENCODING ?? []).join(",").toLowerCase();
  if (!/^(b|base64)$/.test(enc)) return "";
  const type = (p.params.TYPE ?? ["jpeg"])[0].toLowerCase().replace("image/", "").replace("jpg", "jpeg");
  if (!["png", "jpeg", "gif", "webp"].includes(type)) return "";
  const url = `data:image/${type};base64,${v}`;
  // Large photos from phones are left out: Contacts keeps them small, and makes them small when chosen in the app.
  return url.length <= 120_000 ? url : "";
}

/** Every card in a .vcf file. A card with no name gets one from its company or email, or is left nameless. */
export function readVcards(text: string): Card[] {
  const cards: Card[] = [];
  let props: Prop[] | null = null;
  for (const line of unfold(text)) {
    if (/^BEGIN:VCARD$/i.test(line.trim())) {
      props = [];
      continue;
    }
    if (/^END:VCARD$/i.test(line.trim())) {
      if (props) cards.push(cardOf(props));
      props = null;
      continue;
    }
    const p = props && parseLine(line);
    if (p) props!.push(p);
  }
  return cards;
}

function cardOf(props: Prop[]): Card {
  const c: Card = { name: "", nickname: "", role: "", department: "", company: "", kind: "", birthday: "", emails: [], phones: [], addresses: [], links: [], tags: [], custom: {}, about: "", note: "", photo: "" };
  let n: string[] = [];
  for (const p of props) {
    switch (p.name) {
      case "FN":
        c.name = unescape(p.value);
        break;
      case "N":
        n = parts(p.value);
        break;
      case "NICKNAME":
        c.nickname = list(p.value)[0] ?? "";
        break;
      case "ORG": {
        const [company, department] = parts(p.value);
        c.company = company ?? "";
        c.department = department ?? "";
        break;
      }
      case "TITLE":
        c.role = unescape(p.value);
        break;
      case "ROLE":
        if (!c.role) c.role = unescape(p.value);
        break;
      case "EMAIL":
        if (p.value.trim()) c.emails.push({ label: labelOf(p, "work"), value: unescape(p.value).replace(/^mailto:/i, "") });
        break;
      case "TEL":
        if (p.value.trim()) c.phones.push({ label: labelOf(p, "mobile"), value: unescape(p.value).replace(/^tel:/i, "") });
        break;
      case "ADR": {
        const [, ext, street, city, region, postcode, country] = parts(p.value);
        const a = { label: labelOf(p, "work"), street: [street, ext].filter(Boolean).join("\n"), city: city ?? "", region: region ?? "", postcode: postcode ?? "", country: country ?? "" };
        if (a.street || a.city || a.region || a.postcode || a.country) c.addresses.push(a);
        break;
      }
      case "URL": {
        const v = unescape(p.value);
        if (v) c.links.push({ label: /linkedin\.com/i.test(v) ? "linkedin" : labelOf(p, "website") === "work" ? "website" : labelOf(p, "website"), value: v });
        break;
      }
      case "X-SOCIALPROFILE": {
        const v = unescape(p.value);
        if (v) c.links.push({ label: labelOf(p, "profile"), value: v.replace(/^x-apple:/i, "") });
        break;
      }
      case "BDAY": {
        const v = p.value.trim().replace(/T.*$/, "");
        const m = /^(\d{4}|--)-?(\d{2})-?(\d{2})$/.exec(v);
        if (m) c.birthday = m[1] === "--" || m[1] === "1604" ? `--${m[2]}-${m[3]}` : `${m[1]}-${m[2]}-${m[3]}`;
        break;
      }
      case "NOTE":
        // Address books keep one free-text note per person: background, which Contacts calls About.
        c.about = unescape(p.value);
        break;
      case "CATEGORIES":
        c.tags.push(...list(p.value));
        break;
      case "PHOTO":
        c.photo = photoOf(p);
        break;
      case "X-TALQAVA-KIND":
        c.kind = unescape(p.value).toLowerCase();
        break;
    }
  }
  if (!c.name) {
    const [family, given, middle, prefix, suffix] = n;
    c.name = [prefix, given, middle, family, suffix].filter(Boolean).join(" ");
  }
  if (!c.name) c.name = c.company || c.emails[0]?.value || "";
  c.name = c.name.replace(/\s+/g, " ").trim();
  return c;
}

// ---------- writing ----------
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
/** Lines are folded at 75 bytes, as the standard asks, without splitting a letter. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  let size = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (size + n > (out.length ? 74 : 75)) (out.push(cur), (cur = ""), (size = 0));
    cur += ch;
    size += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}
const TYPES: Record<string, string> = { work: "WORK", home: "HOME", mobile: "CELL", other: "OTHER", fax: "FAX", pager: "PAGER" };
const typeOf = (label: string, extra = "") => {
  const t = TYPES[label] ?? (/^[a-z][a-z-]{0,20}$/i.test(label) ? `X-${label.toUpperCase()}` : "");
  return [t, extra].filter(Boolean).length ? `;TYPE=${[t, extra].filter(Boolean).join(",")}` : "";
};

/** Splits one name into family and given names for the N line: the last word is the family name. */
function nameParts(name: string): [string, string, string] {
  if (name.includes(",")) {
    const [family, given] = name.split(",", 2).map((s) => s.trim());
    return [family, given, ""];
  }
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length < 2) return [name, "", ""];
  return [words[words.length - 1], words[0], words.slice(1, -1).join(" ")];
}

/** One person as a version 3.0 vCard. */
export function writeVcard(p: { id: string; name: string; nickname: string; role: string; department: string; companyName: string; birthday: string; emails: CardDetail[]; phones: CardDetail[]; addresses: CardAddress[]; links: CardDetail[]; about: string; photo: string; tagNames: string[]; kindWord: string; updatedAt: string }): string {
  const [family, given, middle] = nameParts(p.name);
  const lines = ["BEGIN:VCARD", "VERSION:3.0", `UID:urn:talqava:${p.id}`, `FN:${esc(p.name)}`, `N:${esc(family)};${esc(given)};${esc(middle)};;`];
  if (p.nickname) lines.push(`NICKNAME:${esc(p.nickname)}`);
  if (p.companyName || p.department) lines.push(`ORG:${esc(p.companyName)}${p.department ? `;${esc(p.department)}` : ""}`);
  if (p.role) lines.push(`TITLE:${esc(p.role)}`);
  p.emails.forEach((e, i) => lines.push(`EMAIL${typeOf(e.label, `INTERNET${i === 0 ? ",PREF" : ""}`)}:${esc(e.value)}`));
  p.phones.forEach((e, i) => lines.push(`TEL${typeOf(e.label, i === 0 ? "PREF" : "")}:${esc(e.value)}`));
  for (const a of p.addresses) lines.push(`ADR${typeOf(a.label)}:;;${esc(a.street)};${esc(a.city)};${esc(a.region)};${esc(a.postcode)};${esc(a.country)}`);
  for (const l of p.links) lines.push(`URL${l.label && l.label !== "website" ? typeOf(l.label) : ""}:${esc(l.value)}`);
  if (p.birthday) lines.push(`BDAY:${p.birthday}`);
  if (p.tagNames.length) lines.push(`CATEGORIES:${p.tagNames.map(esc).join(",")}`);
  if (p.about) lines.push(`NOTE:${esc(p.about)}`);
  if (p.kindWord) lines.push(`X-TALQAVA-KIND:${esc(p.kindWord)}`);
  const photo = /^data:image\/(png|jpeg|gif|webp);base64,(.+)$/.exec(p.photo);
  if (photo) lines.push(`PHOTO;ENCODING=b;TYPE=${photo[1].toUpperCase()}:${photo[2]}`);
  lines.push(`REV:${p.updatedAt.replace(/\.\d+Z$/, "Z")}`, "END:VCARD");
  return lines.map(fold).join("\r\n") + "\r\n";
}
