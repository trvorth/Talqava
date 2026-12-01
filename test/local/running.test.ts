// The running app, asked the way a browser asks: files of the page are kept and squeezed, odd requests are refused
// cleanly, Contacts answers over the web, and the slow pages stay quick.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";

const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
let child: ChildProcess;
const call = (method: string, route: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/${route}`, { method, headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), origin: base, ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });

before(async () => {
  child = spawn(process.execPath, [path.join(import.meta.dirname, "../../src/local/main.ts")], { env: { ...process.env, PORT: String(port), TALQAVA_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "talqava-running-")), TALQAVA_PASSWORD: "" }, stdio: "ignore" });
  for (let i = 0; i < 300; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (await fetch(`${base}/api/state`).then((r) => r.ok, () => false)) return;
  }
  throw new Error("the app did not start within a minute");
});
after(() => void child?.kill());

test("a file of the page is sent squeezed, and an unchanged one is answered with a few bytes", async () => {
  const plain = await fetch(`${base}/app.js`, { headers: { "accept-encoding": "identity" } });
  assert.equal(plain.status, 200);
  assert.equal(plain.headers.get("cache-control"), "no-cache");
  const tag = plain.headers.get("etag");
  assert.ok(tag, "the file carries a tag the browser can ask about");
  const code = Buffer.from(await plain.arrayBuffer());
  assert.match(code.toString("utf8").slice(0, 400), /Talqava|import /);

  // Asked with the tag it already has, the browser is told nothing changed.
  const again = await fetch(`${base}/app.js`, { headers: { "if-none-match": tag! } });
  assert.equal(again.status, 304);
  assert.equal((await again.arrayBuffer()).byteLength, 0);

  // The squeezed copy is the same file, at well under half the size. (node:http, so nothing unpacks it for us.)
  const http = await import("node:http");
  const squeezed = await new Promise<{ encoding: string | undefined; body: Buffer }>((resolve, reject) =>
    http.get(`${base}/app.js`, { headers: { "accept-encoding": "gzip" } }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (d) => parts.push(d)).on("end", () => resolve({ encoding: res.headers["content-encoding"], body: Buffer.concat(parts) }));
    }).on("error", reject),
  );
  assert.equal(squeezed.encoding, "gzip");
  assert.ok(squeezed.body.length < code.length / 2, `squeezed ${squeezed.body.length} of ${code.length}`);
  assert.deepEqual(zlib.gunzipSync(squeezed.body), code);

  // A TypeScript file is never handed over as it is, and nothing outside the page's folder is reachable.
  assert.equal((await fetch(`${base}/app.ts`)).status, 404);
  assert.equal((await fetch(`${base}/..%2Fpackage.json`)).status, 404);
});

test("a request whose body is not an object, or that comes from another site, is refused cleanly", async () => {
  for (const body of ["null", "[1,2]", '"words"', "7"]) {
    const res = await call("PUT", "settings", body);
    assert.equal(res.status, 400, `body ${body}`);
    assert.match((await res.json()).error, /JSON object/);
  }
  assert.equal((await call("PUT", "settings", "{not json")).status, 400);
  // A page in a sandboxed frame says its origin is "null": refused like any other site, not a crash.
  assert.equal((await call("GET", "state", undefined, { origin: "null" })).status, 403);
  assert.equal((await call("GET", "state", undefined, { origin: "https://elsewhere.example" })).status, 403);
});

test("text sent in pieces arrives whole, accents and all", async () => {
  // Long enough to travel in several pieces, with letters of more than one byte throughout.
  const note = "Café Ünal: señor Peña a commandé 12 crèmes brûlées. ".repeat(4000);
  const added = await (await call("POST", "contacts/people", { name: "Zoë Müller" })).json();
  assert.equal(added.name, "Zoë Müller");
  // A note is cut at 4,000 characters; what is kept must match the start exactly, with no broken letters.
  const saved = await (await call("POST", `contacts/people/${added.id}/notes`, { text: note })).json();
  assert.equal(saved.text, note.slice(0, 4000).trim());
  assert.ok(!saved.text.includes("�"), "no letter was broken where two pieces met");
});

test("Contacts over the web: add, find, change, note, bring in a list, remove", async () => {
  const dana = await (await call("POST", "contacts/people", { name: "Dana Reyes", email: "dana@bakery.example", company: "Reyes Bakery" })).json();
  assert.equal(dana.companyName, "Reyes Bakery");
  assert.equal((await call("POST", "contacts/people", { name: "Twin", email: "DANA@bakery.example" })).status, 400);
  assert.equal((await call("POST", "contacts/people", {})).status, 400);
  const all = await (await call("GET", "contacts")).json();
  assert.ok(all.people.some((p: { name: string }) => p.name === "Dana Reyes"));
  assert.equal(all.companies.length, 1);
  const changed = await (await call("PATCH", `contacts/people/${dana.id}`, { role: "Owner" })).json();
  assert.equal(changed.role, "Owner");
  await call("POST", `contacts/people/${dana.id}/notes`, { text: "Asked for the price list." });
  assert.equal((await (await call("GET", `contacts/people/${dana.id}`)).json()).notes.length, 1);
  assert.deepEqual(await (await call("POST", "contacts/import", { csv: "name,email\nAva Lin,ava@mill.example\n" })).json(), { added: 1, skipped: 0, noName: 0, already: 0, badEmail: 0 });
  assert.equal((await call("GET", "contacts/people/0000000000000000")).status, 400);
  assert.equal((await call("DELETE", `contacts/people/${dana.id}`)).status, 200);
  assert.equal((await call("DELETE", `contacts/people/${dana.id}`)).status, 400);
});

test("apps: only known ones can be added, and removing one keeps its records", async () => {
  assert.equal((await call("POST", "apps/nonsense", {})).status, 404);
  assert.equal((await call("POST", "apps/contacts", {})).status, 200);
  // Settings can take an app away, never add one: that goes through the signed catalog.
  const added = await (await call("PUT", "settings", { apps: ["contacts", "nonsense", "files"] })).json();
  assert.deepEqual(added.apps, ["contacts"]);
  const removed = await (await call("PUT", "settings", { apps: [] })).json();
  assert.deepEqual(removed.apps, []);
  assert.ok((await (await call("GET", "contacts")).json()).people.length > 0, "the people are still there");
});

test("the team and the catalogue answer quickly once read", async () => {
  // The first ask reads some eighty files; after that they are read again only when one changes.
  await call("GET", "orgs");
  await call("GET", "marketplace");
  const started = performance.now();
  for (let i = 0; i < 5; i++) await (await call("GET", "orgs")).json();
  const each = (performance.now() - started) / 5;
  assert.ok(each < 400, `asking for the team took ${Math.round(each)} ms each time; it took about 1,400 before the files were kept`);
});

test("every page's data can be asked for on a new installation, and answers with data, not a fault", async () => {
  // What each page asks for when it opens. On an empty installation each must answer 200 with JSON.
  const pages = ["state", "me", "login", "orgs", "crew", "marketplace", "conversations", "sessions", "quests", "work", "goals", "jobs", "inbox", "usage", "spaces", "guardrails", "sensitivity", "security-center", "audit", "contacts", "guide", "legal", "quest-templates", "speech", "library", "workspace/office", "workspace/office-templates", "gateway/problems"];
  const bad: string[] = [];
  for (const page of pages) {
    const res = await call("GET", page);
    const body = await res.text();
    let json = true;
    try {
      JSON.parse(body);
    } catch {
      json = false;
    }
    if (res.status !== 200 || !json) bad.push(`${page}: ${res.status}${json ? "" : " (not JSON)"} ${body.slice(0, 80)}`);
  }
  assert.deepEqual(bad, []);
  // An address that is not a page's is refused, not a fault.
  assert.equal((await call("GET", "no-such-page")).status, 404);
});

test("goals and projects over the web: made, listed, changed, and refused when they make no sense", async () => {
  const goal = await (await call("POST", "goals", { title: "40 wholesale customers", target: 40, current: 12, unit: "customers" })).json();
  assert.equal(goal.title, "40 wholesale customers");
  assert.equal((await call("POST", "goals", { title: "  " })).status, 400);
  const project = await (await call("POST", "projects", { title: "Spring menu launch", description: "Prices, posts and the supplier list." })).json();
  const id = project.id ?? project.project?.id;
  assert.ok(id, "a new project comes back with its id");
  const listed = await (await call("GET", "goals")).json();
  assert.ok(listed.goals.some((g: { title: string }) => g.title === "40 wholesale customers"));
  assert.ok(listed.projects.some((p: { title: string }) => p.title === "Spring menu launch"));
  assert.equal((await call("PATCH", `goals/${goal.id}`, { current: 15 })).status, 200);
  assert.equal((await (await call("GET", "goals")).json()).goals.find((g: { id: string }) => g.id === goal.id).current, 15);
  assert.equal((await call("GET", "projects/0000000000000000")).status, 400);
});

test("a service Talqava does not offer can be asked for, and the request is kept", async () => {
  assert.equal((await call("POST", "integrations/wanted", { name: "   " })).status, 400);
  const first = await (await call("POST", "integrations/wanted", { name: "QuickBooks" })).json();
  assert.deepEqual(first.wanted, ["QuickBooks"]);
  // Asking twice is one request.
  const again = await (await call("POST", "integrations/wanted", { name: "quickbooks" })).json();
  assert.equal(again.wanted.length, 1);
  assert.equal((await call("GET", "integrations/services/gmail/recent")).status, 200);
  assert.equal((await call("GET", "integrations/services/nothing/recent")).status, 400);
});

test("a task can be given its own AI model, and one that is not connected is caught before the task is made", async () => {
  const crew = (await (await call("GET", "crew")).json()) as { bots: { id: string }[] };
  const owner = crew.bots[0]?.id;
  assert.ok(owner, "a new office has someone to give work to");
  const odd = await call("POST", "work", { owner, description: "Plan our spring sale", model: "not a model" });
  assert.equal(odd.status, 400);
  assert.match(((await odd.json()) as { error: string }).error, /from the list/);
  const missing = (await (await call("POST", "work", { owner, description: "Plan our spring sale", model: "nowhere/some-model" })).json()) as { needs?: { id: string; detail: string; canSkip: boolean }[]; item?: unknown };
  assert.equal(missing.item, undefined, "no task is made");
  const need = missing.needs?.find((n) => n.id === "model-key");
  assert.ok(need && !need.canSkip);
  assert.match(need.detail, /The model chosen for this task "nowhere\/some-model"/);
});
