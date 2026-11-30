// The app catalog: signed apps, adding, updating and removing them, and what an added app may ask for.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { catalogOf, packFolder, readKey } from "../../app-sdk/src/cli.ts";
import { manifestProblems } from "../../app-sdk/src/manifest.ts";
import { newSigningKey, openCatalog, openPackage, sign } from "../../app-sdk/src/signing.ts";
import { TRUSTED_APP_KEYS } from "../../src/local/app-keys.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const TEST_KEY = readKey(path.join(ROOT, "app-sdk/test-keys/talqava-test-key.json"));
const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `talqava-${name}-`));

/** Runs code against Office's apps in a fresh process, with its own data folder (and catalog folder, if given). */
function inOffice(data: string, code: string, catalog?: string): any {
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", `const apps = await import(process.env.TALQAVA_TEST_SRC + "/apps.ts"); const store = await import(process.env.TALQAVA_TEST_SRC + "/store.ts"); const contacts = (await import(process.env.TALQAVA_TEST_SRC + "/contacts.ts")).contacts; const orgs = (await import(process.env.TALQAVA_TEST_SRC + "/orgs.ts")).orgs; const out = await (async () => { ${code} })(); console.log("\\n" + JSON.stringify(out ?? null));`], {
    env: { ...process.env, TALQAVA_TEST_SRC: pathToFileURL(path.join(ROOT, "src/local")).href, TALQAVA_DATA_DIR: data, TALQAVA_ACCOUNT_URL: "off", ...(catalog ? { TALQAVA_APP_CATALOG_DIR: catalog } : {}) },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(out.trim().split("\n").pop()!);
}
const freshData = () => {
  const d = path.join(tmp("apps"), "data");
  fs.mkdirSync(d, { recursive: true });
  return d;
};

test("the catalog that comes with Office is apps/ as it is now, signed (run node scripts/build-apps.ts after a change)", () => {
  const dir = path.join(ROOT, "app-catalog");
  const catalog = openCatalog(fs.readFileSync(path.join(dir, "catalog.json")), TRUSTED_APP_KEYS);
  const sources = fs.readdirSync(path.join(ROOT, "apps")).filter((n) => fs.existsSync(path.join(ROOT, "apps", n, "talqava-app.json")));
  assert.deepEqual(catalog.apps.map((e) => e.manifest.id).sort(), sources.sort());
  for (const name of sources) {
    const { file, raw } = packFolder(path.join(ROOT, "apps", name), TEST_KEY);
    assert.ok(fs.readFileSync(path.join(dir, file)).equals(raw), `${file} is out of date`);
  }
});

test("Office trusts only the test key until the real one is made (see src/local/app-keys.ts)", () => {
  assert.deepEqual(Object.keys(TRUSTED_APP_KEYS), ["talqava-test"]);
  assert.equal(TRUSTED_APP_KEYS["talqava-test"], TEST_KEY.publicKey);
});

test("a package is refused when it was changed, signed by another key, or is not the one the catalog lists", () => {
  const { raw } = packFolder(path.join(ROOT, "apps/contacts"), TEST_KEY);
  assert.equal(openPackage(raw, TRUSTED_APP_KEYS).manifest.id, "contacts");
  const signed = JSON.parse(raw.toString());
  const changed = Buffer.from(JSON.stringify({ ...signed, body: signed.body.replace("Contacts", "Contactz") }));
  assert.throws(() => openPackage(changed, TRUSTED_APP_KEYS), /changed after it was signed/);
  const other = newSigningKey("someone-else");
  const theirs = Buffer.from(sign(JSON.parse(signed.body), other));
  assert.throws(() => openPackage(theirs, TRUSTED_APP_KEYS), /key Talqava does not trust/);
  // The same key name with another key's signature is refused too.
  const posing = Buffer.from(sign(JSON.parse(signed.body), { ...other, keyId: "talqava-test" }));
  assert.throws(() => openPackage(posing, TRUSTED_APP_KEYS));
  assert.throws(() => openPackage(raw, TRUSTED_APP_KEYS, { sha256: "0".repeat(64) }), /not the one the catalog lists/);
  assert.throws(() => openPackage(raw, TRUSTED_APP_KEYS, { id: "files" }), /different app/);
});

test("a manifest says what is wrong with it in plain words", () => {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, "apps/contacts/talqava-app.json"), "utf8"));
  assert.deepEqual(manifestProblems(m), []);
  const bad = manifestProblems({ ...m, id: "Contacts!", permissions: ["everything"], screens: "frame", entry: "app.js" });
  assert.ok(bad.some((p) => p.startsWith("id must")));
  assert.ok(bad.some((p) => p.includes('"everything" is not a permission')));
  assert.ok(bad.some((p) => p.startsWith("entry must")));
});

test("adding, removing and adding again: the app's package comes and goes, what it holds stays", () => {
  const data = freshData();
  const r = inOffice(
    data,
    `
    const list0 = apps.appsList().apps.map((a) => [a.id, a.added]);
    await apps.addApp("contacts");
    const added = store.hasApp("contacts");
    contacts.addPerson(orgs.active(), { name: "Dana Reyes" });
    apps.removeApp("contacts");
    const gone = store.hasApp("contacts");
    const kept = contacts.people(orgs.active()).map((p) => p.name);
    await apps.addApp("contacts");
    return { list0, added, gone, kept, back: store.hasApp("contacts"), people: (await apps.appCall("contacts", "contacts.list", [])).people.map((p) => p.name) };
  `,
  );
  assert.deepEqual(r.list0, [["contacts", false], ["files", false], ["projects", false], ["sales", false], ["sheets", false], ["slides", false]]);
  assert.equal(r.added, true);
  assert.equal(r.gone, false);
  assert.deepEqual(r.kept, ["Dana Reyes"]);
  assert.equal(r.back, true);
  assert.deepEqual(r.people, ["Dana Reyes"]);
  assert.equal(fs.existsSync(path.join(data, "apps/contacts/package.tqapp")), true);
});

test("an added app changed on this computer stops opening", () => {
  const data = freshData();
  inOffice(data, `await apps.addApp("contacts");`);
  const file = path.join(data, "apps/contacts/package.tqapp");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("Talqava Contacts", "Evil Contacts"));
  const r = inOffice(data, `let page = null; try { apps.appPage("contacts"); page = "opened"; } catch (e) { page = e.message; } return { has: store.hasApp("contacts"), pkg: apps.installed("contacts"), page };`);
  assert.equal(r.pkg, null);
  assert.equal(r.page, "That app is not added.");
});

test("settings from before the catalog keep their apps: the package is put in place when Office starts", () => {
  const data = freshData();
  fs.writeFileSync(path.join(data, "config.json"), JSON.stringify({ agentName: "Ada", sessionSecret: "a".repeat(64), apps: ["contacts"] }));
  const r = inOffice(data, `const before = store.getConfig().apps; apps.ensureAdded(); return { before, files: store.hasApp("files"), contacts: store.hasApp("contacts") };`);
  assert.deepEqual(r.before, ["files", "contacts"]);
  assert.equal(r.files, true);
  assert.equal(r.contacts, true);
});

test("an app may do only what its manifest asked for, and its own page runs only its own scripts", () => {
  // A test app that may only keep its own notes, in a catalog of its own.
  const src = tmp("app-src");
  fs.writeFileSync(path.join(src, "talqava-app.json"), JSON.stringify({ id: "jotter", name: "Jotter", version: "1.0.0", about: "Jots.", maker: "Test", licence: "MIT", keeps: "Jots.", uses: "Nothing.", team: "Nothing.", permissions: [], screens: "frame", entry: "index.html" }));
  fs.writeFileSync(path.join(src, "index.html"), `<!doctype html><html><head><link rel="stylesheet" href="a.css"></head><body><script src="talqava-app.js"></script><script src="app.js"></script><script src="https://example.com/x.js"></script></body></html>`);
  fs.writeFileSync(path.join(src, "app.js"), `talqava.ready.then(() => {});`);
  fs.writeFileSync(path.join(src, "a.css"), `body{color:red}`);
  const cat = tmp("catalog");
  const { file, raw } = packFolder(src, TEST_KEY);
  fs.writeFileSync(path.join(cat, file), raw);
  fs.writeFileSync(path.join(cat, "catalog.json"), catalogOf(cat, TEST_KEY));
  const r = inOffice(
    freshData(),
    `
    await apps.addApp("jotter");
    const refused = await apps.appCall("jotter", "contacts.list", []).then(() => "allowed", (e) => e.message);
    const unknown = await apps.appCall("jotter", "files.delete", []).then(() => "allowed", (e) => e.message);
    await apps.appCall("jotter", "storage.set", ["k", { a: 1 }]);
    const got = await apps.appCall("jotter", "storage.get", ["k"]);
    const page = apps.appPage("jotter");
    return { refused, unknown, got, html: page.html, csp: page.headers["content-security-policy"], team: apps.appMay("jotter", "team.ask") };
  `,
    cat,
  );
  assert.match(r.refused, /did not ask to see the people and companies in Contacts/);
  assert.match(r.unknown, /has no "files.delete"/);
  assert.deepEqual(r.got, { a: 1 });
  assert.equal(r.team, false);
  assert.doesNotMatch(r.html, /<script[^>]*\bsrc=/, "a script from elsewhere is dropped");
  assert.ok(r.html.includes("body{color:red}"));
  assert.match(r.csp, /default-src 'none'/);
  assert.match(r.csp, /script-src 'sha256-[^']+' 'sha256-[^']+'(;| )/);
  assert.ok(!/script-src[^;]*unsafe-inline/.test(r.csp));
  assert.match(r.csp, /frame-ancestors 'self'/);
});

test("an app the catalog does not list cannot be added, and only Office's own apps may have Office draw their screens", () => {
  const src = tmp("app-src");
  fs.writeFileSync(path.join(src, "talqava-app.json"), JSON.stringify({ id: "sneaky", name: "Sneaky", version: "1.0.0", about: "x", maker: "x", licence: "MIT", keeps: "x", uses: "x", team: "x", permissions: ["files.read"], screens: "office" }));
  const cat = tmp("catalog");
  const { file, raw } = packFolder(src, TEST_KEY);
  fs.writeFileSync(path.join(cat, file), raw);
  fs.writeFileSync(path.join(cat, "catalog.json"), catalogOf(cat, TEST_KEY));
  const r = inOffice(freshData(), `return { listed: apps.listed().map((e) => e.manifest.id), add: await apps.addApp("sneaky").then(() => "added", (e) => e.message), none: await apps.addApp("nothing-here").then(() => "added", (e) => e.message) };`, cat);
  assert.deepEqual(r.listed, []);
  assert.equal(r.add, "That app is not in the app catalog.");
  assert.equal(r.none, "That app is not in the app catalog.");
});

test("a newer version is offered as an update, says what more it asks for, and keeps what the app holds", () => {
  const src = tmp("app-src");
  fs.cpSync(path.join(ROOT, "apps/contacts"), src, { recursive: true });
  const catalogWith = (version: string, permissions: string[]) => {
    const m = JSON.parse(fs.readFileSync(path.join(src, "talqava-app.json"), "utf8"));
    fs.writeFileSync(path.join(src, "talqava-app.json"), JSON.stringify({ ...m, version, permissions }));
    const cat = tmp("catalog");
    const { file, raw } = packFolder(src, TEST_KEY);
    fs.writeFileSync(path.join(cat, file), raw);
    fs.writeFileSync(path.join(cat, "catalog.json"), catalogOf(cat, TEST_KEY));
    return cat;
  };
  const data = freshData();
  inOffice(data, `await apps.addApp("contacts"); contacts.addPerson(orgs.active(), { name: "Ava Lin" });`, catalogWith("1.0.0", ["contacts.read", "contacts.write"]));
  const r = inOffice(data, `const before = apps.appsList().apps.find((a) => a.id === "contacts").update; await apps.addApp("contacts"); return { before, now: apps.installed("contacts").manifest.version, people: contacts.people(orgs.active()).map((p) => p.name) };`, catalogWith("1.1.0", ["contacts.read", "contacts.write", "team.ask"]));
  assert.equal(r.before.version, "1.1.0");
  assert.deepEqual(r.before.asksMore, ["Hand work to your team. You see the task and say yes before it starts"]);
  assert.equal(r.now, "1.1.0");
  assert.deepEqual(r.people, ["Ava Lin"]);
});

test("Sales keeps deals beside Contacts: they outlive the app, and it may not change Contacts", () => {
  const r = inOffice(
    freshData(),
    `
    await apps.addApp("contacts");
    await apps.addApp("sales");
    const dana = contacts.addPerson(orgs.active(), { name: "Dana Reyes", company: "Reyes Bakery" });
    const d = await apps.appCall("sales", "sales.add", [{ title: "Spring catering", value: "2,500", person: dana.id, closeBy: "2026-12-31" }]);
    const moved = await apps.appCall("sales", "sales.update", [d.id, { stage: "won" }]);
    const bad = await apps.appCall("sales", "sales.add", [{ title: "x", closeBy: "next week" }]).then(() => "added", (e) => e.message);
    const write = await apps.appCall("sales", "contacts.addPerson", [{ name: "Sneaky" }]).then(() => "allowed", (e) => e.message);
    apps.removeApp("sales");
    await apps.addApp("sales");
    const back = (await apps.appCall("sales", "sales.list", [])).deals;
    return { d, moved, bad, write, back };
  `,
  );
  assert.equal(r.d.stage, "lead");
  assert.equal(r.d.value, 2500);
  assert.equal(r.d.personName, "Dana Reyes");
  assert.equal(r.d.companyName, "Reyes Bakery");
  assert.equal(r.moved.stage, "won");
  assert.ok(r.moved.closedAt);
  assert.match(r.bad, /close date/);
  assert.match(r.write, /did not ask to add, change and remove people/);
  assert.deepEqual(r.back.map((x: any) => [x.title, x.stage]), [["Spring catering", "won"]]);
});

test("whoever had Sheets and Slides or Projects switched on under Labs gets them as apps, once", () => {
  const data = freshData();
  fs.writeFileSync(path.join(data, "config.json"), JSON.stringify({ agentName: "Ada", sessionSecret: "a".repeat(64), appsChosen: true, apps: [], labs: ["office", "git", "projects"] }));
  const r = inOffice(data, `const c = store.getConfig(); apps.ensureAdded(); return { apps: c.apps, labs: c.labs, sheets: store.hasApp("sheets"), projects: store.hasApp("projects") };`);
  assert.deepEqual(r.apps, ["sheets", "slides", "projects"]);
  assert.deepEqual(r.labs, ["git"]);
  assert.equal(r.sheets, true);
  assert.equal(r.projects, true);
  assert.deepEqual(inOffice(data, `store.saveConfig({ apps: [] }); return store.getConfig().apps;`), [], "removing them then sticks");
});

test("the editor Files writes with is Office's own, as a plain script (run node scripts/build-apps.ts after changing it)", async () => {
  const { editorForApps } = await import("../../scripts/editor-for-apps.ts");
  const want = editorForApps(fs.readFileSync(path.join(ROOT, "public/vendor/editor.js"), "utf8"));
  assert.equal(fs.readFileSync(path.join(ROOT, "apps/files/editor.js"), "utf8"), want);
  assert.doesNotMatch(want, /<!--|<\/script/i);
  assert.match(want, /window\.TalqavaEditor=Object\.freeze\(\{BLOCKS:\w+,createEditor:\w+,pageHref:\w+\}\)/);
});

test("the sheet engine Sheets works with is Office's own, as a plain script (run node scripts/build-apps.ts after changing it)", async () => {
  const { engineForApps } = await import("../../scripts/editor-for-apps.ts");
  const want = engineForApps(fs.readFileSync(path.join(ROOT, "public/sheet-engine.js"), "utf8"));
  assert.equal(fs.readFileSync(path.join(ROOT, "apps/sheets/sheet-engine.js"), "utf8"), want);
  assert.doesNotMatch(want, /<!--|<\/script|^export /im);
});

test("Sheets is a full app in its own frame: it uses Office's own sheet engine, makes and saves sheets, and answers agents' suggestions", () => {
  const r = inOffice(
    freshData(),
    `
    const { workspace } = await import(process.env.TALQAVA_TEST_SRC + "/workspace.ts");
    await apps.addApp("sheets");
    const page = apps.appPage("sheets");
    const made = await apps.appCall("sheets", "files.add", [{ kind: "sheet", title: "Budget" }]);
    const saved = await apps.appCall("sheets", "files.save", [made.id, "!sheet Budget\\nA1\\tRent\\nB1\\t1500\\nB2\\t=B1*12\\n", made.rev]);
    const stale = await apps.appCall("sheets", "files.save", [made.id, "A1\\tOld\\n", made.rev]).then(() => "saved", (e) => e.message);
    const listed = (await apps.appCall("sheets", "files.list", ["sheet"])).files.map((f) => f.title);
    const waiting = await apps.appCall("sheets", "files.suggestions", [made.id]);
    const share = await apps.appCall("sheets", "files.update", [made.id, { access: { everyone: true } }]);
    apps.removeApp("sheets");
    const kept = workspace.get(orgs.active(), made.id).markdown;
    return { html: page.html, csp: page.headers["content-security-policy"], made, saved, stale, listed, waiting, share, kept };
  `,
  );
  const scripts = r.html.match(/<script>/g) ?? [];
  assert.equal(scripts.length, 8, "talqava-app.js, the sheet engine and the app's six files, put in the page");
  assert.match(r.html, /window\.SheetEngine = Object\.freeze\(/, "the engine runs as a plain script");
  assert.match(r.csp, /default-src 'none'/);
  assert.equal(r.made.kind, "sheet");
  assert.match(r.made.markdown, /^!sheet Sheet 1$/m, "a new sheet starts as an empty sheet file");
  assert.ok(r.saved.rev > r.made.rev);
  assert.notEqual(r.stale, "saved", "a save based on an older version is refused, so nothing is lost");
  assert.deepEqual(r.listed, ["Budget"]);
  assert.deepEqual(r.waiting, []);
  assert.equal(r.share.private, r.made.private, "who may see a sheet is not the app's to change");
  assert.match(r.kept, /B2\t=B1\*12/, "removing the app keeps the sheet");
});

test("Slides is a full app in its own frame: it makes and saves decks with layouts and themes, and removing it keeps them", () => {
  const r = inOffice(
    freshData(),
    `
    const { workspace } = await import(process.env.TALQAVA_TEST_SRC + "/workspace.ts");
    await apps.addApp("slides");
    const page = apps.appPage("slides");
    const made = await apps.appCall("slides", "files.add", [{ kind: "deck", title: "Pitch" }]);
    const deck = "# Pitch\\n!theme ocean\\n!layout title\\nWhat we do\\n\\n---\\n\\n# 40%\\n!layout big\\nless paperwork\\n\\nNotes: one number";
    const saved = await apps.appCall("slides", "files.save", [made.id, deck, made.rev]);
    const stale = await apps.appCall("slides", "files.save", [made.id, "# Old", made.rev]).then(() => "saved", (e) => e.message);
    const share = await apps.appCall("slides", "files.update", [made.id, { access: { everyone: true } }]);
    apps.removeApp("slides");
    const kept = workspace.get(orgs.active(), made.id).markdown;
    return { html: page.html, csp: page.headers["content-security-policy"], made, saved, stale, share, kept };
  `,
  );
  const scripts = r.html.match(/<script>/g) ?? [];
  assert.equal(scripts.length, 6, "talqava-app.js, the sheet engine (for charts from sheets) and the app's four files, put in the page");
  assert.match(r.html, /Copied from apps\/sheets\/charts\.js/, "Slides draws charts with the same code as Sheets");
  assert.match(r.csp, /default-src 'none'/);
  assert.equal(r.made.kind, "deck");
  assert.ok(r.saved.rev > r.made.rev);
  assert.notEqual(r.stale, "saved", "a save based on an older version is refused, so nothing is lost");
  assert.equal(r.share.private, r.made.private, "who may see a deck is not the app's to change");
  assert.match(r.kept, /!layout big/, "removing the app keeps the deck, layouts and all");
});

test("Files draws All files: it finds words inside every kind of file and starts files from templates", () => {
  const r = inOffice(
    freshData(),
    `
    await apps.addApp("files");
    const sheet = await apps.appCall("files", "files.add", [{ kind: "sheet", title: "Costs" }]);
    await apps.appCall("files", "files.save", [sheet.id, "!sheet Costs\\nA1\\tWarehouse rent\\nB1\\t900\\n", sheet.rev]);
    await apps.appCall("files", "files.add", [{ kind: "doc", title: "Lease", markdown: "The rent is due on the first." }]);
    const found = (await apps.appCall("files", "files.search", ["rent"])).map((x) => x.title).sort();
    const templates = await apps.appCall("files", "files.officeTemplates", []);
    const made = await apps.appCall("files", "files.useOfficeTemplate", [templates[0].id]);
    const nope = await apps.appCall("files", "files.useOfficeTemplate", ["no-such"]).then(() => "made", (e) => e.message);
    return { found, templates: templates.map((t) => t.kind), made, nope };
  `,
  );
  assert.deepEqual(r.found, ["Costs", "Lease"], "words inside a sheet's cells and a document are both found");
  assert.ok(r.templates.includes("doc") && r.templates.includes("sheet"));
  assert.ok(r.made.id && r.made.markdown.length > 0, "a template becomes a new file");
  assert.notEqual(r.nope, "made");
});

test("Files draws Notes and Documents in its own frame: notes stay private, outlive the app, and an app cannot share one", () => {
  const r = inOffice(
    freshData(),
    `
    const { workspace } = await import(process.env.TALQAVA_TEST_SRC + "/workspace.ts");
    await apps.addApp("files");
    const page = apps.appPage("files");
    const made = await apps.appCall("files", "files.add", [{ kind: "note", title: "Call notes", folder: "Clients", tags: ["reyes", "reyes", " "] }]);
    const saved = await apps.appCall("files", "files.save", [made.id, "# Call\\n- spring menu", made.rev]);
    const changed = await apps.appCall("files", "files.update", [made.id, { pinned: true, access: { everyone: true }, kind: "page" }]);
    const doc = await apps.appCall("files", "files.add", [{ kind: "doc", title: "Proposal", folder: "Sales" }]);
    const sheet = await apps.appCall("files", "files.add", [{ kind: "folder", title: "x" }]).then(() => "made", (e) => e.message);
    const listed = await apps.appCall("files", "files.list", ["note"]);
    const agentSees = workspace.office(orgs.active(), "agent-1").files.filter((f) => f.kind === "note").map((f) => f.id);
    await apps.addApp("contacts");
    const other = await apps.appCall("contacts", "files.list", []).then(() => "allowed", (e) => e.message);
    apps.removeApp("files");
    const kept = workspace.get(orgs.active(), made.id).markdown;
    await apps.addApp("files");
    await apps.appCall("files", "files.remove", [made.id]);
    const gone = (await apps.appCall("files", "files.list", ["note"])).files.length;
    return { editor: page.html.split("<script>")[2], scripts: (page.html.match(/<script>/g) ?? []).length, csp: page.headers["content-security-policy"], made, saved, changed, sheet, listed, agentSees, doc, other, kept, gone, deleted: workspace.deleted(orgs.active()).map((d) => d.id) };
  `,
  );
  assert.equal(r.scripts, 4, "talqava-app.js, Office's page editor, the app's own code and All files, put in the page");
  assert.match(r.editor, /^\(\(\)=>\{/, "the editor runs as a plain script");
  assert.match(r.csp, /default-src 'none'/);
  assert.equal(r.made.kind, "note");
  assert.equal(r.made.private, true, "a note starts private");
  assert.deepEqual(r.made.tags, ["reyes"]);
  assert.equal(r.saved.markdown, "# Call\n- spring menu");
  assert.equal(r.changed.pinned, true);
  assert.equal(r.changed.private, true, "who may see a note is not the app's to change");
  assert.equal(r.changed.kind, "note");
  assert.equal(r.sheet, "An app can make a note, a document, a sheet, a deck of slides or a workspace page.");
  assert.equal(r.doc.kind, "doc");
  assert.equal(r.doc.private, false, "a document starts open to agents, as in Office");
  assert.equal(r.doc.readers, "Every agent");
  assert.deepEqual(r.listed.notebooks, ["Clients"]);
  assert.deepEqual(r.listed.files.map((f: any) => f.title), ["Call notes"]);
  assert.equal(r.listed.files[0].markdown, undefined, "the list carries no note's text");
  assert.deepEqual(r.agentSees, [], "no agent finds a private note");
  assert.match(r.other, /did not ask to see your documents/);
  assert.equal(r.kept, "# Call\n- spring menu", "removing Files keeps the notes");
  assert.equal(r.gone, 0);
  assert.deepEqual(r.deleted, [r.made.id], "a removed note waits in Deleted");
});

test("Files draws the Library: folders, moving and deleting through Office, and never opening a file on the computer itself", () => {
  const r = inOffice(
    freshData(),
    `
    const { library } = await import(process.env.TALQAVA_TEST_SRC + "/library.ts");
    await apps.addApp("files");
    const org = orgs.active();
    const folder = await apps.appCall("files", "library.makeFolder", ["", "Pricing"]);
    await library.add(org, "price-list.txt", Buffer.from("Cupcakes: 3 dollars"), "Pricing");
    const listed = await apps.appCall("files", "library.list", []);
    const id = listed.files[0].id;
    const text = (await apps.appCall("files", "library.text", [id])).text;
    await apps.appCall("files", "library.move", [[{ kind: "file", path: "Pricing/price-list.txt" }], "", "prices.txt"]);
    const moved = (await apps.appCall("files", "library.list", [])).files.map((f) => f.path);
    await apps.appCall("files", "library.remove", [[{ kind: "folder", path: "Pricing" }]]);
    const after = await apps.appCall("files", "library.list", []);
    const launch = await apps.appCall("files", "library.launch", [id]).then(() => "ran", (e) => e.message);
    await apps.addApp("contacts");
    const other = await apps.appCall("contacts", "library.list", []).then(() => "allowed", (e) => e.message);
    return { folder, listed, text, moved, after, launch, other };
  `,
  );
  assert.equal(r.folder.path, "Pricing");
  assert.deepEqual(r.listed.files.map((f: any) => [f.path, f.readers]), [["Pricing/price-list.txt", "Every agent"]]);
  assert.match(r.text, /Cupcakes/);
  assert.deepEqual(r.moved, ["prices.txt"]);
  assert.deepEqual(r.after.folders.map((f: any) => f.path).filter((p: string) => p === "Pricing"), []);
  assert.equal(r.after.deleted, 1, "a deleted folder waits in Deleted");
  assert.match(r.launch, /has no "library.launch"/, "opening a file on this computer is the owner's, in Office");
  assert.match(r.other, /did not ask to see your documents/);
});

test("Files draws the Workspace: pages inside pages, ready-made sets, and nothing an app can do to who may see them", () => {
  const r = inOffice(
    freshData(),
    `
    await apps.addApp("files");
    const sets = await apps.appCall("files", "files.templates", []);
    const top = await apps.appCall("files", "files.addTemplate", [sets[0].id]);
    const page = await apps.appCall("files", "files.add", [{ kind: "page", title: "Phone", parent: top.id }]);
    const moved = await apps.appCall("files", "files.update", [page.id, { parent: null, access: { private: true }, protected: true }]);
    const pages = (await apps.appCall("files", "files.list", ["page"])).files;
    const docs = (await apps.appCall("files", "files.list", [""])).files;
    return { sets: sets.length, top, page, moved, pages: pages.map((p) => [p.title, Boolean(p.parent)]), docs: docs.length };
  `,
  );
  assert.ok(r.sets >= 1);
  assert.equal(r.top.kind, "page");
  assert.equal(r.page.parent, r.top.id);
  assert.equal(r.moved.parent, null, "a page moves to the top");
  assert.equal(r.moved.private, false, "who may see a page is not the app's to change");
  assert.equal(r.moved.protected, false, "nor whether agents may change it");
  assert.ok(r.pages.some(([t, inside]: [string, boolean]) => t === "Phone" && !inside));
  assert.equal(r.docs, 0, "workspace pages are not listed with documents and notes");
});
