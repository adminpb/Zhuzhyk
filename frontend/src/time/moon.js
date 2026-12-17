// Real lunar calendar, offline. True phase times by Meeus, "Astronomical Algorithms" ch. 49
// (mean phase + periodic + planetary corrections; error is a few minutes), and a 2D-canvas moon painter.

const DAY = 864e5;
const SYNODIC = 29.530588861;
const RAD = Math.PI / 180;
const DELTA_T_DAYS = 70 / 86400;          // TT − UT around 2020-2030 (~69-71 s)
const jdToMs = (jd) => (jd - 2440587.5) * DAY;
const msToJd = (ms) => ms / DAY + 2440587.5;

/** UT epoch ms of a true lunar phase. k: integer = new moon, +.25 first quarter, +.5 full, +.75 last quarter. */
export function phaseTime(k) {
  const T = k / 1236.85, T2 = T * T, T3 = T2 * T, T4 = T3 * T;
  let jde = 2451550.09766 + SYNODIC * k + 0.00015437 * T2 - 0.00000015 * T3 + 0.00000000073 * T4;
  const E = 1 - 0.002516 * T - 0.0000074 * T2, E2 = E * E;
  const M = (2.5534 + 29.1053567 * k - 0.0000014 * T2 - 0.00000011 * T3) * RAD;
  const Mp = (201.5643 + 385.81693528 * k + 0.0107582 * T2 + 0.00001238 * T3 - 0.000000058 * T4) * RAD;
  const F = (160.7108 + 390.67050284 * k - 0.0016118 * T2 - 0.00000227 * T3 + 0.000000011 * T4) * RAD;
  const Om = (124.7746 - 1.56375588 * k + 0.0020672 * T2 + 0.00000215 * T3) * RAD;
  const s = Math.sin, c = Math.cos;
  const frac = ((k % 1) + 1) % 1;
  let corr;
  if (frac < 0.01 || frac > 0.99 || Math.abs(frac - 0.5) < 0.01) {
    const full = Math.abs(frac - 0.5) < 0.01;
    corr = full
      ? -0.40614 * s(Mp) + 0.17302 * E * s(M) + 0.01614 * s(2 * Mp) + 0.01043 * s(2 * F)
        + 0.00734 * E * s(Mp - M) - 0.00515 * E * s(Mp + M) + 0.00209 * E2 * s(2 * M)
      : -0.4072 * s(Mp) + 0.17241 * E * s(M) + 0.01608 * s(2 * Mp) + 0.01039 * s(2 * F)
        + 0.00739 * E * s(Mp - M) - 0.00514 * E * s(Mp + M) + 0.00208 * E2 * s(2 * M);
    corr += -0.00111 * s(Mp - 2 * F) - 0.00057 * s(Mp + 2 * F) + 0.00056 * E * s(2 * Mp + M)
      - 0.00042 * s(3 * Mp) + 0.00042 * E * s(M + 2 * F) + 0.00038 * E * s(M - 2 * F)
      - 0.00024 * E * s(2 * Mp - M) - 0.00017 * s(Om) - 0.00007 * s(Mp + 2 * M)
      + 0.00004 * s(2 * Mp - 2 * F) + 0.00004 * s(3 * M) + 0.00003 * s(Mp + M - 2 * F)
      + 0.00003 * s(2 * Mp + 2 * F) - 0.00003 * s(Mp + M + 2 * F) + 0.00003 * s(Mp - M + 2 * F)
      - 0.00002 * s(Mp - M - 2 * F) - 0.00002 * s(3 * Mp + M) + 0.00002 * s(4 * Mp);
  } else {
    corr = -0.62801 * s(Mp) + 0.17172 * E * s(M) - 0.01183 * E * s(Mp + M) + 0.00862 * s(2 * Mp)
      + 0.00804 * s(2 * F) + 0.00454 * E * s(Mp - M) + 0.00204 * E2 * s(2 * M) - 0.0018 * s(Mp - 2 * F)
      - 0.0007 * s(Mp + 2 * F) - 0.0004 * s(3 * Mp) - 0.00034 * E * s(2 * Mp - M)
      + 0.00032 * E * s(M + 2 * F) + 0.00032 * E * s(M - 2 * F) - 0.00028 * E2 * s(Mp + 2 * M)
      + 0.00027 * E * s(2 * M) - 0.00017 * s(Om) - 0.00005 * s(Mp - M - 2 * F)
      + 0.00004 * s(2 * Mp + 2 * F) - 0.00004 * s(Mp + M + 2 * F) + 0.00004 * s(Mp - 2 * M)
      + 0.00003 * s(Mp + M - 2 * F) + 0.00003 * s(3 * M) + 0.00002 * s(2 * Mp - 2 * F)
      + 0.00002 * s(Mp - M + 2 * F) - 0.00002 * s(3 * Mp + M);
    const W = 0.00306 - 0.00038 * E * c(M) + 0.00026 * c(Mp) - 0.00002 * c(Mp - M)
      + 0.00002 * c(Mp + M) + 0.00002 * c(2 * F);
    corr += frac < 0.5 ? W : -W;
  }
  // planetary arguments
  const A = [
    [299.77 + 0.107408 * k - 0.009173 * T2, 325], [251.88 + 0.016321 * k, 165], [251.83 + 26.651886 * k, 164],
    [349.42 + 36.412478 * k, 126], [84.66 + 18.206239 * k, 110], [141.74 + 53.303771 * k, 62],
    [207.14 + 2.453732 * k, 60], [154.84 + 7.30686 * k, 56], [34.52 + 27.261239 * k, 47],
    [207.19 + 0.121824 * k, 42], [291.34 + 1.844379 * k, 40], [161.72 + 24.198154 * k, 37],
    [239.56 + 25.513099 * k, 35], [331.55 + 3.592518 * k, 23],
  ];
  for (const [a, w] of A) corr += w * 1e-6 * s(a * RAD);
  jde += corr;
  return jdToMs(jde - DELTA_T_DAYS);
}

// Small cache: moonInfo() is called with nearby times, the 5 event times of a lunation are reused.
const cache = new Map();
function lunation(k) {          // [new, firstQ, full, lastQ, nextNew] for integer k
  let v = cache.get(k);
  if (!v) {
    v = [phaseTime(k), phaseTime(k + 0.25), phaseTime(k + 0.5), phaseTime(k + 0.75), phaseTime(k + 1)];
    if (cache.size > 24) cache.clear();
    cache.set(k, v);
  }
  return v;
}

export const PHASE_NAMES_UK = ['Новий місяць', 'Молодий місяць', 'Перша чверть', 'Прибуваючий місяць',
  'Повня', 'Спадний місяць', 'Остання чверть', 'Старий місяць'];

const NAME_WINDOW = 0.75 * DAY;   // principal phase names are used within ±18 h of the exact moment

/**
 * Moon state at epoch ms.
 * → { age, phase (0 new … .5 full … 1), illum, waxing, name, lunarDay, nextFull, nextNew, prevFull, prevNew,
 *     firstQuarter, lastQuarter } (times = epoch ms UT; quarters of the current lunation)
 */
export function moonInfo(ms = Date.now()) {
  let k = Math.floor((msToJd(ms) - 2451550.09766) / SYNODIC);
  let L = lunation(k);
  while (ms < L[0]) L = lunation(--k);
  while (ms >= L[4]) L = lunation(++k);
  // piecewise-linear phase between the true events so phase is exactly .25/.5/.75 at quarters/full
  let seg = 0;
  while (seg < 3 && ms >= L[seg + 1]) seg++;
  const phase = (seg + (ms - L[seg]) / (L[seg + 1] - L[seg])) / 4;
  const illum = (1 - Math.cos(2 * Math.PI * phase)) / 2;
  const age = (ms - L[0]) / DAY;
  const full = L[2] > ms ? L[2] : lunation(k + 1)[2];
  const prevFull = L[2] <= ms ? L[2] : lunation(k - 1)[2];

  let idx;
  const near = (t) => Math.abs(ms - t) < NAME_WINDOW;
  if (near(L[0]) || near(L[4])) idx = 0;
  else if (near(L[1])) idx = 2;
  else if (near(L[2])) idx = 4;
  else if (near(L[3])) idx = 6;
  else idx = [1, 3, 5, 7][seg];

  return {
    age, phase, illum, waxing: phase < 0.5, name: PHASE_NAMES_UK[idx],
    lunarDay: Math.min(30, Math.floor(age) + 1),
    nextFull: full, nextNew: L[4], prevFull, prevNew: L[0],
    firstQuarter: L[1], lastQuarter: L[3],
  };
}

// ---- painter ------------------------------------------------------------------------------
// Unit-disc features: [x, y, r, depth]. Maria (big soft) then craters (small, with a lit rim).
const MARIA = [[-0.28, -0.3, 0.3, 0.16], [0.18, -0.38, 0.22, 0.13], [0.3, 0.05, 0.24, 0.12],
  [-0.38, 0.12, 0.2, 0.1], [0.02, 0.32, 0.18, 0.08]];
const CRATERS = [[-0.05, 0.62, 0.09], [0.55, -0.42, 0.07], [-0.6, -0.18, 0.06], [0.45, 0.48, 0.08],
  [-0.22, 0.45, 0.05], [0.12, -0.08, 0.05], [-0.48, 0.52, 0.045]];

function litPath(ctx, cx, cy, r, phase) {
  // lit side is right while waxing: mirror for waning
  const p = phase < 0.5 ? phase : 1 - phase;          // 0 … .5
  const rx = r * Math.abs(Math.cos(2 * Math.PI * p));  // terminator half-width
  ctx.beginPath();
  ctx.arc(cx, cy, r, -Math.PI / 2, Math.PI / 2, false);           // right limb, top → bottom
  // terminator back to the top: through the right (crescent) or the left (gibbous)
  ctx.ellipse(cx, cy, Math.max(rx, 0.001), r, 0, Math.PI / 2, -Math.PI / 2, p < 0.25);
  ctx.closePath();
}

/**
 * Paint the moon in its phase. Self-contained, no state; meant to be called rarely (≤ once a minute).
 * opts: { earthshine = .28 (alpha of the dark side), craters = true, glow = 0 (halo radius factor, e.g. 1.8),
 *         glowAlpha = .22 }
 */
export function drawMoon(ctx, cx, cy, r, info, opts = {}) {
  const { earthshine = 0.28, craters = r >= 10, glow = 0, glowAlpha = 0.22 } = opts;
  const phase = info.phase;
  ctx.save();

  if (glow > 0) {
    const g = ctx.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * glow);
    const a = glowAlpha * (0.25 + 0.75 * info.illum);
    g.addColorStop(0, `rgba(255,244,214,${a})`);
    g.addColorStop(1, 'rgba(255,244,214,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - r * glow, cy - r * glow, 2 * r * glow, 2 * r * glow);
  }

  // dark side: faint bluish earthshine
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(120,150,200,${earthshine})`;
  ctx.fill();

  if (phase > 0.004 && phase < 0.996) {
    // waning: mirror around the vertical axis through cx
    if (phase >= 0.5) { ctx.translate(2 * cx, 0); ctx.scale(-1, 1); }
    // soft terminator: two faint wider passes under the crisp one
    const p = phase < 0.5 ? phase : 1 - phase;
    ctx.fillStyle = 'rgba(255,240,205,0.22)';
    litPath(ctx, cx, cy, r, Math.min(0.5, p + 0.018)); ctx.fill();
    litPath(ctx, cx, cy, r, Math.min(0.5, p + 0.009)); ctx.fill();

    litPath(ctx, cx, cy, r, p);
    ctx.save();
    ctx.clip();
    const body = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.1, cx, cy, r * 1.05);
    body.addColorStop(0, '#fffaea');
    body.addColorStop(0.7, '#f6e8c6');
    body.addColorStop(1, '#e2cfa4');
    ctx.fillStyle = body;
    ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    if (phase >= 0.5) { ctx.translate(2 * cx, 0); ctx.scale(-1, 1); }   // features keep their real places
    if (craters) {
      for (const [x, y, rr, d] of MARIA) {
        ctx.beginPath();
        ctx.arc(cx + x * r, cy + y * r, rr * r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(150,128,96,${d})`;
        ctx.fill();
      }
      for (const [x, y, rr] of CRATERS) {
        const X = cx + x * r, Y = cy + y * r, R = rr * r;
        ctx.beginPath(); ctx.arc(X, Y, R, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(140,116,84,0.22)'; ctx.fill();
        ctx.beginPath(); ctx.arc(X + R * 0.25, Y + R * 0.25, R * 0.7, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,252,240,0.35)'; ctx.fill();
      }
    }
    ctx.restore();
  }

  ctx.restore();

  // soft limb (a thin translucent rim keeps even a new moon readable)
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.lineWidth = Math.max(0.6, r * 0.05);
  ctx.strokeStyle = `rgba(255,246,222,${0.1 + 0.12 * info.illum})`;
  ctx.stroke();
  ctx.restore();
}
