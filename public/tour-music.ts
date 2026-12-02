// The tour's own music, made in the browser with Web Audio, so it needs no sound file and no licence.
//
// A calm, modern piece at 100 beats a minute in D major: warm pads, a soft electric-piano pattern, a round bass, and
// light drums (shaker, soft kick and a gentle clap) through one room reverb and a compressor. It is laid out bar by
// bar: makeMix() builds the instruments once, and bar(n, at) writes bar n starting at that time. The tour plays it
// live a bar ahead; the same code can be rendered to a file. When the commissioned track ships, it replaces this.

/** One bar, in seconds: four beats at 100 beats a minute. */
export const BAR = 2.4;
const BEAT = BAR / 4;
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** Four bars that repeat: Dmaj9, Bm9, Gmaj9, A add 9. Each has a pad voicing, a bass note and the notes the piano picks from. */
const CHORDS = [
  { pad: [50, 57, 61, 64, 66], bass: 38, keys: [66, 69, 73, 76] },
  { pad: [47, 54, 57, 61, 62], bass: 35, keys: [66, 69, 73, 74] },
  { pad: [43, 50, 54, 57, 59], bass: 31, keys: [66, 69, 71, 74] },
  { pad: [45, 52, 57, 59, 61], bass: 33, keys: [64, 69, 71, 73] },
];
/** The piano's pattern over a bar's eight eighth notes: which of the chord's notes, or a rest. */
const KEYS = [0, null, 1, 2, null, 1, 3, null];

export function makeMix(ctx: BaseAudioContext, out: AudioNode) {
  // The end of the chain: everything is glued by a gentle compressor.
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -18;
  glue.ratio.value = 3;
  glue.attack.value = 0.01;
  glue.release.value = 0.25;
  glue.connect(out);
  const dry = ctx.createGain();
  dry.gain.value = 1;
  dry.connect(glue);

  // One room: a reverb from a stereo burst of noise that dies away over about three seconds.
  const room = ctx.createConvolver();
  const length = Math.floor(ctx.sampleRate * 2.8);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) data[i] = random() * (1 - i / length) ** 3;
  }
  room.buffer = impulse;
  const wet = ctx.createGain();
  wet.gain.value = 0.32;
  room.connect(wet);
  wet.connect(glue);

  // Noise for the shaker and clap.
  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = random();

  /** A sound's last stop: placed left or right, then to the dry mix and some of it to the room. */
  const place = (pan: number, send: number) => {
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    p.connect(dry);
    if (send) {
      const s = ctx.createGain();
      s.gain.value = send;
      p.connect(s);
      s.connect(room);
    }
    return p;
  };
  const envelope = (g: GainNode, at: number, peak: number, rise: number, hold: number, fall: number) => {
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(peak, at + rise);
    if (hold) g.gain.setValueAtTime(peak, at + rise + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, at + rise + hold + fall);
    return at + rise + hold + fall;
  };

  /** A warm pad note: two slightly detuned saw waves, softened. */
  const pad = (midi: number, at: number, pan: number) => {
    const g = ctx.createGain();
    const soft = ctx.createBiquadFilter();
    soft.type = "lowpass";
    soft.frequency.value = 950;
    soft.Q.value = 0.6;
    soft.connect(g);
    g.connect(place(pan, 0.6));
    const end = envelope(g, at, 0.016, 0.9, BAR - 0.6, 1.4);
    for (const cents of [-7, 7]) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = hz(midi);
      o.detune.value = cents;
      o.connect(soft);
      o.start(at);
      o.stop(end + 0.05);
    }
  };

  /** A soft electric-piano note: a sine shaped by another sine, so it rings like a tine and then mellows. */
  const keys = (midi: number, at: number, pan: number, level: number) => {
    const f = hz(midi);
    const g = ctx.createGain();
    g.connect(place(pan, 0.35));
    const end = envelope(g, at, level, 0.006, 0, 1.8);
    const carrier = ctx.createOscillator();
    carrier.frequency.value = f;
    const mod = ctx.createOscillator();
    mod.frequency.value = f;
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(f * 1.4, at);
    depth.gain.exponentialRampToValueAtTime(f * 0.05, at + 0.35);
    mod.connect(depth);
    depth.connect(carrier.frequency);
    carrier.connect(g);
    for (const o of [carrier, mod]) o.start(at), o.stop(end + 0.05);
  };

  /** A round bass note. */
  const bass = (midi: number, at: number, long: number) => {
    const g = ctx.createGain();
    const soft = ctx.createBiquadFilter();
    soft.type = "lowpass";
    soft.frequency.value = 320;
    soft.connect(g);
    g.connect(place(0, 0));
    const end = envelope(g, at, 0.16, 0.02, long, 0.25);
    for (const type of ["sine", "triangle"] as OscillatorType[]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = hz(midi);
      o.connect(soft);
      o.start(at);
      o.stop(end + 0.05);
    }
  };

  /** A soft kick: a low sine that drops in pitch. */
  const kick = (at: number) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(110, at);
    o.frequency.exponentialRampToValueAtTime(42, at + 0.12);
    o.connect(g);
    g.connect(place(0, 0));
    const end = envelope(g, at, 0.32, 0.004, 0, 0.36);
    o.start(at);
    o.stop(end + 0.05);
  };

  /** A burst of filtered noise: the shaker and the clap. */
  const hit = (at: number, type: BiquadFilterType, freq: number, level: number, fall: number, pan: number, send: number) => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    src.connect(f);
    f.connect(g);
    g.connect(place(pan, send));
    const end = envelope(g, at, level, 0.002, 0, fall);
    src.start(at, (Math.abs(random()) * 0.8) % 0.8);
    src.stop(end + 0.05);
  };

  /**
   * Writes bar n, starting at `at`. The first two bars are pads and piano alone; bass and shaker come in at bar 2,
   * kick and clap at bar 4, so it opens quietly and settles into a gentle groove.
   */
  const bar = (n: number, at: number) => {
    const chord = CHORDS[n % CHORDS.length];
    chord.pad.forEach((m, i) => pad(m, at, i % 2 ? 0.35 : -0.35));
    KEYS.forEach((k, i) => {
      if (k === null) return;
      keys(chord.keys[k], at + i * (BEAT / 2), [-0.3, 0.1, 0.35, -0.1][k], i === 0 ? 0.075 : 0.055);
    });
    if (n >= 2) {
      bass(chord.bass, at, BEAT * 1.6);
      bass(chord.bass, at + BEAT * 2.5, BEAT * 0.7);
      for (let s = 0; s < 16; s++) hit(at + s * (BEAT / 4), "highpass", 7000, s % 2 ? 0.022 : 0.01, 0.05, 0.25, 0.1);
    }
    if (n >= 4) {
      kick(at);
      kick(at + BEAT * 2);
      hit(at + BEAT, "bandpass", 1800, 0.05, 0.14, -0.1, 0.45);
      hit(at + BEAT * 3, "bandpass", 1800, 0.05, 0.14, -0.1, 0.45);
    }
  };
  return { bar };
}
