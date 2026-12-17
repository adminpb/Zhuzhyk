// A gentle alarm chime synthesized with WebAudio (no audio files): a few soft bell tones, about two seconds.
// Each tone is a sine with two quieter inharmonic partials (that is what makes a bell a bell) and a slow decay.

let ctx = null;
let idle = 0;
let current = null;   // the output of the chime playing now (disconnected to cut it short)

function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch { return null; }
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function bell(ac, out, t, freq, dur, vol) {
  for (const [mult, amp, decay] of [[1, 1, 1], [2.76, 0.28, 0.55], [5.4, 0.08, 0.3]]) {
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = 'sine';
    o.frequency.value = freq * mult;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol * amp, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur * decay);
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + dur * decay + 0.05);
  }
}

// a rising, friendly arpeggio; a softer variant for the follow-up rings
const TUNES = [
  [[0, 784, 1.3], [0.32, 988, 1.3], [0.64, 1175, 1.3], [1.0, 1568, 1.9]],
  [[0, 1175, 1.2], [0.28, 988, 1.2], [0.56, 1175, 1.2], [0.84, 1568, 1.7]],
];

/** Plays the chime; returns its length in ms (0 when there is no WebAudio). variant 0: first ring, 1: repeats. */
export function playChime(variant = 0, volume = 0.22) {
  const ac = audio();
  if (!ac) return 0;
  clearTimeout(idle);
  const out = ac.createGain();
  out.gain.value = volume;
  out.connect(ac.destination);
  if (current) { try { current.disconnect(); } catch { /* gone */ } }
  current = out;
  const t0 = ac.currentTime + 0.05;
  const tune = TUNES[variant % TUNES.length];
  let end = 0;
  for (const [dt, f, dur] of tune) { bell(ac, out, t0 + dt, f, dur, 0.5); end = Math.max(end, dt + dur); }
  // let the TV's audio output rest again afterwards (an open WebAudio context keeps it busy)
  idle = setTimeout(() => { if (ctx && ctx.state === 'running') ctx.suspend().catch(() => {}); }, (end + 0.6) * 1000);
  return Math.round(end * 1000);
}

/** Cuts a chime short (the person is up). */
export function stopChime() {
  clearTimeout(idle);
  if (current) { try { current.disconnect(); } catch { /* gone */ } current = null; }
  if (ctx && ctx.state === 'running') ctx.suspend().catch(() => {});
}
