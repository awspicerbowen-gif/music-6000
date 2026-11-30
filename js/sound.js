/* The terminal's own sounds, all synthesised.
   Two families. Mechanical sounds (keys, relays) are dry and broadband. Electronic sounds
   (print chatter, tones) all pass through one band-limited "console speaker" so they share a voice. */

export const Sound = (() => {
  let ac = null, out = null, spk = null, noise = null, hum = null, enabled = true, hushed = false;
  const live = () => !!ac && enabled && ac.state === 'running';
  const PITCH = [1175, 1397, 1568, 1760, 2093, 2349, 2794, 3136];

  /* Browsers only let sound start from a key press or a tap. Call this from one; it is cheap to repeat. */
  function start() {
    if (!ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return Promise.resolve(false);
      try { ac = new AC(); } catch (e) { ac = null; return Promise.resolve(false); }
      /* Mix with whatever else is playing on the device instead of pausing it. */
      try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch (e) { /* optional */ }
      out = ac.createGain();
      out.gain.value = enabled ? 0.9 : 0;
      const lim = ac.createDynamicsCompressor();
      lim.threshold.value = -12; lim.ratio.value = 6; lim.attack.value = 0.002; lim.release.value = 0.15;
      out.connect(lim); lim.connect(ac.destination);
      spk = ac.createGain();
      const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 340;
      const pk = ac.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 2100; pk.Q.value = 1.1; pk.gain.value = 6;
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 4800;
      spk.connect(hp); hp.connect(pk); pk.connect(lp); lp.connect(out);
      noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ac.state === 'running') return Promise.resolve(true);
    let p = null;
    try { p = ac.resume(); } catch (e) { p = null; }
    return Promise.resolve(p).then(() => ac.state === 'running', () => false);
  }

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

  /* Mechanical */
  function key(big) {
    const j = 0.9 + Math.random() * 0.2;
    burst({ dur: 0.018, gain: 0.36, f: 3600 * j, q: 1.4 });
    burst({ dur: big ? 0.07 : 0.045, gain: 0.26, kind: 'lowpass', f: (big ? 480 : 760) * j, q: 0.6 });
    tone({ type: 'sine', f: (big ? 150 : 210) * j, to: (big ? 80 : 120) * j, dur: big ? 0.08 : 0.05, gain: 0.24, dest: out });
  }
  function keyUp() { burst({ dur: 0.012, gain: 0.12, f: 4400, q: 1.6 }); }
  function feed() { burst({ dur: 0.014, gain: 0.1, kind: 'lowpass', f: 1300, q: 0.6 }); }

  /* Electronic */
  function chatter(at = 0, gain = 0.055) {
    const f = PITCH[(Math.random() * PITCH.length) | 0];
    tone({ f, at, dur: 0.014 + Math.random() * 0.012, gain });
    burst({ at, dur: 0.006, gain: 0.05, f: 5200, q: 0.8, dest: spk });
  }
  function okTone() { tone({ f: 1318, dur: 0.07, gain: 0.11 }); tone({ f: 1760, at: 0.085, dur: 0.1, gain: 0.11 }); }
  function deny() { tone({ f: 330, dur: 0.06, gain: 0.1 }); }
  function error() {
    tone({ type: 'sawtooth', f: 392, to: 294, dur: 0.3, gain: 0.1 });
    tone({ type: 'square', f: 196, to: 147, dur: 0.3, gain: 0.065 });
  }
  function seek(sec) {
    let t = 0;
    while (t < sec) {
      chatter(t, 0.05);
      if (Math.random() < 0.22) burst({ at: t, dur: 0.018, gain: 0.2, f: 1700, q: 2 });
      t += 0.035 + Math.random() * 0.06;
    }
  }
  function power() {
    tone({ type: 'sine', f: 150, to: 52, dur: 0.55, gain: 0.3, dest: out });
    burst({ dur: 0.16, gain: 0.26, kind: 'lowpass', f: 1100, q: 0.5 });
    tone({ type: 'sine', f: 380, to: 2600, at: 0.08, dur: 0.9, gain: 0.035 });
    [0.34, 0.47, 0.71].forEach((at) => burst({ at, dur: 0.02, gain: 0.26, f: 1900, q: 2 }));
    tone({ f: 1760, at: 0.98, dur: 0.07, gain: 0.1 });
  }

  /* Mains hum at 50 Hz and its harmonics, plus a little room tone. It steps aside when music plays. */
  function humOn() {
    if (!ac || hum) return;
    hum = ac.createGain();
    hum.gain.value = 0;
    hum.connect(out);
    [[50, 'sine', 0.016], [100, 'sine', 0.013], [150, 'triangle', 0.006], [200, 'sine', 0.003]].forEach(([f, type, g]) => {
      const o = ac.createOscillator(), v = ac.createGain();
      o.type = type; o.frequency.value = f; v.gain.value = g;
      o.connect(v); v.connect(hum); o.start();
    });
    const s = ac.createBufferSource(), fl = ac.createBiquadFilter(), v = ac.createGain();
    s.buffer = noise; s.loop = true;
    fl.type = 'lowpass'; fl.frequency.value = 700;
    v.gain.value = 0.005;
    s.connect(fl); fl.connect(v); v.connect(hum); s.start();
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
    start, key, keyUp, feed, chatter, okTone, deny, error, seek, power, humOn, quiet, set,
    get on() { return enabled; },
    get running() { return !!ac && ac.state === 'running'; },
  };
})();
