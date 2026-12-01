// The Files drive on this computer: stars, colours and tags that follow a file when it moves, Recent, earlier
// versions that nothing loses, zip downloads and what takes up room. All with no account.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

let D: typeof import("../../src/local/drive.ts");
let library: typeof import("../../src/local/library.ts").library;
let org: any;

before(async () => {
  process.env.TALQAVA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "talqava-drive-"));
  await import("../../src/local/store.ts");
  D = await import("../../src/local/drive.ts");
  ({ library } = await import("../../src/local/library.ts"));
  const { orgs } = await import("../../src/local/orgs.ts");
  org = orgs.active();
});

test("stars, colours and tags are kept, checked, and follow a file when it moves", async () => {
  await library.makeFolder(org, "", "Clients");
  await library.add(org, "brief.txt", Buffer.from("The spring brief"), "Clients");
  D.drive.mark(org, "Clients/brief.txt", { starred: true, color: "blue", tags: ["2026", " 2026 ", "acme", ""] });
  D.drive.mark(org, "Clients", { color: "green" });
  assert.deepEqual(D.drive.marks(org).get("Clients/brief.txt"), { path: "Clients/brief.txt", starred: true, color: "blue", tags: ["2026", "acme"], openedAt: 0 });
  assert.throws(() => D.drive.mark(org, "Clients/brief.txt", { color: "chartreuse" }), /not one of the colours/);
  assert.deepEqual(D.drive.tags(org), [{ name: "2026", count: 1 }, { name: "acme", count: 1 }]);

  await library.move(org, [{ kind: "folder", path: "Clients" }], "", "Customers");
  const marks = D.drive.marks(org);
  assert.equal(marks.get("Customers/brief.txt")?.starred, true, "a file's marks go with its folder");
  assert.equal(marks.get("Customers")?.color, "green");
  assert.equal(marks.has("Clients/brief.txt"), false);

  D.drive.mark(org, "Customers", { color: "" });
  assert.equal(D.drive.marks(org).has("Customers"), false, "a mark with nothing on it is forgotten");
});

test("Recent remembers what was opened", async () => {
  await library.add(org, "menu.txt", Buffer.from("Cupcakes"), "");
  D.drive.opened(org, "menu.txt", 1000);
  assert.equal(D.drive.marks(org).get("menu.txt")?.openedAt, 1000);
});

test("replacing a file keeps the old one, and bringing a version back loses nothing", async () => {
  await library.add(org, "prices.txt", Buffer.from("one"), "");
  const first = await D.drive.replace(org, "prices.txt", Buffer.from("two"));
  assert.equal(first.kept?.size, 3);
  await D.drive.replace(org, "prices.txt", Buffer.from("three"));
  const full = path.join(process.env.TALQAVA_DATA_DIR!, "organizations", org.id, "Library", "prices.txt");
  assert.equal(fs.readFileSync(full, "utf8"), "three");
  const versions = D.drive.versions(org, "prices.txt");
  assert.equal(versions.length, 2);
  assert.equal(D.drive.versionData(org, "prices.txt", versions[1].id).toString(), "one", "newest first");
  await D.drive.restoreVersion(org, "prices.txt", versions[1].id);
  assert.equal(fs.readFileSync(full, "utf8"), "one");
  assert.equal(D.drive.versions(org, "prices.txt").length, 3, "what was there is kept as a version too");
  assert.equal(D.drive.versionCounts(org).get("prices.txt"), 3);

  await library.move(org, [{ kind: "file", path: "prices.txt" }], "", "price-list.txt");
  assert.equal(D.drive.versions(org, "price-list.txt").length, 3, "versions go with a renamed file");
  await assert.rejects(D.drive.restoreVersion(org, "price-list.txt", "nope"), /not kept any more/);
});

test("deleting keeps marks and versions for putting back; removing for good forgets them", async () => {
  await library.add(org, "old.txt", Buffer.from("a"), "");
  await D.drive.replace(org, "old.txt", Buffer.from("b"));
  D.drive.mark(org, "old.txt", { starred: true });
  await library.remove(org, [{ kind: "file", path: "old.txt" }]);
  const gone = library.deleted(org).find((t) => t.name === "old.txt")!;
  await library.restore(org, gone.id);
  assert.equal(D.drive.marks(org).get("old.txt")?.starred, true);
  assert.equal(D.drive.versions(org, "old.txt").length, 1);
  await library.remove(org, [{ kind: "file", path: "old.txt" }]);
  library.purge(org, library.deleted(org).find((t) => t.name === "old.txt")!.id);
  assert.equal(D.drive.marks(org).has("old.txt"), false);
  assert.equal(D.drive.versions(org, "old.txt").length, 0);
});

test("a zip holds what was chosen, named from where it was chosen", async () => {
  await library.makeFolder(org, "", "Zips");
  await library.add(org, "a.txt", Buffer.from("alpha"), "Zips");
  await library.makeFolder(org, "Zips", "Inner");
  await library.add(org, "b.txt", Buffer.from("beta"), "Zips/Inner");
  const zip = D.drive.zip(org, [{ kind: "file", path: "Zips/a.txt" }, { kind: "folder", path: "Zips/Inner" }]);
  const names: string[] = [];
  for (let at = 0; zip.readUInt32LE(at) === 0x04034b50; ) {
    const size = zip.readUInt32LE(at + 18);
    const n = zip.readUInt16LE(at + 26);
    const name = zip.subarray(at + 30, at + 30 + n).toString();
    const data = zip.subarray(at + 30 + n, at + 30 + n + size);
    assert.equal(zip.readUInt32LE(at + 14), zlib.crc32(data));
    names.push(`${name}=${data}`);
    at += 30 + n + size;
  }
  assert.deepEqual(names.sort(), ["Inner/b.txt=beta", "a.txt=alpha"]);
  assert.throws(() => D.drive.zip(org, [{ kind: "file", path: "../../etc/passwd" }]), /nothing to download/);
});

test("what takes up room adds up", () => {
  const r = D.drive.summary(org);
  assert.equal(r.files, library.list(org).length);
  assert.equal(r.bytes, library.list(org).reduce((n, d) => n + d.size, 0));
  assert.ok(r.versions > 0);
  assert.equal(r.largest[0].size, Math.max(...library.list(org).map((d) => d.size)));
});

test("copying makes real copies, numbered beside the original, and duplicates are found", async () => {
  await library.makeFolder(org, "", "Copies");
  await library.add(org, "plan.txt", Buffer.from("the plan"), "Copies");
  const same = await library.copy(org, [{ kind: "file", path: "Copies/plan.txt" }], "Copies");
  assert.equal(same.copied.length, 1);
  assert.notEqual(same.copied[0], "Copies/plan.txt");
  const folder = await library.copy(org, [{ kind: "folder", path: "Copies" }], "");
  assert.match(folder.copied[0], /^Copies.+/);
  assert.equal(library.list(org).filter((d) => d.path.startsWith(`${folder.copied[0]}/`)).length, 2, "a copied folder holds copies of everything in it");
  await assert.rejects(library.copy(org, [{ kind: "folder", path: "Copies" }], "Copies"), /inside itself/);
  const dupes = D.drive.duplicates(org).find((g) => g.paths.includes("Copies/plan.txt"))!;
  assert.equal(dupes.paths.length, 4);
  assert.equal(dupes.size, 8);
  assert.ok(D.drive.summary(org).duplicates.length >= 1);
});
