// The stage: where SHUSHYK is on screen. Acts are generator functions that yield timed moves
// (st.to / st.path / st.wait / st.until) and call face/head/effects in between; one act runs at a time
// and any act can be cut short (the user wants SHUSHYK back).
//
// Units: world units at the head's depth. The visible area at z = 0 is about ±4.45 wide and ±2.5 high,
// so x = ±7, y = +6 or y = -5.5 is safely off screen.

export const EASE = {
  linear: (t) => t,
  inOut: (t) => t * t * (3 - 2 * t),
  in: (t) => t * t * t,
  out: (t) => 1 - (1 - t) ** 3,
  inQuad: (t) => t * t,
  outBack: (t) => { const c = 1.6, x = t - 1; return 1 + (c + 1) * x * x * x + c * x * x; },
  inBack: (t) => { const c = 1.6; return (c + 1) * t * t * t - c * t * t; },
};

const PROPS = ['x', 'y', 'z', 'scale', 'spin'];

export class Stage {
  constructor() {
    this.x = 0; this.y = 0; this.z = 0; this.scale = 1; this.spin = 0;
    this.bank = 0; this.stretchX = 0; this.stretchY = 0;
    this.timeScale = 1;           // slow motion for the face (bullet time)
    this.look = null;             // explicit gaze {x, y} set by an act
    this.co = null; this.cmd = null; this.onDone = null;
    this.vx = 0; this.vy = 0; this.px = 0; this.py = 0;
  }

  get busy() { return !!this.co; }
  /** Home, full size, facing front (within a little). */
  get home() { return Math.abs(this.x) < 0.3 && Math.abs(this.y) < 0.3 && Math.abs(this.z) < 0.5 && Math.abs(this.scale - 1) < 0.05; }
  /** Fully off screen or invisible. */
  get away() { return this.scale < 0.05 || Math.abs(this.x) > 5.6 || this.y > 4.6 || this.y < -4.6 || this.z < -35; }

  // ---- commands an act yields
  to(props, dur, ease = 'inOut') { return { kind: 'to', props, dur, ease, t: 0, from: null }; }
  path(fn, dur, ease = 'linear') { return { kind: 'path', fn, dur, ease, t: 0 }; }
  wait(sec) { return { kind: 'wait', dur: sec, t: 0 }; }
  until(pred, maxSec = 30) { return { kind: 'until', pred, dur: maxSec, t: 0 }; }
  /** Jump instantly (between yields). */
  set(props) { for (const k of PROPS) if (k in props) this[k] = props[k]; this.px = this.x; this.py = this.y; }

  run(gen, onDone = null) {
    this.cancel();
    this.co = gen; this.onDone = onDone;
    this._next();
  }

  cancel() {
    const had = !!this.co;
    if (had && this.onInterrupt) this.onInterrupt();   // put away whatever the cut-short act had out
    this.co = null; this.cmd = null; this.onDone = null;
    this.timeScale = 1; this.look = null;
    return had;
  }

  _next() {
    if (!this.co) return;
    let r;
    try { r = this.co.next(); } catch (e) { console.error('act failed', e); r = { done: true }; }
    if (r.done) {
      const cb = this.onDone;
      this.co = null; this.cmd = null; this.onDone = null; this.timeScale = 1; this.look = null;
      cb?.();
      return;
    }
    this.cmd = r.value || this.wait(0);
    if (this.cmd.kind === 'to') this.cmd.from = Object.fromEntries(PROPS.filter((k) => k in this.cmd.props).map((k) => [k, this[k]]));
  }

  update(dt) {
    for (let guard = 0; this.cmd && guard < 4; guard++) {
      const c = this.cmd;
      c.t += dt;
      const t = c.dur > 0 ? Math.min(1, c.t / c.dur) : 1;
      if (c.kind === 'to') {
        const e = EASE[c.ease](t);
        for (const k of Object.keys(c.from)) this[k] = c.from[k] + (c.props[k] - c.from[k]) * e;
      } else if (c.kind === 'path') {
        const p = c.fn(EASE[c.ease](t), t);
        if (p) for (const k of PROPS) if (k in p) this[k] = p[k];
      } else if (c.kind === 'until') {
        if (c.pred()) { this._next(); dt = 0; continue; }
      }
      if (t < 1) break;
      this._next();
      dt = 0;
    }
    // banking into turns, stretching along fast moves, looking where he flies
    const idt = 1 / Math.max(dt, 1e-3);
    const vx = (this.x - this.px) * (dt > 0 ? idt : 0), vy = (this.y - this.py) * (dt > 0 ? idt : 0);
    this.px = this.x; this.py = this.y;
    if (dt > 0) {
      this.vx += (vx - this.vx) * Math.min(1, dt * 10);
      this.vy += (vy - this.vy) * Math.min(1, dt * 10);
    }
    const k = Math.min(1, dt * 6);
    this.bank += (Math.max(-0.45, Math.min(0.45, -this.vx * 0.045)) - this.bank) * k;
    this.stretchX += (Math.min(0.22, Math.abs(this.vx) * 0.018) - this.stretchX) * k;
    this.stretchY += (Math.min(0.28, Math.abs(this.vy) * 0.03) - this.stretchY) * k;
  }

  /** Gaze override for the face: an act's explicit look, else ahead along a fast flight. */
  gaze() {
    if (this.look) return this.look;
    const s = Math.hypot(this.vx, this.vy);
    if (s < 1.6) return null;
    return { x: Math.max(-0.9, Math.min(0.9, this.vx * 0.14)), y: Math.max(-0.6, Math.min(0.6, this.vy * 0.12)) };
  }
}
