// Contacts kept tidy: finding people who are in twice and merging them (R11), and Recently removed (R13), in
// docs/contacts.md. Kept apart from contacts.ts so neither grows too large.
import { checkHold } from "./hold.ts";
import type { DatabaseSync } from "node:sqlite";
import type { Org } from "./orgs.ts";
import { contacts, changed, db, digits, fold, forgetPerson, hold, OWNER, PEOPLE, record, refresh, remember, same, toCompany, toPerson, type By, type Company, type Person, type Row } from "./contacts.ts";

const now = () => new Date().toISOString();

/** People who are likely the same person: the same email, the same phone, or nearly the same name. */
export function twins(org: Org, limit = 200): { a: Person; b: Person; why: string }[] {
  const h = hold(org);
  const d = db(org.id);
  const notTwins = new Set((d.prepare("select a, b from contact_not_twins").all() as { a: string; b: string }[]).map((r) => `${r.a} ${r.b}`));
  const seen = new Set<string>();
  const out: { a: Person; b: Person; why: string }[] = [];
  const pair = (a: Person, b: Person, why: string) => {
    const [x, y] = a.id < b.id ? [a, b] : [b, a];
    const key = `${x.id} ${y.id}`;
    if (seen.has(key) || notTwins.has(key)) return;
    seen.add(key);
    out.push({ a: x, b: y, why });
  };
  const group = (keyOf: (p: Person) => string[], why: string) => {
    const by = new Map<string, Person[]>();
    for (const p of h.people) for (const k of keyOf(p)) if (k) by.set(k, [...(by.get(k) ?? []), p]);
    for (const list of by.values()) for (let i = 0; i < list.length && out.length < limit; i++) for (let j = i + 1; j < list.length && j < i + 20; j++) pair(list[i], list[j], why);
  };
  group((p) => p.emails.map((e) => e.value), "The same email address");
  // The last nine digits, so +1 555 010 0100 and (555) 010-0100 are one number.
  group((p) => p.phones.map((x) => digits(x.value)).filter((x) => x.length >= 7).map((x) => x.slice(-9)), "The same phone number");
  group((p) => [nameKey(p.name)], "The same name");
  // Nearly the same name at the same company: "Jon Smith" and "John Smith" at Smith & Co.
  const atCompany = new Map<string, Person[]>();
  for (const p of h.people) if (p.company) atCompany.set(p.company, [...(atCompany.get(p.company) ?? []), p]);
  for (const list of atCompany.values()) {
    if (list.length > 500) continue;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (near(nameKey(list[i].name), nameKey(list[j].name))) pair(list[i], list[j], "Nearly the same name, at the same company");
  }
  return out.slice(0, limit);
}
/** The owner says these two are different people: they are not suggested again. */
export function notTwins(org: Org, a: string, b: string): void {
  const [x, y] = [String(a), String(b)].sort();
  db(org.id).prepare("insert or ignore into contact_not_twins (a, b) values (?, ?)").run(x, y);
}

/**
 * Makes two people one. `keep` stays; `gone` goes to Recently removed, marked as merged. For each single field,
 * `pick` says which one's value to keep ("gone"); otherwise the kept one's wins, or the other's where it is empty.
 * Emails, phones, addresses, links, tags, notes, links to other people, history and anything else that points to
 * the one that goes (Sales deals) all move to the one kept.
 */
export function merge(org: Org, keep: string, gone: string, pick: Record<string, unknown> = {}, by: By = OWNER): Person {
  const a = contacts.person(org, keep).person;
  const b = contacts.person(org, gone).person;
  if (a.id === b.id) throw new Error("Choose two different people to merge.");
  const d = db(org.id);
  const one = <K extends keyof Person>(k: K): Person[K] => (pick[k] === "gone" ? b[k] : a[k] === "" || a[k] == null ? b[k] : a[k]);
  const union = <T>(x: T[], y: T[], key: (t: T) => string) => [...x, ...y.filter((t) => !x.some((s) => key(s) === key(t)))];
  const merged = {
    name: one("name"), nickname: one("nickname"), role: one("role"), department: one("department"), company: pick.company === "gone" ? b.company : (a.company ?? b.company), kind: one("kind"), birthday: one("birthday"), about: pick.about === "gone" ? b.about : [a.about, b.about].filter(Boolean).join(a.about && b.about ? "\n\n" : ""),
    emails: union(a.emails, b.emails, (e) => e.value), phones: union(a.phones, b.phones, (e) => digits(e.value)), addresses: union(a.addresses, b.addresses, (x) => fold(`${x.street} ${x.city} ${x.postcode}`)), links: union(a.links, b.links, (e) => e.value.toLowerCase()),
    tags: [...new Set([...a.tags, ...b.tags])], custom: { ...b.custom, ...a.custom }, starred: a.starred || b.starred, photo: pick.photo === "gone" ? b.photo : a.photo || b.photo, thumb: pick.photo === "gone" ? b.thumb : a.photo ? a.thumb : b.thumb,
  };
  d.exec("begin");
  try {
    // The one that goes gives up its emails first, so nobody is said to have them twice.
    d.prepare("update people set emails = '[]', email = '', removed_at = ?, merged_into = ? where id = ?").run(now(), a.id, b.id);
    d.prepare("update people set name = ?, nickname = ?, email = ?, phone = ?, role = ?, department = ?, company = ?, kind = ?, birthday = ?, emails = ?, phones = ?, addresses = ?, links = ?, tags = ?, custom = ?, starred = ?, about = ?, photo = ?, thumb = ?, updated_at = ? where id = ?").run(
      merged.name, merged.nickname, merged.emails[0]?.value ?? "", merged.phones[0]?.value ?? "", merged.role, merged.department, merged.company, merged.kind, merged.birthday, JSON.stringify(merged.emails), JSON.stringify(merged.phones),
      JSON.stringify(merged.addresses), JSON.stringify(merged.links), JSON.stringify(merged.tags), JSON.stringify(merged.custom), merged.starred ? 1 : 0, merged.about, merged.photo, merged.thumb, now(), a.id,
    );
    d.prepare("update people_notes set person = ? where person = ?").run(a.id, b.id);
    d.prepare("update people_links set a = ? where a = ?").run(a.id, b.id);
    d.prepare("update people_links set b = ? where b = ?").run(a.id, b.id);
    d.prepare("delete from people_links where a = b").run();
    for (const hook of mergeHooks) hook(d, b.id, a.id);
    d.exec("commit");
  } catch (err) {
    d.exec("rollback");
    throw err;
  }
  remember(org, "person", a.id, by, `Merged with ${b.name}`, [{ field: "Merged", from: b.name, to: merged.name }]);
  remember(org, "person", b.id, by, `Merged into ${merged.name}`);
  record(by, `Merged ${b.name} into ${merged.name} in Contacts`);
  refresh(org, b.id);
  refresh(org, a.id);
  return hold(org).byId.get(a.id)!;
}


// ---------- Recently removed ----------
export function removed(org: Org): { people: Person[]; companies: Company[] } {
  const d = db(org.id);
  return {
    people: (d.prepare(`${PEOPLE} where p.removed_at is not null order by p.removed_at desc`).all() as unknown as Row[]).map(toPerson),
    companies: (d.prepare("select c.*, 0 people from companies c where c.removed_at is not null order by c.removed_at desc").all() as unknown as Row[]).map(toCompany),
  };
}

/** Puts a removed person or company back. An email someone else has taken since is left off, and said so. */
export function restore(org: Org, what: "person" | "company", id: string, by: By = OWNER): { name: string; dropped: string[] } {
  const d = db(org.id);
  if (what === "company") {
    const r = d.prepare("select name from companies where id = ? and removed_at is not null").get(String(id)) as { name: string } | undefined;
    if (!r) throw new Error("That company is not in Recently removed.");
    if (contacts.companies(org).some((c) => same(c.name, r.name))) throw new Error(`There is already a company called ${r.name}. Rename that one first.`);
    d.prepare("update companies set removed_at = null where id = ?").run(String(id));
    remember(org, "company", String(id), by, "Put back");
    record(by, `Put the company “${r.name}” back in Contacts`);
    changed(org);
    return { name: r.name, dropped: [] };
  }
  const r = d.prepare("select * from people where id = ? and removed_at is not null").get(String(id)) as unknown as Row | undefined;
  if (!r) throw new Error("That person is not in Recently removed.");
  const p = toPerson(r);
  const taken = new Set(hold(org).people.flatMap((x) => x.emails.map((e) => e.value)));
  const keep = p.emails.filter((e) => !taken.has(e.value));
  const dropped = p.emails.filter((e) => taken.has(e.value)).map((e) => e.value);
  d.prepare("update people set removed_at = null, merged_into = null, emails = ?, email = ? where id = ?").run(JSON.stringify(keep), keep[0]?.value ?? "", p.id);
  remember(org, "person", p.id, by, "Put back", dropped.length ? [{ field: "Emails", from: dropped.join(", "), to: "" }] : []);
  record(by, `Put ${p.name} back in Contacts`);
  refresh(org, p.id);
  return { name: p.name, dropped };
}

/** Removes for good, now, something already in Recently removed. */
export function forget(org: Org, what: "person" | "company", id: string, by: By = OWNER): void {
  checkHold();
  const d = db(org.id);
  const table = what === "company" ? "companies" : "people";
  const r = d.prepare(`select name from ${table} where id = ? and removed_at is not null`).get(String(id)) as { name: string } | undefined;
  if (!r) throw new Error("That is not in Recently removed.");
  if (what === "company") (d.prepare("update people set company = null where company = ?").run(String(id)), d.prepare("delete from contact_history where owner = ?").run(String(id)), d.prepare("delete from companies where id = ?").run(String(id)));
  else forgetPerson(d, String(id));
  record(by, `Removed ${r.name} from Contacts for good`);
  changed(org);
}


/** A name for matching: no capitals, accents, dots or commas, words in order (so "Reyes, Dana" is "Dana Reyes"). */
function nameKey(name: string): string {
  const words = fold(name).replace(/[.,'’"()-]/g, " ").split(/\s+/).filter(Boolean);
  return words.length > 1 ? [...words].sort().join(" ") : "";
}
/** Two names one or two letters apart (and long enough for that to mean something). */
function near(a: string, b: string): boolean {
  if (!a || !b || a === b) return a === b && Boolean(a);
  if (Math.abs(a.length - b.length) > 2 || Math.min(a.length, b.length) < 6) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] <= 2;
}

// Other records that point at a person (Sales deals) follow them when they are merged into someone else.
const mergeHooks: ((d: DatabaseSync, from: string, to: string) => void)[] = [];
export const onMerge = (hook: (d: DatabaseSync, from: string, to: string) => void) => void mergeHooks.push(hook);
