// The one-minute tour: its words, how long each scene stays, when it opens by itself, and its script in Help.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SCENES, WORDS, clock, directionOf, sceneSeconds, timeline, tourLanguage, tourWanted } from "../../public/tour-words.ts";

test("every language has every word the tour shows", () => {
  const keys = (o: object) => Object.keys(o).sort();
  for (const [lang, w] of Object.entries(WORDS)) {
    assert.deepEqual(keys(w), keys(WORDS.en), lang);
    assert.deepEqual(keys(w.captions), keys(WORDS.en.captions), lang);
    assert.deepEqual(keys(w.sample), keys(WORDS.en.sample), lang);
    for (const s of SCENES) assert.ok(w.captions[s.id], `${lang}: ${s.id}`);
  }
});

test("captions stay short: at most 13 words each", () => {
  for (const [id, caption] of Object.entries(WORDS.en.captions)) assert.ok(caption.split(/\s+/).length <= 13, id);
});

test("the English tour lasts a minute, and a longer caption gets longer to read", () => {
  const { parts, total } = timeline(WORDS.en);
  assert.equal(parts.length, 8);
  assert.equal(total, 60);
  assert.equal(parts[1].at, 6);
  assert.equal(sceneSeconds({ id: "x", place: null, base: 2 }, "Hi"), 5);
  assert.ok(sceneSeconds({ id: "x", place: null, base: 7 }, "x".repeat(140)) > 7);
});

test("the tour speaks the computer's language when it has it, and mirrors for right-to-left", () => {
  assert.equal(tourLanguage(["fr-FR", "en-GB"]), "en");
  assert.equal(tourLanguage([]), "en");
  assert.equal(directionOf("ar-EG"), "rtl");
  assert.equal(directionOf("en"), "ltr");
  assert.equal(clock(65), "1:05");
});

test("the tour opens by itself only on a first run", () => {
  const store = (kept: Record<string, string>) => (key: string) => kept[key] ?? null;
  assert.equal(tourWanted(store({})), true);
  assert.equal(tourWanted(store({ "talqava.tour": "seen" })), false);
  assert.equal(tourWanted(store({ "talqava.welcomed": "1" })), false);
  assert.equal(tourWanted(store({ "talqava.setup": "done" })), false);
  assert.equal(tourWanted(() => { throw new Error("no storage"); }), false);
});

test("the script in Help matches the tour's captions", () => {
  const guide = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "guide", "tour.md"), "utf8");
  SCENES.forEach((s, i) => assert.ok(guide.includes(`${i + 1}. ${WORDS.en.captions[s.id]}`), s.id));
});
