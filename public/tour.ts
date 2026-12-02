// The one-minute tour: eight short scenes of Office, each with one caption, and quiet music.
//
// It opens by itself once, on a first run, and can be watched again from Help and the account menu. It starts on a
// still card, so nothing moves or plays until the person chooses; Skip is on screen the whole time and Esc skips too.
// The captions carry every word, so it works with the sound off; with "Reduce motion" on, scenes change without
// movement. The words are in tour-words.ts, so the tour can be translated without touching this file.
import { brandLogo, fill, h, icon } from "/app.js";
import { BAR, makeMix } from "/tour-music.js";
import { SCENES, clock, directionOf, timeline, tourLanguage, tourWanted, WORDS, type Place, type TourWords } from "/tour-words.js";

const SEEN = "talqava.tour";
const MUSIC = "talqava.tourMusic";
/** The composed music, when it is shipped. Until then the tour plays the music made in tour-music.ts. */
const MUSIC_FILE = "/media/tour-music.m4a";

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};

/** Whether this window should open the tour by itself. */
export const tourDue = () => tourWanted(read);

/**
 * The tour's music, played through one sound context that is opened by the click on "Watch", which is what lets it
 * play at all. It is the composed track when that file is there, or else the music made here in tour-music.ts.
 * Pausing the tour pauses the music; turning music off is remembered.
 */
class Music {
  ctx: AudioContext | null = null;
  out: GainNode | null = null;
  timer = 0;
  level = 0.55;

  /** Starts it. Called from the click that starts the tour, so the sound context may open. */
  start() {
    if (this.ctx) return this.resume();
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = (this.ctx = new Ctx());
    ctx.resume().catch(() => {});
    const out = (this.out = ctx.createGain());
    out.gain.value = 0;
    out.connect(ctx.destination);
    out.gain.linearRampToValueAtTime(this.level, ctx.currentTime + 2);
    fetch(MUSIC_FILE)
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject()))
      .then((bytes) => ctx.decodeAudioData(bytes))
      .then((track) => {
        if (this.ctx !== ctx) return;
        const play = ctx.createBufferSource();
        play.buffer = track;
        play.connect(out);
        play.start();
      })
      .catch(() => this.ctx === ctx && this.tune(ctx, out));
  }

  /** The music made here (tour-music.ts), written a bar ahead of where it is playing. */
  tune(ctx: AudioContext, out: GainNode) {
    const mix = makeMix(ctx, out);
    let n = 0;
    let next = ctx.currentTime + 0.1;
    const ahead = () => {
      while (next < ctx.currentTime + 1) mix.bar(n++, next), (next += BAR);
    };
    ahead();
    this.timer = window.setInterval(ahead, 250);
  }

  pause() {
    this.ctx?.suspend().catch(() => {});
  }

  resume() {
    this.ctx?.resume().catch(() => {});
  }

  /** Fades out over a couple of seconds and lets the sound go. */
  stop(fade = 1.5) {
    const ctx = this.ctx;
    if (!ctx) return;
    this.ctx = null;
    const out = this.out;
    if (out && ctx.state === "running") {
      out.gain.cancelScheduledValues(ctx.currentTime);
      out.gain.setValueAtTime(out.gain.value, ctx.currentTime);
      out.gain.linearRampToValueAtTime(0, ctx.currentTime + fade);
    }
    window.setTimeout(() => (clearInterval(this.timer), ctx.close().catch(() => {})), ctx.state === "running" ? fade * 1000 + 100 : 0);
  }
}

const ICON_OF: Record<Exclude<Place, null>, string> = { home: "start", tasks: "tasks", team: "team", apps: "apps", help: "guide", inbox: "inbox", account: "" };

/** One scene's picture: the left bar with its place lit, and a small version of that page. */
function picture(w: TourWords, id: string, place: Place) {
  const s = w.sample;
  const item = (p: Exclude<Place, null>) => h("span", { class: `tourrailitem ${place === p ? "on" : ""}` }, icon(ICON_OF[p]), h("span", {}, w.places[p]));
  const rail = h(
    "div",
    { class: "tourrail" },
    brandLogo({ mark: 24, word: 0 }),
    (["home", "tasks", "team", "apps"] as const).map(item),
    h("span", { class: "tourgap" }),
    (["help", "inbox"] as const).map(item),
    h("span", { class: `touracct ${id === "help" ? "on" : ""}` }, "Y"),
  );
  const head = (text: string) => h("div", { class: "tourhead tourin" }, text);
  const box = (...kids) => h("div", { class: "tourbox tourin" }, ...kids);
  const line = (text: string, chip: string, lit = false) => box(h("span", {}, text), h("span", { class: `tourchip ${lit ? "lit" : ""}` }, chip));
  const card = (title: string, about: string, extra = "") => h("div", { class: `tourbox ${extra}` }, h("b", {}, title), h("span", {}, about));
  const pages: Record<string, () => any[]> = {
    welcome: () => [h("div", { class: "tourlogo tourin" }, brandLogo({ mark: 40, word: 0 }), h("span", {}, "Talqava Office")), box(s.welcomeLine)],
    home: () => [head(w.places.home), h("div", { class: "tourbox tourask tourin" }, h("span", { class: "tourtyped" }, s.ask)), line(s.invoices, s.working, true)],
    tasks: () => [head(w.places.tasks), line(s.invoices, s.working, true), line(s.weekly, s.everyMonday), line(s.supplier, s.done)],
    team: () => [head(w.places.team), h("div", { class: "tourcards tourin" }, card(s.bookkeeper, s.bookkeeperJob), card(s.writer, s.writerJob), card(`+ ${s.addSomeone}`, "", "dashed"))],
    inbox: () => [head(w.places.inbox), box(h("span", {}, h("b", {}, s.approve), h("br"), s.approveWhy), h("span", { class: "touryes tourpulse" }, s.yes))],
    apps: () => [
      head(w.places.apps),
      h("div", { class: "tourcards tourin" }, card(s.files, s.add, "lit"), card(s.contacts, s.add, "lit"), card(s.sheets, s.add)),
      h("div", { class: "tourbox quiet tourin" }, s.keepsData),
    ],
    key: () => [head(s.yourKey), box("•••• •••• •••• ••••"), line(s.account, s.optional)],
    help: () => [head(s.ready), box(s.readyLine)],
  };
  return [rail, h("div", { class: "tourpage" }, ...(pages[id]?.() ?? []))];
}

/** Shows the tour. On a first run it is called by itself; Help and the account menu call it again. */
export function showTour() {
  document.querySelector("dialog.tour")?.remove();
  const lang = tourLanguage(navigator.languages ?? [navigator.language]);
  const w = WORDS[lang];
  const { parts, total } = timeline(w);
  const music = new Music();
  let musicOn = read(MUSIC) !== "off";
  let at = 0; // which scene
  let into = 0; // seconds into it
  let playing = false;
  let started = false;
  let last = 0;
  let frame = 0;

  const dialog = h("dialog", { class: "tour", lang, dir: directionOf(lang), "aria-label": w.title });
  const close = () => {
    write(SEEN, "seen");
    cancelAnimationFrame(frame);
    music.stop(0.6);
    window.removeEventListener("blur", hold);
    document.removeEventListener("visibilitychange", hold);
    if (dialog.open) dialog.close();
    dialog.remove();
  };
  const hold = () => (document.hidden || !document.hasFocus()) && setPlaying(false);

  const musicButton = h("button", { class: "plain tourbtn", type: "button", "aria-pressed": String(musicOn), onclick: () => setMusic(!musicOn) });
  const setMusic = (on: boolean) => {
    musicOn = on;
    write(MUSIC, on ? "on" : "off");
    musicButton.textContent = on ? w.musicOn : w.musicOff;
    musicButton.setAttribute("aria-pressed", String(on));
    if (!started) return;
    if (!on) music.stop(0.6);
    else if (playing) music.start();
  };
  setMusic(musicOn);

  // ---------- the opening card ----------
  const watch = h("button", { class: "primary", type: "button", onclick: () => begin() }, w.watch);
  fill(
    dialog,
    h(
      "div",
      { class: "tourcard" },
      brandLogo({ mark: 48, word: 0 }),
      h("h2", {}, w.title),
      h("p", {}, w.lead),
      h("div", { class: "tourrow" }, watch, h("button", { class: "plain", type: "button", onclick: close }, w.skip), musicButton),
    ),
  );

  // ---------- the tour itself ----------
  const stage = h("div", { class: "tourstage", "aria-hidden": "true" });
  const caption = h("p", { class: "tourcap", "aria-live": "polite" });
  const playButton = h("button", { class: "plain tourbtn", type: "button", onclick: () => setPlaying(!playing) });
  const bars = h("div", { class: "tourbars", "aria-hidden": "true" }, parts.map(() => h("span", {}, h("b"))));
  const time = h("span", { class: "tourtime" });
  const startButton = h("button", { class: "primary", type: "button", onclick: close, hidden: true }, w.start);

  const begin = () => {
    started = true;
    fill(
      dialog,
      h(
        "div",
        { class: "tourplayer" },
        stage,
        caption,
        h(
          "div",
          { class: "tourcontrols" },
          playButton,
          h("button", { class: "plain tourbtn", type: "button", onclick: () => show(at - 1) }, w.back),
          h("button", { class: "plain tourbtn", type: "button", onclick: () => show(at + 1) }, w.next),
          musicButton,
          bars,
          time,
          startButton,
          h("button", { class: "plain tourbtn", type: "button", onclick: close }, w.skipTour),
        ),
      ),
    );
    show(0);
    setPlaying(true);
    last = performance.now();
    frame = requestAnimationFrame(tick);
    playButton.focus();
  };

  const show = (n: number) => {
    at = Math.max(0, Math.min(SCENES.length - 1, n));
    into = 0;
    const { scene } = parts[at];
    fill(stage, ...picture(w, scene.id, scene.place));
    caption.textContent = w.captions[scene.id];
    caption.setAttribute("aria-label", `${w.sceneOf.replace("{n}", String(at + 1)).replace("{total}", String(parts.length))}. ${w.captions[scene.id]}`);
    startButton.hidden = at !== parts.length - 1;
    draw();
  };

  const setPlaying = (on: boolean) => {
    if (!started) return;
    playing = on;
    playButton.textContent = on ? w.pause : w.play;
    dialog.classList.toggle("paused", !on);
    if (on && musicOn) music.start();
    else music.pause();
  };

  const draw = () => {
    bars.querySelectorAll("b").forEach((b, k) => ((b as HTMLElement).style.width = k < at ? "100%" : k > at ? "0" : `${Math.min(100, (into / parts[at].seconds) * 100)}%`));
    time.textContent = `${clock(parts[at].at + into)} / ${clock(total)}`;
  };

  const tick = (now: number) => {
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    if (playing) {
      into += dt;
      if (into >= parts[at].seconds) {
        if (at < parts.length - 1) show(at + 1);
        else {
          into = parts[at].seconds;
          setPlaying(false);
          music.stop(2);
          startButton.focus();
        }
      }
      draw();
    }
    frame = requestAnimationFrame(tick);
  };

  dialog.addEventListener("cancel", (e) => (e.preventDefault(), close()));
  dialog.addEventListener("keydown", (e: KeyboardEvent) => {
    if (!started) return;
    const rtl = dialog.dir === "rtl";
    const onButton = (e.target as HTMLElement).closest("button");
    if (e.key === "ArrowRight") e.preventDefault(), show(at + (rtl ? -1 : 1));
    else if (e.key === "ArrowLeft") e.preventDefault(), show(at + (rtl ? 1 : -1));
    else if (e.key === " " && !onButton) e.preventDefault(), setPlaying(!playing);
  });
  window.addEventListener("blur", hold);
  document.addEventListener("visibilitychange", hold);
  document.body.append(dialog);
  dialog.showModal();
  watch.focus();
}
