// The air Жужик moves, and how a thing hanging on a nail answers it (the calendar on its rope, the clock).
//
// He drags a wake of air behind him: it builds up quickly where he flies past and dies away slowly after he
// is gone, so the card goes with him and keeps swinging after he has left. The force is drag on the moving
// air relative to the card (linear + quadratic, like real air), the swing is a real pendulum (sin a), and if he
// bumps into the thing itself it gets a knock. Hovering close, the buzz of his wings makes it tremble.
// No allocation per frame: this runs on the TV every frame.

/**
 * opts: { hz: own swing frequency, zeta: damping ratio, drag, maxA (radians), sigma: reach of his air (world
 *         units), halfW, halfH: the thing's size for a bump, twist: how much vertical air turns it on the rope }
 * → { a, tw, step(dt, bee, cx, cy), kick(v) }; bee = { x, y, vx, vy } in world units.
 */
export function createAirSway(opts) {
  const o = Object.assign({ hz: 0.85, zeta: 0.07, drag: 1, maxA: 0.45, sigma: 1.7, halfW: 1, halfH: 1, twist: 0.25, beeR: 0.6 }, opts);
  const w0 = 2 * Math.PI * o.hz;
  const s = { a: 0, v: 0, tw: 0, tv: 0, ax: 0, ay: 0, t: 0, inside: false, kick(v) { s.v += v; }, step };

  function step(dt, bee, cx, cy) {
    if (!(dt > 0)) return s;
    dt = Math.min(dt, 0.05);
    s.t += dt;
    let tx = 0, ty = 0, hover = 0;
    if (bee) {
      const dx = bee.x - cx, dy = bee.y - cy;
      const near = Math.exp(-(dx * dx + dy * dy) / (2 * o.sigma * o.sigma));
      tx = bee.vx * near; ty = bee.vy * near;
      hover = near * Math.max(0, 1 - Math.hypot(bee.vx, bee.vy) / 1.5);
      // a bump: he flew into it (not just past): a knock in his direction, once per touch
      const inside = Math.abs(dx) < o.halfW + o.beeR && Math.abs(dy) < o.halfH + o.beeR * 0.6;
      if (inside && !s.inside) s.v += Math.max(-3, Math.min(3, bee.vx * 0.35 + Math.sign(dx || 1) * -Math.abs(bee.vy) * 0.1));
      s.inside = inside;
    }
    // the wake: rises fast while he passes, fades over a second or so after
    const kx = Math.abs(tx) > Math.abs(s.ax) ? dt * 7 : dt * 1.1;
    const ky = Math.abs(ty) > Math.abs(s.ay) ? dt * 7 : dt * 1.1;
    s.ax += (tx - s.ax) * Math.min(1, kx);
    s.ay += (ty - s.ay) * Math.min(1, ky);
    // drag of that air on the card's lower edge, relative to how the edge already moves
    const rel = s.ax - s.v * Math.cos(s.a) * 0.5;
    const force = o.drag * (0.9 * rel + 0.35 * rel * Math.abs(rel));
    const buzz = Math.sin(s.t * 23) * hover * 0.7 * o.drag;
    s.v += (-w0 * w0 * Math.sin(s.a) - 2 * o.zeta * w0 * s.v + force + buzz) * dt;
    s.a += s.v * dt;
    if (s.a > o.maxA) { s.a = o.maxA; s.v *= -0.3; } else if (s.a < -o.maxA) { s.a = -o.maxA; s.v *= -0.3; }
    // air going up or down past it turns it a little on the rope
    const tw0 = w0 * 1.26;
    s.tv += (-tw0 * tw0 * s.tw - 2 * 0.12 * tw0 * s.tv + s.ay * o.twist * o.drag) * dt;
    s.tw = Math.max(-0.35, Math.min(0.35, s.tw + s.tv * dt));
    return s;
  }
  return s;
}
