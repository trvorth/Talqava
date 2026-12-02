// The one-minute tour's words, and how long each scene stays on screen.
//
// Every word the tour shows lives here, apart from the drawings, so a translator only touches this file: add a
// language under WORDS with the same keys. Nothing here touches the page, so it is tested on its own
// (test/ui/tour.test.ts), and the Help guide's copy of the script (guide/tour.md) is checked against it.

/** The places on the left bar a scene can light up: the same names the bar uses. */
export type Place = "home" | "tasks" | "team" | "apps" | "help" | "inbox" | "account" | null;

export interface Scene {
  id: string;
  /** What the scene lights up on the left bar. */
  place: Place;
  /** The shortest time it stays, in seconds, before the caption's length is counted. */
  base: number;
}

/** The eight scenes, in order. Their words are under the same id in WORDS. */
export const SCENES: Scene[] = [
  { id: "welcome", place: null, base: 6 },
  { id: "home", place: "home", base: 8 },
  { id: "tasks", place: "tasks", base: 8 },
  { id: "team", place: "team", base: 8 },
  { id: "inbox", place: "inbox", base: 8 },
  { id: "apps", place: "apps", base: 8 },
  { id: "key", place: null, base: 7 },
  { id: "help", place: "help", base: 7 },
];

export interface TourWords {
  /** The opening card, before anything moves or plays. */
  title: string;
  lead: string;
  watch: string;
  skip: string;
  /** The controls under the tour. */
  pause: string;
  play: string;
  back: string;
  next: string;
  musicOn: string;
  musicOff: string;
  skipTour: string;
  start: string;
  /** "Scene 2 of 8", with {n} and {total}. */
  sceneOf: string;
  /** The left bar's names. */
  places: Record<Exclude<Place, null>, string>;
  /** One caption per scene: the whole explanation, at most 13 words. */
  captions: Record<string, string>;
  /** The made-up examples drawn inside the scenes. */
  sample: Record<string, string>;
}

export const WORDS: Record<string, TourWords> = {
  en: {
    title: "Welcome to Talqava Office",
    lead: "A one-minute tour of how it works. Every step has a caption, so it works with the sound off.",
    watch: "Watch the 1-minute tour",
    skip: "Skip",
    pause: "Pause",
    play: "Play",
    back: "Back",
    next: "Next",
    musicOn: "Music on",
    musicOff: "Music off",
    skipTour: "Skip tour",
    start: "Start",
    sceneOf: "Scene {n} of {total}",
    places: { home: "Home", tasks: "Tasks", team: "Team", apps: "Apps", help: "Help", inbox: "Inbox", account: "Account" },
    captions: {
      welcome: "Welcome to Talqava Office. Simple tools for running your business.",
      home: "Start on Home. Type what you need, and your team gets to work.",
      tasks: "Tasks keeps everything you handed off, and the work that repeats.",
      team: "Your team is AI agents, each with one job. Add one anytime.",
      inbox: "Nothing is sent, changed or deleted until you say yes in Inbox.",
      apps: "Office starts empty. Add only the apps you want, like Files or Contacts.",
      key: "No account needed. Use your own AI key and pay your provider directly.",
      help: "Help is at the bottom left. Watch this tour again anytime.",
    },
    sample: {
      welcomeLine: "Ask for what you need. Your team does the work.",
      ask: "Send the March invoices to my clients",
      invoices: "Prepare March invoices",
      working: "Working",
      weekly: "Weekly sales summary",
      everyMonday: "Every Monday",
      supplier: "Reply to supplier",
      done: "Done",
      bookkeeper: "Bookkeeper",
      bookkeeperJob: "Invoices and bills",
      writer: "Writer",
      writerJob: "Emails and posts",
      addSomeone: "Add someone",
      approve: "Send 12 invoices?",
      approveWhy: "Bookkeeper is ready to email your clients.",
      yes: "Yes",
      files: "Files",
      contacts: "Contacts",
      sheets: "Sheets",
      add: "Add",
      keepsData: "Removing an app never deletes your data.",
      yourKey: "Your AI key",
      account: "Talqava account",
      optional: "Optional",
      ready: "You're ready",
      readyLine: "Help, your settings and this tour are always one click away.",
    },
  },
};

/** Languages written right to left: the tour mirrors for these, with the bar on the right. */
const RTL = new Set(["ar", "fa", "he", "ur"]);

/** The tour's language for the computer's: its own if the tour has it, else English. */
export function tourLanguage(asked: readonly string[] = []): string {
  for (const tag of asked) {
    const lang = String(tag).toLowerCase().split("-")[0];
    if (WORDS[lang]) return lang;
  }
  return "en";
}

/** Which way a language is written. */
export const directionOf = (lang: string): "rtl" | "ltr" => (RTL.has(lang.toLowerCase().split("-")[0]) ? "rtl" : "ltr");

/**
 * How long a scene stays, in seconds: its own time, or longer when its caption is long, so a longer translation
 * still has time to be read. Never under five seconds.
 */
export function sceneSeconds(scene: Scene, caption: string): number {
  const toRead = 1.5 + caption.length / 15;
  return Math.round(Math.max(5, scene.base, toRead) * 10) / 10;
}

/** Each scene's start and length, and the whole tour's length. */
export function timeline(words: TourWords) {
  let at = 0;
  const parts = SCENES.map((scene) => {
    const seconds = sceneSeconds(scene, words.captions[scene.id] ?? "");
    const part = { scene, at, seconds };
    at += seconds;
    return part;
  });
  return { parts, total: at };
}

/** "0:08" for eight seconds. */
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** Whether the tour opens by itself: only on a first run, never once it was seen, skipped, or Office was set up before it existed. */
export function tourWanted(read: (key: string) => string | null): boolean {
  try {
    return !read("talqava.tour") && !read("talqava.welcomed") && read("talqava.setup") !== "done";
  } catch {
    return false;
  }
}
