// What the app keeps in memory while a file is unchanged must never hide a save of its own, even two saves of the
// same length in the same instant, when the file's time and size look just as they did.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.TALQAVA_DATA_DIR = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "talqava-kept-")), "data");
let store: typeof import("../../src/local/store.ts");
let Q: typeof import("../../src/local/quests.ts");

before(async () => {
  store = await import("../../src/local/store.ts");
  store.initStore?.();
  Q = await import("../../src/local/quests.ts");
});

test("settings: every save is seen at once, and what a caller is given is its own copy", () => {
  for (const name of ["Aa", "Bb", "Cc", "Dd", "Ee", "Ff"]) {
    store.saveConfig({ agentName: name });
    assert.equal(store.getConfig().agentName, name);
  }
  const mine = store.getConfig();
  mine.agentName = "Changed in my copy";
  mine.providers.push({ id: "made-up" } as never);
  assert.equal(store.getConfig().agentName, "Ff");
  assert.ok(!store.getConfig().providers.some((p) => p.id === "made-up"));
});

test("conversations: the list follows every save, and one unreadable file does not take the list with it", () => {
  const c = store.conversations.create({ title: "Aaaa" });
  for (const title of ["Bbbb", "Cccc", "Dddd"]) {
    c.title = title;
    store.conversations.save(c, { touch: false });
    assert.equal(store.conversations.list().find((x) => x.id === c.id)?.title, title);
  }
  const dir = path.join(process.env.TALQAVA_DATA_DIR!, "conversations");
  const folder = fs.existsSync(dir) ? dir : path.dirname(fs.readdirSync(process.env.TALQAVA_DATA_DIR!, { recursive: true, encoding: "utf8" }).map((f) => path.join(process.env.TALQAVA_DATA_DIR!, f)).find((f) => f.endsWith(`${c.id}.json`))!);
  fs.writeFileSync(path.join(folder, "0000000000000bad.json"), "{ this is not json");
  const said = console.error;
  console.error = () => {};
  try {
    assert.ok(store.conversations.list().some((x) => x.id === c.id), "the readable conversation is still listed");
  } finally {
    console.error = said;
  }
  store.conversations.remove(c.id);
  assert.ok(!store.conversations.list().some((x) => x.id === c.id));
});

test("tasks: a task read is the caller's own copy, every save is seen at once, and a removed task is gone", () => {
  const quest = { id: "abcdef0123456789", title: "First", status: "running", createdAt: new Date().toISOString(), updatedAt: "", bot: { id: "a", name: "An agent" }, steps: 0 } as never as import("../../src/local/quests.ts").Quest;
  Q.questStore.save(quest);
  for (const title of ["Aaaaa", "Bbbbb", "Ccccc"]) {
    const mine = Q.questStore.get(quest.id)!;
    mine.title = title;
    Q.questStore.save(mine);
    assert.equal(Q.questStore.get(quest.id)!.title, title);
  }
  const copy = Q.questStore.get(quest.id)!;
  copy.title = "Changed in my copy";
  assert.equal(Q.questStore.get(quest.id)!.title, "Ccccc");
  // Read once and shared, for work that only looks.
  assert.equal(Q.questStore.together(() => Q.questStore.list().length), 1);
  Q.questStore.remove(quest.id);
  assert.equal(Q.questStore.get(quest.id), null);
  assert.equal(Q.questStore.list().length, 0);
});
