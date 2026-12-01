/* The terminal's own sounds.

   Each sound can come from two places. If the sound pack (the sounds/ folder) has a recording for
   it, the recording is played: real period hardware, cut from public-domain recordings. If it has
   none, the sound is synthesised here from oscillators and noise, voiced after the same hardware:
   a stepper motor hunting for a track, relays, a heavy keyboard, a tube being switched on, and
   blunt low tones from a small speaker driven a little too hard. So the terminal always has every
   sound, with or without the pack.

   Two families. Mechanical sounds (keys, relays, the drive) are dry and broadband. Electronic
   sounds (the print rattle, tones) pass through one overdriven, band-limited "console speaker". */

import { readPack } from './pack.js';

export const Sound = (() => {
  let ac = null, out = null, spk = null, noise = null, hum = null, enabled = true, hushed = false;
  let session = 'ambient';       // how the device should treat this page's sound: see `start`
  const live = () => !!ac && enabled && ac.state === 'running';
  /* A stepper's handful of tones. Not a tune: the print rattle should sound like a mechanism. */
  const STEP = [98, 110, 110, 123, 147];

  /* ── Recordings ── */
  const pack = {};               // sound name -> { clips: [{ buffer, gain }], gain, jitter, via, last }
  let packName = '', waiting = null, decoding = null, voice = 1, printing = null;
  /* The recording for a sound, if the pack has one: its second version when VOICE 2 is chosen. */
  const rec = (name) => (voice === 2 && pack[name + '2']) || pack[name] || null;

  /* Fetch a pack's list and its files. This can run before any key is pressed; turning the files
     into sound has to wait for the audio clock, which only a key press or a tap can start. */
  async function usePack(url, fetchFn) {
    try {
      const res = await fetchFn(url);
      if (!res.ok) return false;
      const spec = readPack(await res.json());
      const base = url.replace(/[^/]*$/, '');
      await Promise.all(Object.values(spec.roles).flatMap((r) => r.files.map(async (f) => {
        try { const got = await fetchFn(base + f.file); if (got.ok) f.bytes = await got.arrayBuffer(); } catch (e) { /* that clip is simply missing */ }
      })));
      waiting = spec;
      if (ac) decode();
      return true;
    } catch (e) { return false; }
  }
  function decode() {
    if (!waiting || !ac) return decoding;
    const spec = waiting;
    waiting = null;
    decoding = (async () => {
      for (const [name, r] of Object.entries(spec.roles)) {
        const clips = [];
        for (const f of r.files) {
          if (!f.bytes) continue;
          try { clips.push({ buffer: await ac.decodeAudioData(f.bytes), gain: f.gain }); } catch (e) { /* a file that will not decode is left out */ }
        }
        if (clips.length) pack[name] = { clips, gain: r.gain, jitter: r.jitter, via: r.via, last: -1 };
      }
      packName = spec.name;
    })();
    return decoding;
  }
  /* Play a recording once. Returns false if there is none, so the caller can synthesise instead. */
  function clip(name, { at = 0, rate = 1, gain = 1, dur = 0 } = {}) {
    const p = rec(name);
    if (!p) return false;
    if (!live()) return true;
    let i = (Math.random() * p.clips.length) | 0;
    if (p.clips.length > 1 && i === p.last) i = (i + 1) % p.clips.length;     // never the same strike twice running
    p.last = i;
    const c = p.clips[i], t = ac.currentTime + at, s = ac.createBufferSource(), v = ac.createGain();
    s.buffer = c.buffer;
    s.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * p.jitter);
    v.gain.setValueAtTime(p.gain * c.gain * gain, t);
    s.connect(v); v.connect(p.via === 'speaker' ? spk : out);
    if (dur) {
      v.gain.setValueAtTime(p.gain * c.gain * gain, t + Math.max(0.01, dur - 0.1));
      v.gain.linearRampToValueAtTime(0, t + dur);
      s.start(t, 0, dur + 0.02);
    } else s.start(t);
    return true;
  }
  /* A recording that repeats for as long as it is needed. Returns its source, or null. */
  function loop(name, dest) {
    const p = rec(name);
    if (!p || !ac) return null;
    const c = p.clips[0], s = ac.createBufferSource(), v = ac.createGain();
    s.buffer = c.buffer; s.loop = true;
    v.gain.value = p.gain * c.gain;
    s.connect(v); v.connect(dest);
    s.start(0, Math.random() * Math.max(0, c.buffer.duration - 0.2));
    return s;
  }
  /* The print recording runs as a loop behind a gate. Each character opens the gate for a moment,
     so the sound lasts exactly as long as text is arriving, and stops between lines. */
  function gatePrint(at) {
    if (!live()) return;
    const t = ac.currentTime + at, which = rec('print');
    if (printing && printing.which !== which) {        // the voice was changed: start again with the other loop
      clearTimeout(printing.timer);
      try { printing.source.stop(); } catch (e) { /* already stopped */ }
      printing.gate.disconnect();
      printing = null;
    }
    if (!printing) {
      const gate = ac.createGain();
      gate.gain.value = 0;
      gate.connect(which.via === 'speaker' ? spk : out);
      printing = { gate, which, source: loop('print', gate), timer: 0 };
    }
    printing.gate.gain.cancelScheduledValues(t);
    printing.gate.gain.setTargetAtTime(1, t, 0.006);
    printing.gate.gain.setTargetAtTime(0, t + 0.075, 0.025);
    clearTimeout(printing.timer);
    printing.timer = setTimeout(() => {
      if (!printing) return;
      try { printing.source.stop(); } catch (e) { /* already stopped */ }
      printing.gate.disconnect();
      printing = null;
    }, (at + 0.7) * 1000);
  }

  /* Browsers only let sound start from a key press or a tap. Call this from one; it is cheap to repeat. */
  function start() {
    if (!ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return Promise.resolve(false);
      try { ac = new AC(); } catch (e) { ac = null; return Promise.resolve(false); }
      /* Usually: mix with whatever else is playing on the device instead of pausing it. When this
         screen is itself the speaker, the page's sound is the music, and it is told so. */
      try { if (navigator.audioSession) navigator.audioSession.type = session; } catch (e) { /* optional */ }
      out = ac.createGain();
      out.gain.value = enabled ? 0.9 : 0;
      const lim = ac.createDynamicsCompressor();
      lim.threshold.value = -12; lim.ratio.value = 6; lim.attack.value = 0.002; lim.release.value = 0.15;
      out.connect(lim); lim.connect(ac.destination);
      /* The console speaker: soft clipping for grit, then a narrow, boxy band. */
      spk = ac.createGain();
      const drive = ac.createWaveShaper();
      const curve = new Float32Array(1024);
      for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(5 * (i / 511.5 - 1));
      drive.curve = curve;
      const trim = ac.createGain();
      trim.gain.value = 0.2;                 // the curve adds a lot of level; take it back off
      const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 260;
      const pk = ac.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 1400; pk.Q.value = 1.2; pk.gain.value = 7;
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3800;
      spk.connect(drive); drive.connect(trim); trim.connect(hp); hp.connect(pk); pk.connect(lp); lp.connect(out);
      noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      decode();
    }
    /* Give the recordings a moment to be ready, so the very first sound can be one of them. */
    const ready = () => (decoding ? Promise.race([decoding, new Promise((r) => setTimeout(r, 400))]) : Promise.resolve());
    if (ac.state === 'running') return ready().then(() => true);
    let p = null;
    try { p = ac.resume(); } catch (e) { p = null; }
    return Promise.resolve(p).then(() => ready()).then(() => ac.state === 'running', () => false);
  }

  /* ── Building blocks for the synthesised versions ── */

  function tone({ type = 'square', f = 1000, to = 0, at = 0, dur = 0.05, gain = 0.1, dest = spk }) {
    if (!live()) return;
    const t = ac.currentTime + at, o = ac.createOscillator(), v = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    v.gain.setValueAtTime(0, t);
    v.gain.linearRampToValueAtTime(gain, t + 0.003);
    v.gain.setValueAtTime(gain, t + Math.max(0.004, dur - 0.012));
    v.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(v); v.connect(dest);
    o.start(t); o.stop(t + dur + 0.02);
  }
  /* A short burst of filtered noise that dies away: clicks, thumps, ticks. */
  function burst({ at = 0, dur = 0.03, gain = 0.2, kind = 'bandpass', f = 3000, q = 1, dest = out }) {
    if (!live()) return;
    const t = ac.currentTime + at, s = ac.createBufferSource(), fl = ac.createBiquadFilter(), v = ac.createGain();
    s.buffer = noise;
    fl.type = kind; fl.frequency.value = f; fl.Q.value = q;
    v.gain.setValueAtTime(gain, t);
    v.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    s.connect(fl); fl.connect(v); v.connect(dest);
    s.start(t, Math.random() * 0.8, dur + 0.03);
  }
  /* A held band of noise that swells and fades: a motor turning, static on the glass. */
  function whir({ at = 0, dur = 1, gain = 0.03, f = 420, q = 2.5, dest = out }) {
    if (!live()) return;
    const t = ac.currentTime + at, s = ac.createBufferSource(), fl = ac.createBiquadFilter(), v = ac.createGain();
    s.buffer = noise; s.loop = true;
    fl.type = 'bandpass'; fl.frequency.value = f; fl.Q.value = q;
    v.gain.setValueAtTime(0, t);
    v.gain.linearRampToValueAtTime(gain, t + Math.min(0.08, dur / 3));
    v.gain.setValueAtTime(gain, t + Math.max(dur / 2, dur - 0.14));
    v.gain.linearRampToValueAtTime(0, t + dur);
    s.connect(fl); fl.connect(v); v.connect(dest);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  }
  /* A tone from two oscillators a hair apart, so it beats like a worn analogue circuit. */
  function pip(f, at, dur, gain) {
    tone({ f: f * 0.996, at, dur, gain });
    tone({ f: f * 1.005, at, dur, gain: gain * 0.8 });
  }
  /* A relay closing: a sharp contact and a small thump behind it. */
  function relay(at = 0, gain = 0.3) {
    burst({ at, dur: 0.022, gain, f: 1600, q: 1.6 });
    tone({ type: 'sine', f: 92, to: 46, at, dur: 0.1, gain: gain * 0.9, dest: out });
  }

  /* ── Mechanical ── */

  /* A key. Recorded: one strike from a buckling-spring keyboard, played a little lower for the
     wide keys. Synthesised: contact, the cap bottoming out, and a spring ringing briefly. */
  function key(big) {
    if (big && clip('keyBig')) return;
    if (clip('key', { rate: big ? 0.84 : 1, gain: big ? 1.15 : 1 })) return;
    const j = 0.88 + Math.random() * 0.24;
    burst({ dur: 0.012, gain: 0.32, f: 2900 * j, q: 1.2 });
    burst({ dur: big ? 0.11 : 0.075, gain: 0.3, kind: 'lowpass', f: (big ? 380 : 560) * j, q: 0.7 });
    tone({ type: 'sine', f: (big ? 118 : 165) * j, to: (big ? 62 : 88) * j, dur: big ? 0.11 : 0.075, gain: 0.26, dest: out });
    burst({ at: 0.004, dur: 0.05, gain: 0.05, f: 1750 * j, q: 9 });
  }
  function keyUp() {
    if (rec('key')) return;                  // a recorded strike carries its own release
    burst({ dur: 0.016, gain: 0.09, f: 3300, q: 1.4 });
    burst({ dur: 0.03, gain: 0.06, kind: 'lowpass', f: 700, q: 0.7 });
  }
  /* The end of a line. */
  function feed() {
    if (clip('feed')) return;
    burst({ dur: 0.03, gain: 0.13, kind: 'lowpass', f: 900, q: 0.7 });
    tone({ type: 'sine', f: 140, to: 80, dur: 0.04, gain: 0.1, dest: out });
  }
  /* A disk drive hunting. Recorded: a stretch of a real one. Synthesised: runs of stepper pulses
     with pauses between, over a turning motor, and the head settling at the end. */
  function seek(sec) {
    if (clip('seek', { dur: sec + 0.25 })) return;
    if (!live()) return;
    whir({ dur: sec, gain: 0.022, f: 430, q: 2.2 });
    let t = 0.05;
    while (t < sec - 0.14) {
      const steps = 3 + ((Math.random() * 7) | 0), f = 280 + Math.random() * 240, gap = 0.011 + Math.random() * 0.006;
      for (let i = 0; i < steps && t < sec - 0.12; i++) {
        tone({ f, at: t, dur: 0.006, gain: 0.1 });
        burst({ at: t, dur: 0.008, gain: 0.09, kind: 'lowpass', f: 1500, q: 1 });
        t += gap;
      }
      t += 0.05 + Math.random() * 0.11;
    }
    burst({ at: Math.max(0, sec - 0.07), dur: 0.05, gain: 0.14, kind: 'lowpass', f: 700, q: 0.8 });
  }

  /* ── Electronic ── */

  /* One character arriving. Recorded: lets the print loop through for a moment. Synthesised: a
     tick, which at printing speed runs together into a low, gritty rattle. */
  function chatter(at = 0, gain = 0.13) {
    if (rec('print')) { gatePrint(at); return; }
    tone({ f: STEP[(Math.random() * STEP.length) | 0], at, dur: 0.011, gain });
    burst({ at, dur: 0.005, gain: 0.06, f: 2600, q: 1.5, dest: spk });
  }
  function okTone() { if (clip('ok')) return; pip(330, 0, 0.05, 0.075); pip(494, 0.07, 0.09, 0.075); }
  function deny() { if (clip('deny')) return; pip(147, 0, 0.09, 0.085); }
  /* A mistake. Synthesised: two flat buzzes. */
  function error() {
    if (clip('error')) return;
    for (const at of [0, 0.17]) {
      tone({ type: 'sawtooth', f: 123, at, dur: 0.12, gain: 0.15 });
      tone({ f: 61.5, at, dur: 0.12, gain: 0.1 });
    }
  }
  /* Something has gone wrong inside the machine itself. Rare. */
  function fault() { if (clip('fault')) return; error(); }

  /* ── Power ── */

  /* Switching on. Recorded: a CRT monitor's switch, degauss and relay. Synthesised: the mains
     relay, the tube's coil shuddering as it settles, static gathering on the glass, the line
     whistle climbing out of hearing, two more relays, and a low pip when ready. */
  function power() {
    if (clip('powerOn')) return;
    if (!live()) return;
    relay(0, 0.22);
    const t = ac.currentTime + 0.03, v = ac.createGain(), shiver = ac.createGain(), lfo = ac.createOscillator(), depth = ac.createGain();
    v.gain.setValueAtTime(0.0001, t);
    v.gain.linearRampToValueAtTime(0.1, t + 0.04);
    v.gain.exponentialRampToValueAtTime(0.0008, t + 0.95);
    shiver.gain.value = 0.6;
    lfo.frequency.value = 9; depth.gain.value = 0.4;
    lfo.connect(depth); depth.connect(shiver.gain);
    [[50, 'sine', 0.5], [100, 'sine', 0.5], [150, 'triangle', 0.3]].forEach(([f, type, g]) => {
      const o = ac.createOscillator(), og = ac.createGain();
      o.type = type; o.frequency.value = f; og.gain.value = g;
      o.connect(og); og.connect(shiver); o.start(t); o.stop(t + 1);
    });
    shiver.connect(v); v.connect(out);
    lfo.start(t); lfo.stop(t + 1);
    whir({ at: 0.05, dur: 0.7, gain: 0.04, f: 4200, q: 0.8 });
    tone({ type: 'sine', f: 900, to: 7800, at: 0.06, dur: 0.6, gain: 0.012, dest: out });
    relay(0.42, 0.16);
    relay(0.61, 0.16);
    pip(247, 1.0, 0.07, 0.09);
  }
  /* Switching off. Synthesised: a tone sagging away, and the relay letting go. */
  function powerDown() {
    if (clip('powerOff')) return;
    tone({ f: 440, to: 98, dur: 0.22, gain: 0.1 });
    relay(0.2, 0.2);
  }

  /* What the terminal sounds like when nothing is happening. It steps aside when music plays.
     Recorded: an electrical buzz, and a ship's interior behind it. Synthesised: mains hum at 50 Hz
     with its harmonics and an edge of buzz, wavering slowly, over a little room tone. */
  function humOn() {
    if (!ac || hum) return;
    hum = ac.createGain();
    hum.gain.value = 0;
    hum.connect(out);
    const recorded = [loop('hum', hum), loop('ambience', hum)].filter(Boolean);
    if (!recorded.length) {
      const waver = ac.createGain(), lfo = ac.createOscillator(), depth = ac.createGain();
      waver.gain.value = 0.88;
      lfo.frequency.value = 0.27; depth.gain.value = 0.12;
      lfo.connect(depth); depth.connect(waver.gain); lfo.start();
      waver.connect(hum);
      [[50, 'sine', 0.016], [100, 'sine', 0.013], [150, 'triangle', 0.006], [200, 'sine', 0.003]].forEach(([f, type, g]) => {
        const o = ac.createOscillator(), v = ac.createGain();
        o.type = type; o.frequency.value = f; v.gain.value = g;
        o.connect(v); v.connect(waver); o.start();
      });
      const buzz = ac.createOscillator(), buzzLp = ac.createBiquadFilter(), buzzV = ac.createGain();
      buzz.type = 'sawtooth'; buzz.frequency.value = 100;
      buzzLp.type = 'lowpass'; buzzLp.frequency.value = 600;
      buzzV.gain.value = 0.004;
      buzz.connect(buzzLp); buzzLp.connect(buzzV); buzzV.connect(waver); buzz.start();
      const s = ac.createBufferSource(), fl = ac.createBiquadFilter(), v = ac.createGain();
      s.buffer = noise; s.loop = true;
      fl.type = 'lowpass'; fl.frequency.value = 700;
      v.gain.value = 0.005;
      s.connect(fl); fl.connect(v); v.connect(waver); s.start();
    }
    quiet(hushed);
  }
  function quiet(on) {
    hushed = !!on;
    if (hum) hum.gain.setTargetAtTime(hushed ? 0 : 1, ac.currentTime, 0.4);
  }
  function set(on) {
    enabled = !!on;
    if (out) out.gain.setTargetAtTime(enabled ? 0.9 : 0, ac.currentTime, 0.02);
  }

  return {
    start, usePack, key, keyUp, feed, chatter, okTone, deny, error, fault, seek, power, powerDown, humOn, quiet, set,
    get on() { return enabled; },
    get running() { return !!ac && ac.state === 'running'; },
    /* Which of the two versions of a sound to use, where the pack has two. */
    get voice() { return voice; },
    set voice(n) { voice = n === 2 ? 2 : 1; },
    /* 'ambient': beside whatever else the device is playing, and silenced by its mute switch.
       'playback': the page is the music player. Set before the first key press; it is read once. */
    get session() { return session; },
    set session(kind) { session = kind === 'playback' ? 'playback' : 'ambient'; },
    /* What the pack supplied, for the tests and for anyone curious. */
    get pack() { return { name: packName, sounds: Object.keys(pack).sort(), waiting: !!waiting }; },
    /* Resolves when any recordings that were fetched have been made ready. */
    settle() { return decoding || Promise.resolve(); },
  };
})();
