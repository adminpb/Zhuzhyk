// Text-driven lip-sync until Stage 4 brings real phoneme timing from the PC TTS.
// Letters (Ukrainian + Latin) map to mouth shapes; timing comes from TTS word-boundary
// events when the engine sends them (Android onRangeStart, browser onboundary), else from
// an estimate of speech rate. Shapes cross-fade, so the mouth never snaps.

import { VISEMES } from '../expressions/presets.js';

const MAP = {};
const put = (chars, v) => { for (const c of chars) MAP[c] = v; };
put('аaáàâä', 'A');
put('оoóôö', 'O');
put('уюuúùûüw', 'U');
put('еєeéèêëæ', 'E');
put('іїиiíìîyjй', 'I');
put('мбпmbp', 'M');
put('фвfv', 'F');

const SPEAKER_DELAY_MS = 90;   // TV audio output latency (AudioTrack buffer + mixer)
const VOWELS = new Set(['A', 'O', 'U', 'E', 'I']);
const WEIGHT = { A: 1.5, O: 1.5, U: 1.3, E: 1.4, I: 1.2, M: 0.8, F: 0.8, C: 0.6, pause: 1.6, space: 0.5 };

function segments(text) {
  const out = [];
  for (const ch of text.toLowerCase()) {
    if (MAP[ch]) out.push(MAP[ch]);
    else if (/[\p{L}]/u.test(ch)) out.push('C');
    else if (/[.,!?;:…—-]/.test(ch)) out.push('pause');
    else if (/\s/.test(ch)) out.push('space');
  }
  return out;
}

export class LipSync {
  constructor() {
    this.track = null;    // [{ t0, t1, v }]
    this.msPerWeight = 62;
    this.lastBoundary = null;
  }

  /** Start speaking `text`; `rate` 1 = normal. */
  start(text, rate = 1) {
    this.text = text;
    this.rate = rate;
    this.started = performance.now();
    this.lastBoundary = null;
    // the speaker plays a little after the app starts the audio: anchor the letter timings there
    this.base = this.started + SPEAKER_DELAY_MS;
    this.track = this.timing ? this.buildTimed() : this.build(text, this.started);
  }

  /** Word boundary from the TTS engine: re-anchor the track to the real voice. */
  word(start, end) {
    if (!this.text) return;
    const now = performance.now();
    if (this.lastBoundary) {
      // learn the real speaking rate from the distance between boundaries
      const span = segments(this.text.slice(this.lastBoundary.start, start)).reduce((s, v) => s + WEIGHT[v === 'space' ? 'space' : v] || 0, 0);
      const dtMs = now - this.lastBoundary.at;
      if (span > 0 && dtMs > 30 && dtMs < 3000) this.msPerWeight = this.msPerWeight * 0.6 + (dtMs / span) * 0.4;
    }
    this.lastBoundary = { start, at: now };
    this.track = this.build(this.text.slice(start), now);
  }

  stop() {
    this.track = null;
    this.text = null;
    this.timing = null;
    this.base = null;
  }

  /** How much of the phrase has been heard by now, 0..1. */
  progress(now = performance.now()) {
    if (!this.track || !this.track.length) return 0;
    if (this.timing) return this.timing.filter(([, s]) => this.base + s < now).length / this.timing.length;
    const t0 = this.track[0].t0;
    return Math.min(1, Math.max(0, (now - t0) / Math.max(1, this.track[this.track.length - 1].t1 - t0)));
  }

  /** Exact letter timings from ZHUZHYK's own voice (ms from the start of the audio); may arrive before start(). */
  timed(chars, starts, ends) {
    if (!this.timing) this.timing = [];
    const n = Math.min(chars.length, starts.length, ends.length);
    for (let i = 0; i < n; i++) this.timing.push([chars[i], starts[i], ends[i]]);
    if (this.base != null) this.track = this.buildTimed();
  }

  buildTimed() {
    const track = [];
    let tag = false;   // inside [laughs]-style audio tags: performed, not pronounced: the mouth rests
    for (const [ch, s, e] of this.timing) {
      if (ch === '[') tag = true;
      const c = ch.toLowerCase();
      const v = tag ? 'rest' : MAP[c] || (/[\p{L}]/u.test(c) ? 'C' : 'rest');
      if (ch === ']') tag = false;
      track.push({ t0: this.base + s, t1: this.base + Math.max(e, s + 20), v });
    }
    return track;
  }

  build(text, t0) {
    const segs = segments(text.replace(/\[[^\]]{0,40}\]/g, ' '));
    const k = this.msPerWeight / this.rate;
    const track = [];
    let t = t0;
    for (const s of segs) {
      const d = (WEIGHT[s] || 0.6) * k;
      const v = s === 'pause' || s === 'space' ? 'rest' : s;
      track.push({ t0: t, t1: t + d, v });
      t += d;
    }
    return track;
  }

  /** Current mouth shape {open, wide, round} (or null when silent), cross-faded. */
  sample(now = performance.now()) {
    if (!this.track || !this.track.length) return null;
    const tr = this.track;
    if (now >= tr[tr.length - 1].t1) return { ...VISEMES.rest };
    let i = 0;
    while (i < tr.length - 1 && now > tr[i].t1) i++;
    const cur = tr[i];
    const next = tr[i + 1] || { v: 'rest' };
    const a = VISEMES[cur.v];
    const b = VISEMES[next.v];
    // blend into the next shape over the last 40% of the segment (co-articulation)
    const u = Math.min(1, Math.max(0, (now - cur.t0) / Math.max(1, cur.t1 - cur.t0)));
    const m = u < 0.6 ? 0 : (u - 0.6) / 0.4;
    const s = m * m * (3 - 2 * m);
    // vowels peak mid-segment: open grows then settles
    const peak = VOWELS.has(cur.v) ? 0.85 + 0.15 * Math.sin(u * Math.PI) : 1;
    return {
      open: (a.open + (b.open - a.open) * s) * peak,
      wide: a.wide + (b.wide - a.wide) * s,
      round: a.round + (b.round - a.round) * s,
      wordStart: i === 0 || tr[i - 1].v === 'rest',
    };
  }
}
