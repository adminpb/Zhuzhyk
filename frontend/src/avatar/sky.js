// The world behind Жужик — Transcarpathia (Uzhhorod) as it really is outside, by season, time and weather:
//   spring: Carpathian slopes, a cherry / apple orchard in blossom
//   summer: warm hills, the flower meadow, sunflowers at the edges
//   autumn: golden-rust forest, vineyards on the hill
//   winter: misty Carpathian ridges, firs, a little village (хатки, warm windows, chimney smoke);
//           bare frosty ground / old snow patches / soft snowdrifts by the real snow depth;
//           6 Dec – 19 Jan: one decorated fir with warm lights and a star, garlands on a few windows.
// Each by day and by night.
//
// Every picture is painted ONCE on a 2D canvas at 960x540 (upscaled → soft, dreamy, shallow depth of
// field) and drawn as one full-screen clip-space quad. All variants share the same landscape geometry
// (same seeds), so a season or day/night cross-fade only changes colours and cover, never the hills.
// The fragment shader only samples (one texture when settled, two while fading) and mixes colours —
// Mali-470 safe. The sun is NOT painted in: a small screen-blended glow quad (sunMesh) shows it only
// under a clear sky, at its real height. Clouds, fog, dusk, storms and act looks are uniform mixes.

import * as THREE from '../../vendor/three.module.min.js';
import { zoned } from '../time/kyiv.js';

export const SKY_W = 960, SKY_H = 540;
const HORIZON = 0.62;                       // the ground starts at 62 % of the height
export const HORIZON_CLIP_Y = 1 - 2 * HORIZON;
export const MOON = { x: 0.69 * SKY_W, y: 0.15 * SKY_H, r: 34 };   // centre pane, clear of the clock mullion
export const VARIANTS = ['spring', 'summer', 'autumn', 'winterBare', 'winterPatchy', 'winterSnow'];

/**
 * Season variant for a month (1-12), day of month and snow depth (m). Winter variants get a '+f'
 * (festive) suffix from 6 Dec (St Nicholas) to 19 Jan.
 */
export function seasonVariant(month, snowDepth = 0, day = 15) {
  const sd = Number.isFinite(snowDepth) ? snowDepth : 0;
  let v;
  if (month === 12 || month <= 2) v = sd > 0.01 ? 'winterSnow' : sd > 0 ? 'winterPatchy' : 'winterBare';
  else if (sd > 0.03) v = 'winterSnow';
  else if (month === 3 && sd > 0) v = 'winterPatchy';
  else if (month < 5 || (month === 5 && day < 15)) v = 'spring';
  else if (month <= 8) v = 'summer';
  else v = 'autumn';
  const festive = (month === 12 && day >= 6) || (month === 1 && day <= 19);
  return festive && v.startsWith('winter') ? `${v}+f` : v;
}

// ------------------------------------------------------------------ shaders
const skyVertex = /* glsl */ `
uniform vec2 uUvScale;     // cover-fit: the picture fills any aspect without stretching
uniform float uFog;
varying vec2 vUv;
varying float vFog;
void main() {
  vUv = 0.5 + (uv - 0.5) * uUvScale;
  vFog = min(1.0, uFog * (1.12 - 0.4 * uv.y));   // a touch thicker near the ground
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
const skyFragment = /* glsl */ `
uniform sampler2D uA;
uniform sampler2D uB;
uniform float uMix;
uniform vec3 uTint;
uniform vec3 uFogCol;
uniform vec3 uFxCol;
uniform float uFxAmt;
uniform float uShade;
varying vec2 vUv;
varying float vFog;
void main() {
  vec3 c;
  if (uMix < 0.002) c = texture2D(uA, vUv).rgb;
  else if (uMix > 0.998) c = texture2D(uB, vUv).rgb;
  else c = mix(texture2D(uA, vUv).rgb, texture2D(uB, vUv).rgb, uMix);
  c = mix(c * uTint, uFogCol, vFog);
  c = mix(c, uFxCol, uFxAmt);
  gl_FragColor = vec4(c * uShade, 1.0);
}
`;
const sunVertex = /* glsl */ `
uniform vec3 uSun;         // centre x, y (clip), half size (clip y)
uniform float uAspect;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(uSun.xy + position.xy * uSun.z * vec2(1.0 / uAspect, 1.0), 0.0, 1.0);
}
`;
const sunFragment = /* glsl */ `
uniform sampler2D uTex;
uniform vec3 uCol;         // colour × level
varying vec2 vUv;
void main() { gl_FragColor = vec4(texture2D(uTex, vUv).rgb * uCol, 1.0); }
`;

// ------------------------------------------------------------------ painting helpers
function rng(seed) {                         // mulberry32: the same landscape every boot
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function canvas(w = SKY_W, h = SKY_H) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
/** Draw `layer` onto `g` through a blur (one filter pass for many shapes). */
function blurInto(g, layer, px, alpha = 1) {
  g.save(); g.globalAlpha = alpha;
  g.filter = px > 0 ? `blur(${px}px)` : 'none';
  g.drawImage(layer, 0, 0);
  g.restore();
}
function vGrad(g, y0, y1, stops) {
  const gr = g.createLinearGradient(0, y0, 0, y1);
  for (const [o, c] of stops) gr.addColorStop(o, c);
  return gr;
}
function radial(g, x, y, r0, r1, stops) {
  const gr = g.createRadialGradient(x, y, r0, x, y, r1);
  for (const [o, c] of stops) gr.addColorStop(o, c);
  return gr;
}
function dot(g, x, y, r) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
const pick = (rand, a) => a[(rand() * a.length) | 0];
/** A rolling ridge line y(x) around baseline y. */
function ridgeFn(rand, y, amp, bumps) {
  const ph = [rand() * 6, rand() * 6, rand() * 6];
  return (x) => {
    const t = x / SKY_W;
    return y - (Math.sin(t * bumps + ph[0]) * 0.55 + Math.sin(t * bumps * 2.3 + ph[1]) * 0.3 + Math.sin(t * bumps * 5.1 + ph[2]) * 0.15) * amp;
  };
}
function fillRidge(g, f, bottom, fill) {
  g.fillStyle = fill; g.beginPath(); g.moveTo(0, bottom);
  for (let x = 0; x <= SKY_W; x += 8) g.lineTo(x, f(x));
  g.lineTo(SKY_W, bottom); g.closePath(); g.fill();
}
/** Bumpy leafy crowns along a line (colours picked per crown). */
function crowns(g, rand, y, cols, count) {
  for (let i = 0; i < count; i++) {
    const x = rand() * SKY_W, r = 6 + rand() * 16, c = pick(rand, cols), skip = rand() < 0.35;
    if (skip) continue;                                  // gaps: a hedge, not a wall
    g.fillStyle = c; dot(g, x, y - r * 0.5, r); dot(g, x + r * 0.7, y - r * 0.2, r * 0.75);
  }
  g.fillStyle = cols[0]; g.fillRect(0, y - 2, SKY_W, 6);
}
/** A bare deciduous tree: recursive branches (≈ 25 strokes). */
function bareTree(g, rand, x, y, h, col) {
  g.strokeStyle = col; g.lineCap = 'round';
  const branch = (x0, y0, len, ang, w, depth) => {
    const x1 = x0 + Math.cos(ang) * len, y1 = y0 - Math.sin(ang) * len;
    g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    if (depth <= 0) return;
    const n = rand() < 0.4 ? 3 : 2;
    for (let i = 0; i < n; i++) branch(x1, y1, len * (0.6 + rand() * 0.15), ang + (i - (n - 1) / 2) * 0.62 + (rand() - 0.5) * 0.4, w * 0.62, depth - 1);
  };
  branch(x, y, h * 0.38, Math.PI / 2 + (rand() - 0.5) * 0.15, Math.max(0.8, h * 0.045), 3);
}
/** Tier geometry of a fir (shared by the painter and the festive lights). */
function firTiers(x, y, h) {
  const tierH = h * 0.32, out = [];
  for (let i = 0; i < 5; i++) {
    const bot = y - h * 0.08 - i * h * 0.17, top = bot - tierH * (1 - 0.1 * i), half = h * 0.24 * (1 - i * 0.17);
    out.push({ bot, top, half, tierH, mid: bot - (bot - top) * 0.35 });
  }
  return out;
}
/** A fir (ялинка): stacked drooping tiers, optional snow on each tier. */
function fir(g, x, y, h, body, trunk, snow) {
  g.fillStyle = trunk; g.fillRect(x - h * 0.025, y - h * 0.1, h * 0.05, h * 0.11);
  for (const { bot, top, half, tierH, mid } of firTiers(x, y, h)) {
    g.fillStyle = body;
    g.beginPath(); g.moveTo(x, top);
    g.quadraticCurveTo(x + half * 0.45, mid, x + half, bot);
    g.quadraticCurveTo(x, bot - (bot - top) * 0.16, x - half, bot);
    g.quadraticCurveTo(x - half * 0.45, mid, x, top);
    g.fill();
    if (snow) {
      g.fillStyle = snow;
      g.beginPath(); g.moveTo(x, top);
      g.quadraticCurveTo(x + half * 0.4, mid, x + half * 0.88, bot - tierH * 0.04);
      g.lineTo(x + half * 0.5, bot - tierH * 0.22); g.lineTo(x + half * 0.15, bot - tierH * 0.12);
      g.lineTo(x - half * 0.3, bot - tierH * 0.27); g.lineTo(x - half * 0.86, bot - tierH * 0.06);
      g.quadraticCurveTo(x - half * 0.4, mid, x, top);
      g.fill();
    }
  }
}
/** A soft snow mound: bright top, a bluish shadow at its foot. */
function drift(g, x, y, w, h, light, shade, shadow) {
  if (shadow) {                                            // its soft blue shadow on the snow behind
    g.fillStyle = shadow;
    g.beginPath(); g.ellipse(x + w * 0.12, y + h * 0.42, w * 1.02, h * 0.32, 0, 0, Math.PI * 2); g.fill();
  }
  const gr = g.createLinearGradient(0, y - h, 0, y + h * 0.4);
  gr.addColorStop(0, light); gr.addColorStop(0.55, light); gr.addColorStop(1, shade);
  g.fillStyle = gr;
  g.beginPath(); g.moveTo(x - w, y + h * 0.45);
  g.bezierCurveTo(x - w * 0.62, y - h * 0.95, x + w * 0.28, y - h * 1.12, x + w, y + h * 0.45);
  g.closePath(); g.fill();
}
/** Thin soft grass blades (summer / spring only, and subtle). */
function grass(g, rand, n, y0, y1, colours) {
  g.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const t = rand() ** 0.8, y = y0 + (y1 - y0) * t;
    const x = rand() * SKY_W, len = (3 + t * t * 34) * (0.6 + rand() * 0.8);
    const bend = (rand() - 0.4) * len * 0.5;
    g.strokeStyle = pick(rand, colours);
    g.lineWidth = 0.6 + t * 1.4;
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + bend * 0.3, y - len * 0.6, x + bend, y - len); g.stroke();
  }
}
function star(g, x, y, r) {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath(); g.fill();
}
// the calm zone right behind Жужик: details there stay small and few
const inCalm = (x, y) => x > SKY_W * 0.33 && x < SKY_W * 0.67 && y < SKY_H * 0.76;

// ------------------------------------------------------------------ palettes
const NIGHT_SKY = [[0, '#0a1236'], [0.4, '#152760'], [0.8, '#2b4585'], [1, '#3a5795']];
const NIGHT = {
  mtn: '#1d2f5e', range: '#172a52', forest: ['#0f1c38', '#122142'], near: '#16294f', treeCols: ['#172a55'],
  wall: '#222b44', wood: '#1b2236', roof: '#131a2a', chimney: '#151c2c', window: '#ffd36b', smoke: 'rgba(150,168,205,0.3)',
};
const FLOWERS = [
  ['#fffdf4', '#f4c22c'], ['#fffdf4', '#f4c22c'], ['#fffdf4', '#f4c22c'],   // daisies
  ['#f7a1c0', null], ['#f490b4', null], ['#cfa8ec', null], ['#b996e2', null],
  ['#ffad55', null], ['#ffd93d', null], ['#ffe066', null], ['#9cbcf2', null],
];
const SPRING_FLOWERS = [['#fffdf6', '#f2c230'], ['#fffdf6', '#f2c230'], ['#ffd83a', null], ['#ffe25a', null], ['#c9b6f0', null], ['#f6c3d5', null]];
const LEAVES = ['#d9792e', '#c4502a', '#e0a43a', '#a8652e', '#8f4a24', '#e8c24a', '#b33f22'];
const HOUSE_DAY = { wall: '#efe6d6', wood: '#9a6a46', roof: '#6b4a36', chimney: '#7a6a60', window: '#e2bd62', smoke: 'rgba(238,238,240,0.55)' };

const PAL = {
  summer: {
    kind: 'leafy',
    day: {
      ...HOUSE_DAY,
      sky: [[0, '#f4cc72'], [0.35, '#f9e0a4'], [0.75, '#fdefcb'], [1, '#fff5dc']], haze: 'rgba(255,248,225,0.55)',
      mtn: '#e6d9b2', range: '#d3d29a', forest: ['#aeb97c', '#bcc487'], treeCols: ['#cfc98c', '#c6c486'], near: '#d3d08f',
      ground: [[0, '#e4dc8e'], [0.12, '#d6d67a'], [0.4, '#b5cd5e'], [0.75, '#8db94a'], [1, '#72a33c']],
      grass: { n: 260, blur: 2, cols: ['rgba(232,236,150,0.35)', 'rgba(150,190,70,0.3)', 'rgba(205,220,110,0.3)'] },
      veil: 'rgba(255,248,226,', vig: 'rgba(150,95,25,0.2)',
    },
    night: { ground: [[0, '#1f3f5a'], [0.15, '#183747'], [0.55, '#112a37'], [1, '#0a1c27']], grass: { n: 200, blur: 1.8, cols: ['rgba(60,105,120,0.3)', 'rgba(20,50,60,0.4)'] } },
  },
  spring: {
    kind: 'blossom',
    day: {
      ...HOUSE_DAY,
      sky: [[0, '#d9e5e6'], [0.4, '#eaf0e2'], [0.8, '#f5f3e0'], [1, '#faf6e6']], haze: 'rgba(250,250,238,0.55)',
      mtn: '#cfdac8', range: '#b5cf98', forest: ['#9fc27c', '#b1cf8c', '#f3eef0'], treeCols: ['#bcd398', '#aec98a', '#c5da9e'], blossom: ['#f3d3df', '#fbeef2', '#ffffff'], near: '#c9dca4',
      ground: [[0, '#dde6ae'], [0.12, '#cfe09a'], [0.45, '#a9d06a'], [0.8, '#86bd52'], [1, '#6ca944']],
      grass: { n: 140, blur: 2.4, cols: ['rgba(220,240,170,0.3)', 'rgba(120,180,70,0.25)'] },
      veil: 'rgba(250,250,240,', vig: 'rgba(90,110,60,0.14)',
    },
    night: { ground: [[0, '#1f405a'], [0.15, '#19394a'], [0.55, '#122c38'], [1, '#0b1d28']], blossom: ['#5d6a96', '#6e7aa4'] },
  },
  autumn: {
    kind: 'autumn',
    day: {
      ...HOUSE_DAY,
      sky: [[0, '#ebc892'], [0.38, '#f2dbb2'], [0.78, '#f7e8cf'], [1, '#faefdd']], haze: 'rgba(252,240,220,0.55)',
      mtn: '#dccbaa', range: '#d4b27c', forest: ['#c98a45', '#b8642f', '#d9aa4f', '#9a6a36'], treeCols: ['#d9a25a', '#cf7a3e', '#c45a35', '#e2bf62', '#b98a4a'], near: '#d6bd8a',
      ground: [[0, '#dac692'], [0.12, '#d1b676'], [0.45, '#bd9652'], [0.8, '#a27a3c'], [1, '#88652f']],
      vine: ['#c99a3c', '#b86a2c', '#9c7a34', '#d8b04a'],
      veil: 'rgba(252,242,224,', vig: 'rgba(120,70,25,0.2)',
    },
    night: { ground: [[0, '#2a3550'], [0.15, '#232c40'], [0.55, '#1a2232'], [1, '#121826']], vine: ['#1d2438', '#242b40'] },
  },
  winterBare: {
    kind: 'winter',
    day: {
      ...HOUSE_DAY, roof: '#8b8584', smoke: 'rgba(232,234,238,0.6)',
      sky: [[0, '#bdc7d1'], [0.4, '#ced4da'], [0.8, '#dcdfdf'], [1, '#e4e4de']], haze: 'rgba(232,234,234,0.7)',
      mtn: '#b0bac3', range: '#a3aba9', forest: ['#5f7466', '#6c7a72', '#8a8580'], near: '#bfbeb2',
      far: '#93a29b', firSide: '#2c4a3b', firTrunk: '#4a3a2e', bare: 'rgba(110,104,104,0.75)',
      ground: [[0, '#c7c4b6'], [0.12, '#b8b29e'], [0.45, '#a39a80'], [0.8, '#8e846a'], [1, '#7b7259']],
      veil: 'rgba(238,240,240,', vig: 'rgba(60,70,80,0.18)', mist: 'rgba(226,230,232,0.55)',
    },
    night: {
      ground: [[0, '#2a3754'], [0.15, '#222d45'], [0.55, '#1a2236'], [1, '#121828']],
      far: '#1c2c48', firSide: '#0c1824', firTrunk: '#0c1420', bare: 'rgba(20,32,55,0.8)', mist: 'rgba(120,145,190,0.3)', roof: '#2a3044',
    },
  },
  winterSnow: {
    kind: 'winter',
    day: {
      ...HOUSE_DAY, roof: '#f4f7fa', smoke: 'rgba(225,228,234,0.65)',
      sky: [[0, '#b3c4d6'], [0.4, '#cdd8e3'], [0.8, '#e3e9ee'], [1, '#eef1f2']], haze: 'rgba(240,243,246,0.7)',
      mtn: '#c2cdd9', range: '#dde3ea', forest: ['#71877b', '#7e8c88', '#99a1a6'], near: '#e8edf2',
      far: '#a4b3b4', firSide: '#33524a', firTrunk: '#4a3a2e', firSnow: '#f4f7fa', bare: 'rgba(120,118,124,0.7)',
      ground: [[0, '#e2e7ed'], [0.2, '#edf1f5'], [0.6, '#f5f7f9'], [1, '#eef2f7']],
      drift: ['#ffffff', '#bccbdd'], driftShadow: 'rgba(150,170,205,0.32)', veil: 'rgba(244,246,248,', vig: 'rgba(70,90,120,0.16)', mist: 'rgba(236,240,244,0.5)',
    },
    night: {
      mtn: '#3a4d78', range: '#4a5d86', forest: ['#1c2a48', '#22304e'], near: '#4f638c',
      ground: [[0, '#4c6088'], [0.2, '#566a92'], [0.6, '#5c7097'], [1, '#4a5d84']],
      far: '#22345a', firSide: '#0d1a27', firTrunk: '#0c1420', firSnow: '#8fa2c6', bare: 'rgba(25,38,64,0.8)',
      drift: ['#7f93ba', '#40537c'], driftShadow: 'rgba(30,45,80,0.35)', mist: 'rgba(130,155,200,0.28)', roof: '#8fa2c6',
    },
  },
};
PAL.winterPatchy = { kind: 'winter', day: { ...PAL.winterBare.day, patches: true }, night: { ...PAL.winterBare.night, patches: true } };

// ------------------------------------------------------------------ the painter
/** Paint one variant (e.g. 'winterSnow+f') by day or by night onto a 960x540 canvas. */
export function paintScene(c, variantKey, night) {
  const [variant, flag] = variantKey.split('+');
  const festive = flag === 'f';
  const g = c.getContext('2d');
  const W = SKY_W, H = SKY_H, hz = H * HORIZON;
  const V = PAL[variant] || PAL.summer;
  const P = night ? { ...V.day, ...NIGHT, ...V.night } : V.day;
  const winter = V.kind === 'winter', snowy = variant === 'winterSnow';
  const L = canvas(), lg = L.getContext('2d');
  const clearL = () => lg.clearRect(0, 0, W, H);

  // ---- sky
  g.fillStyle = vGrad(g, 0, hz, night ? NIGHT_SKY : P.sky);
  g.fillRect(0, 0, W, hz + 4);
  if (night) {
    g.fillStyle = radial(g, MOON.x, MOON.y, 0, W * 0.38, [[0, 'rgba(120,150,215,0.28)'], [1, 'rgba(120,150,215,0)']]);
    g.fillRect(0, 0, W, H);
    const rand = rng(4242), away = (x, y) => Math.hypot(x - MOON.x, y - MOON.y) > MOON.r * 2.1;
    clearL();
    for (let i = 0; i < 300; i++) {
      const x = rand() * W, y = hz * 0.8 * rand() ** 1.5;
      const big = rand() < 0.1, r = big ? 1.2 + rand() * 0.9 : 0.45 + rand() * 0.75;
      const a = (big ? 0.85 : 0.35 + rand() * 0.55) * (1 - 0.6 * y / hz), tone = rand();
      if (!away(x, y)) continue;
      g.fillStyle = tone < 0.15 ? `rgba(255,236,200,${a})` : tone < 0.4 ? `rgba(200,220,255,${a})` : `rgba(255,255,255,${a})`;
      dot(g, x, y, r);
      if (big) { lg.fillStyle = 'rgba(190,210,255,0.5)'; dot(lg, x, y, r * 2.6); }
    }
    blurInto(g, L, 3);
  }

  // ---- Carpathian ridges: a far hazy range, then a nearer forested one (same shapes in every variant)
  const mtn = ridgeFn(rng(10), hz - 74, 42, 3.1), range = ridgeFn(rng(11), hz - 30, 20, 5.5);
  clearL();
  fillRidge(lg, mtn, hz + 10, P.mtn);
  blurInto(g, L, night ? 3 : 4);
  if (!night) {                                            // aerial haze between the ranges
    clearL();
    lg.fillStyle = vGrad(lg, hz - 120, hz, [[0, 'rgba(255,255,255,0)'], [1, P.haze]]);
    lg.fillRect(0, hz - 120, W, 125);
    blurInto(g, L, 6);
  }
  clearL();
  fillRidge(lg, range, hz + 10, P.range);
  {                                                        // forest texture on the near range
    const rand = rng(14);
    for (let i = 0; i < 520; i++) {
      const x = rand() * W, top = range(x), y = top + 2 + rand() ** 0.7 * (hz + 2 - top), s = 2.5 + rand() * 3.5 * (0.6 + (y - top) / 40);
      lg.fillStyle = pick(rand, P.forest);
      if (winter) { lg.beginPath(); lg.moveTo(x, y - s * 2.2); lg.lineTo(x + s * 0.8, y); lg.lineTo(x - s * 0.8, y); lg.closePath(); lg.fill(); }
      else dot(lg, x, y - s * 0.6, s);
    }
  }
  blurInto(g, L, night ? 1.4 : 1.8);
  if (variant === 'autumn') vineyard(g, lg, clearL, range, P);

  // ---- the tree line at the horizon
  clearL();
  if (winter) {
    const rand = rng(12);
    for (let i = 0; i < 46; i++) {                         // a misty row: firs and bare trees
      const x = rand() * W, h = 14 + rand() * 30, kind = rand();
      if (kind < 0.55) fir(lg, x, hz + 2, h, P.far, P.far, snowy ? (night ? '#5a6c92' : '#e4e9ee') : null);
      else bareTree(lg, rand, x, hz + 2, h * 1.2, P.bare);
    }
  } else {
    crowns(lg, rng(12), hz - 4, P.treeCols, 70);
    if (V.kind === 'blossom') {
      const rb = rng(17);
      for (let i = 0; i < 26; i++) { lg.fillStyle = pick(rb, P.blossom); dot(lg, rb() * W, hz - 6 - rb() * 18, 4 + rb() * 9); }
    }
  }
  fillRidge(lg, ridgeFn(rng(13), hz + 2, 6, 9), hz + 14, P.near);
  blurInto(g, L, winter ? 2.2 : night ? 2.5 : 3.5);
  if (P.mist) {                                            // winter mist hangs over the far row
    clearL();
    lg.fillStyle = vGrad(lg, hz - 60, hz + 30, [[0, 'rgba(0,0,0,0)'], [0.6, P.mist], [1, 'rgba(0,0,0,0)']]);
    lg.fillRect(0, hz - 60, W, 90);
    blurInto(g, L, 8);
  } else if (night) {
    clearL();
    lg.fillStyle = vGrad(lg, hz - 40, hz + 34, [[0, 'rgba(140,170,225,0)'], [0.55, 'rgba(140,170,225,0.33)'], [1, 'rgba(140,170,225,0)']]);
    lg.fillRect(0, hz - 40, W, 74);
    blurInto(g, L, 8);
  }

  // ---- ground
  g.fillStyle = vGrad(g, hz, H, P.ground);
  g.fillRect(0, hz + 6, W, H - hz);
  clearL();
  lg.fillStyle = vGrad(lg, hz - 4, hz + 14, [[0, 'rgba(0,0,0,0)'], [0.5, P.ground[0][1]], [1, P.ground[0][1]]]);
  lg.fillRect(0, hz - 4, W, 18);
  blurInto(g, L, 3);
  if (P.grass) { clearL(); grass(lg, rng(21), P.grass.n, hz + 4, H + 10, P.grass.cols); blurInto(g, L, P.grass.blur); }

  // ---- the village (the same хатки every season)
  village(g, lg, clearL, rng(51), night, P, snowy, festive);

  // ---- ground cover and season details
  if (variant === 'summer') { flowerBokeh(g, lg, clearL, rng(31), night, FLOWERS, 1); sunflowers(g, lg, clearL, rng(33), night); }
  else if (variant === 'spring') { orchard(g, lg, clearL, rng(35), night, P); flowerBokeh(g, lg, clearL, rng(31), night, SPRING_FLOWERS, 0.4); }
  else if (variant === 'autumn') leafBokeh(g, lg, clearL, rng(31), night);
  else if (!snowy) frostGround(g, lg, clearL, rng(31), night, P.patches);
  if (snowy) snowGround(g, lg, clearL, rng(31), night, P);
  if (winter) sideFirs(g, lg, clearL, rng(41), night, P, snowy, festive);

  // ---- calm, pale veil behind Жужик + vignette for depth
  if (!night) {
    const a = winter ? 0.22 : 0.45;
    g.fillStyle = radial(g, W * 0.5, H * 0.44, 0, W * 0.4, [[0, `${P.veil}${a})`], [0.55, `${P.veil}${a * 0.5})`], [1, `${P.veil}0)`]]);
    g.fillRect(0, 0, W, H);
  }
  g.fillStyle = radial(g, W * 0.5, H * 0.5, W * 0.33, W * 0.75, night
    ? [[0, 'rgba(2,6,20,0)'], [1, 'rgba(2,6,20,0.4)']]
    : [[0, 'rgba(0,0,0,0)'], [1, P.vig]]);
  g.fillRect(0, 0, W, H);
}

/** Little Transcarpathian houses at both sides: steep roofs, warm windows, chimney smoke. */
function village(g, lg, clearL, rand, night, P, snowy, festive) {
  const W = SKY_W, H = SKY_H, hz = H * HORIZON;
  const houses = [[0.07, 14, 30, 0], [0.15, 22, 44, 1], [0.24, 12, 27, 0], [0.62, -4, 13, 0], [0.73, 13, 29, 1], [0.83, 22, 42, 0], [0.9, 10, 22, 1]];
  const glow = canvas(), gg = glow.getContext('2d'), smoke = canvas(), sg = smoke.getContext('2d');
  clearL();
  for (const [fx, dy, w, wood] of houses) {
    const x = W * fx, y = hz + dy, h = w * 0.55, rh = w * 0.5;
    lg.fillStyle = wood ? P.wood : P.wall; lg.fillRect(x - w / 2, y - h, w, h);
    lg.fillStyle = 'rgba(0,0,0,0.16)'; lg.fillRect(x - w / 2, y - h, w, h * 0.14);         // eaves shadow
    lg.fillStyle = P.chimney; lg.fillRect(x + w * 0.14, y - h - rh * 0.95, w * 0.09, rh * 0.5);
    lg.fillStyle = P.roof;
    lg.beginPath(); lg.moveTo(x - w * 0.62, y - h + 1); lg.lineTo(x - w * 0.16, y - h - rh); lg.lineTo(x + w * 0.16, y - h - rh); lg.lineTo(x + w * 0.62, y - h + 1); lg.closePath(); lg.fill();
    if (snowy) { lg.fillStyle = P.roof; lg.fillRect(x + w * 0.13, y - h - rh * 0.99, w * 0.11, w * 0.05); }
    else if (!night && P.roof === '#8b8584') {                                           // hoarfrost on the roof
      lg.fillStyle = 'rgba(235,238,242,0.5)'; lg.fillRect(x - w * 0.16, y - h - rh, w * 0.32, rh * 0.3);
    }
    const ww = Math.max(2, w * 0.15), wh = Math.max(2, h * 0.36), wy = y - h * 0.62;
    const lit = night || w > 20;
    for (const ox of [-0.24, 0.2]) {
      lg.fillStyle = lit ? P.window : 'rgba(70,60,50,0.6)'; lg.fillRect(x + ox * w - ww / 2, wy, ww, wh);
      if (lit) { gg.fillStyle = night ? 'rgba(255,196,90,0.55)' : 'rgba(255,214,120,0.25)'; dot(gg, x + ox * w, wy + wh / 2, ww * (night ? 1.9 : 1.2)); }
    }
    lg.fillStyle = wood ? 'rgba(40,25,15,0.7)' : 'rgba(90,65,45,0.75)'; lg.fillRect(x - w * 0.04, y - h * 0.5, w * 0.12, h * 0.5);   // door
    if (festive && wood) {                                // a garland of tiny warm lights under the eaves
      for (let k = 0; k <= 8; k++) {
        const gx = x - w * 0.5 + (k / 8) * w, gy = y - h + 1 + Math.sin((k / 8) * Math.PI) * 2.2;
        lg.fillStyle = ['#ffd36b', '#ff9b5c', '#fff0b8'][k % 3]; dot(lg, gx, gy, 0.9);
        gg.fillStyle = 'rgba(255,190,90,0.5)'; dot(gg, gx, gy, night ? 3 : 2);
      }
    }
    // chimney smoke: a few soft puffs drifting to the right
    sg.fillStyle = P.smoke;
    for (let k = 0; k < 5; k++) dot(sg, x + w * 0.18 + k * k * 0.7 + k * 1.2, y - h - rh * 0.95 - 2 - k * (2 + w * 0.06), 1.2 + k * (0.5 + w * 0.02));
  }
  blurInto(g, lg.canvas, 0.6);
  blurInto(g, smoke, 2.5, 0.7);
  blurInto(g, glow, night ? 3 : 2);
}

function flowerBokeh(g, lg, clearL, rand, night, cols, k) {
  const W = SKY_W, H = SKY_H, hz = H * HORIZON;
  if (night) {                                             // closed buds, muted
    for (const ly of [{ n: 160 * k, t0: 0, t1: 0.4, blur: 0.8 }, { n: 60 * k, t0: 0.4, t1: 1.0, blur: 4 }]) {
      clearL();
      for (let i = 0; i < ly.n; i++) {
        const t = ly.t0 + (ly.t1 - ly.t0) * rand(), y = hz + 8 + (H - hz) * t, x = rand() * W;
        const r = 0.9 + 9 * t * t * (0.7 + rand() * 0.6), c = rand();
        if (inCalm(x, y) && rand() < 0.7) continue;
        lg.fillStyle = ['rgba(150,145,205,0.55)', 'rgba(170,185,220,0.5)', 'rgba(205,160,200,0.45)', 'rgba(220,225,240,0.45)'][(c * 4) | 0];
        lg.beginPath(); lg.ellipse(x, y, r * 0.6, r, 0, 0, Math.PI * 2); lg.fill();
      }
      blurInto(g, lg.canvas, ly.blur);
    }
    return;
  }
  for (const ly of [{ n: 340 * k, t0: 0, t1: 0.33, blur: 0.6 }, { n: 150 * k, t0: 0.3, t1: 0.66, blur: 2.2 }, { n: 46 * k, t0: 0.62, t1: 1.05, blur: 6.5 }]) {
    clearL();
    for (let i = 0; i < ly.n; i++) {
      const t = ly.t0 + (ly.t1 - ly.t0) * rand(), y = hz + 6 + (H - hz) * t, x = rand() * W;
      const r = 1.1 + 22 * t ** 2.1 * (0.7 + rand() * 0.6), [petal, eye] = pick(rand, cols), a = 0.75 + rand() * 0.25;
      if (inCalm(x, y) && rand() < 0.75) continue;
      lg.globalAlpha = a; lg.fillStyle = petal; dot(lg, x, y, r);
      if (eye) { lg.fillStyle = eye; dot(lg, x, y, r * 0.4); }
      else if (r > 4) { lg.fillStyle = 'rgba(255,255,255,0.35)'; dot(lg, x - r * 0.25, y - r * 0.25, r * 0.45); }
    }
    lg.globalAlpha = 1;
    blurInto(g, lg.canvas, ly.blur);
  }
  clearL();                                                // huge out-of-focus blossoms framing the corners
  for (let i = 0; i < Math.round(9 * k); i++) {
    const left = i % 2 === 0, x = left ? rand() * W * 0.26 : W - rand() * W * 0.26, y = H * (0.82 + rand() * 0.22);
    lg.globalAlpha = 0.55 + rand() * 0.3; lg.fillStyle = pick(rand, cols)[0]; dot(lg, x, y, 26 + rand() * 30);
  }
  lg.globalAlpha = 1;
  blurInto(g, lg.canvas, 13);
}

/** Sunflowers at the edges of the summer meadow (heads turned to us, softer further away). */
function sunflowers(g, lg, clearL, rand, night) {
  const W = SKY_W, H = SKY_H, hz = H * HORIZON;
  for (const ly of [{ n: 36, t0: 0.08, t1: 0.4, blur: 0.8 }, { n: 12, t0: 0.42, t1: 0.95, blur: 3.5 }]) {
    clearL();
    for (let i = 0; i < ly.n; i++) {
      const t = ly.t0 + (ly.t1 - ly.t0) * rand(), y = hz + 6 + (H - hz) * t;
      const x = rand() < 0.5 ? rand() * W * 0.27 : W * 0.73 + rand() * W * 0.27, r = 2 + 15 * t * t + rand() * 2;
      lg.strokeStyle = night ? '#16303a' : '#5f8a35'; lg.lineWidth = Math.max(1, r * 0.22);
      lg.beginPath(); lg.moveTo(x, y); lg.lineTo(x + r * 0.2, y + r * 4); lg.stroke();
      lg.fillStyle = night ? '#1b3a40' : '#6f9a3c'; lg.beginPath(); lg.ellipse(x + r * 0.9, y + r * 1.8, r * 0.9, r * 0.4, -0.5, 0, Math.PI * 2); lg.fill();
      lg.fillStyle = night ? '#6b6a52' : '#f5c01e'; dot(lg, x, y, r);
      lg.fillStyle = night ? '#2a2a2a' : '#6a4219'; dot(lg, x, y, r * 0.48);
    }
    blurInto(g, lg.canvas, ly.blur);
  }
}

/** A blossoming cherry / apple orchard on both sides (spring). */
function orchard(g, lg, clearL, rand, night, P) {
  const W = SKY_W, H = SKY_H, hz = H * HORIZON;
  const cols = night ? P.blossom : ['#fbeef2', '#f6d6e0', '#ffffff', '#f1c9d6'];
  clearL();
  const trees = [[0.03, 0.86, 1.15], [0.115, 0.76, 0.7], [0.31, 0.66, 0.38], [0.69, 0.66, 0.38], [0.785, 0.74, 0.62], [0.965, 0.86, 1.15]];
  for (const [fx, fy, s] of trees) {
    const x = W * fx, y = H * fy, h = 120 * s, cy = y - h * 0.62;
    lg.strokeStyle = night ? '#141c2c' : '#5a4232'; lg.lineCap = 'round';
    lg.lineWidth = 3 * s + 1; lg.beginPath(); lg.moveTo(x, y); lg.lineTo(x + 2 * s, cy); lg.stroke();
    lg.lineWidth = 1.6 * s + 0.6; lg.beginPath();
    lg.moveTo(x + s, y - h * 0.4); lg.lineTo(x - h * 0.22, cy - h * 0.06);
    lg.moveTo(x + s, y - h * 0.45); lg.lineTo(x + h * 0.24, cy - h * 0.04); lg.stroke();
    for (let k = 0; k < 18; k++) {
      lg.fillStyle = pick(rand, cols);
      dot(lg, x + (rand() - 0.5) * h * 0.66, cy + (rand() - 0.55) * h * 0.34, (7 + rand() * 9) * s);
    }
  }
  blurInto(g, lg.canvas, 1.8);
}

/** Vineyard rows on the right slope (autumn). */
function vineyard(g, lg, clearL, range, P) {
  const W = SKY_W, hz = SKY_H * HORIZON;
  clearL();
  lg.lineCap = 'round';
  for (let r = 0; r < 8; r++) {                            // rows of vines following the slope
    lg.strokeStyle = P.vine[r % P.vine.length]; lg.lineWidth = 1.3 + r * 0.15;
    lg.beginPath();
    let started = false;
    for (let x = W * 0.7; x <= W; x += 6) {
      const top = range(x), y = top + 5 + r * ((hz - top) / 9) + (x - W * 0.7) * 0.025;
      if (y > hz) { started = false; continue; }
      if (!started) { lg.moveTo(x, y); started = true; } else lg.lineTo(x, y);
    }
    lg.stroke();
  }
  blurInto(g, lg.canvas, 1, 0.75);
}

function leafBokeh(g, lg, clearL, rand, night) {
  const W = SKY_W, H = SKY_H, hz = H * HORIZON;
  const cols = night ? ['rgba(120,95,90,0.5)', 'rgba(95,80,90,0.5)', 'rgba(140,110,95,0.45)'] : LEAVES;
  for (const ly of [{ n: 280, t0: 0, t1: 0.35, blur: 0.7 }, { n: 120, t0: 0.32, t1: 0.7, blur: 2.4 }, { n: 34, t0: 0.66, t1: 1.05, blur: 6 }]) {
    clearL();
    for (let i = 0; i < ly.n; i++) {
      const t = ly.t0 + (ly.t1 - ly.t0) * rand(), y = hz + 6 + (H - hz) * t, x = rand() * W;
      const r = 1.2 + 16 * t ** 2 * (0.7 + rand() * 0.6), rot = rand() * Math.PI, c = pick(rand, cols);
      if (inCalm(x, y) && rand() < 0.75) continue;
      lg.fillStyle = c; lg.beginPath(); lg.ellipse(x, y, r, r * 0.55, rot, 0, Math.PI * 2); lg.fill();
    }
    blurInto(g, lg.canvas, ly.blur);
  }
  if (night) return;
  clearL();
  for (let i = 0; i < 7; i++) {
    const left = i % 2 === 0, x = left ? rand() * W * 0.24 : W - rand() * W * 0.24, y = H * (0.84 + rand() * 0.2);
    lg.globalAlpha = 0.6 + rand() * 0.3; lg.fillStyle = pick(rand, LEAVES);
    lg.beginPath(); lg.ellipse(x, y, 30 + rand() * 24, 16 + rand() * 10, rand() * Math.PI, 0, Math.PI * 2); lg.fill();
  }
  lg.globalAlpha = 1;
  blurInto(g, lg.canvas, 11);
}

/** Bare winter ground: no blades — soft dry tufts, hoarfrost specks, optional old snow patches. */
function frostGround(g, lg, clearL, rand, night, patches) {
  const W = SKY_W, H = SKY_H, hz = H * HORIZON;
  clearL();
  for (let i = 0; i < 170; i++) {
    const t = rand() ** 0.9, y = hz + 8 + (H - hz) * t, x = rand() * W, r = 2 + 26 * t * t * (0.6 + rand() * 0.8);
    const dark = rand() < 0.55;
    lg.fillStyle = night ? (dark ? 'rgba(12,18,30,0.35)' : 'rgba(60,75,105,0.25)') : (dark ? 'rgba(110,98,74,0.32)' : 'rgba(200,192,170,0.3)');
    lg.beginPath(); lg.ellipse(x, y, r * 1.8, r * 0.55, 0, 0, Math.PI * 2); lg.fill();
  }
  blurInto(g, lg.canvas, 4);
  if (patches) {                                           // a few melting patches of old snow
    clearL();
    for (let i = 0; i < 26; i++) {
      const t = 0.05 + rand() * 0.8, y = hz + 8 + (H - hz) * t, x = rand() * W, r = 4 + 34 * t * t * (0.6 + rand() * 0.8);
      if (inCalm(x, y) && rand() < 0.6) continue;
      lg.fillStyle = night ? 'rgba(120,138,175,0.75)' : 'rgba(236,239,242,0.92)';
      lg.beginPath(); lg.ellipse(x, y, r * 2.2, r * 0.45, 0, 0, Math.PI * 2); lg.fill();
      lg.beginPath(); lg.ellipse(x + r * 1.1, y + r * 0.15, r * 1.2, r * 0.32, 0, 0, Math.PI * 2); lg.fill();
    }
    blurInto(g, lg.canvas, 1.6);
  }
  clearL();
  lg.fillStyle = night ? 'rgba(160,180,215,0.35)' : 'rgba(240,244,248,0.6)';
  for (let i = 0; i < 520; i++) {
    const t = rand() ** 0.8, y = hz + 8 + (H - hz) * t, x = rand() * W;
    dot(lg, x, y, 0.5 + t * 1.6 * rand());
  }
  blurInto(g, lg.canvas, 0.7);
}

/** Snow cover: soft rounded drifts in the mid ground and foreground (the centre stays calm). */
function snowGround(g, lg, clearL, rand, night, P) {
  const W = SKY_W, H = SKY_H, hz = H * HORIZON;
  const [light, shade] = P.drift;
  clearL();
  lg.fillStyle = night ? 'rgba(40,55,90,0.25)' : 'rgba(170,186,212,0.28)';
  for (let i = 0; i < 9; i++) { const y = hz + 14 + (H - hz) * rand() * 0.9; lg.beginPath(); lg.ellipse(rand() * W, y, 120 + rand() * 200, 3 + rand() * 6, 0, 0, Math.PI * 2); lg.fill(); }
  blurInto(g, lg.canvas, 6);
  clearL();
  for (let i = 0; i < 14; i++) {
    const t = 0.15 + rand() * 0.45, y = hz + 8 + (H - hz) * t, x = rand() * W;
    if (inCalm(x, y)) continue;
    drift(lg, x, y, 30 + t * 110, 5 + t * 16, light, shade, P.driftShadow);
  }
  blurInto(g, lg.canvas, 1.6);
  clearL();
  const fore = [[0.08, 0.92, 230, 58], [0.3, 0.99, 200, 42], [0.72, 0.97, 210, 46], [0.95, 0.91, 240, 62], [0.52, 1.06, 260, 36]];
  for (const [fx, fy, w, h] of fore) drift(lg, W * fx + (rand() - 0.5) * 30, H * fy, w, h, light, shade, P.driftShadow);
  blurInto(g, lg.canvas, 5);
}

/** Firs closer by, at the sides only (snow-dusted with snow cover); the festive one has lights + a star. */
function sideFirs(g, lg, clearL, rand, night, P, snowy, festive) {
  const W = SKY_W, H = SKY_H, hz = H * HORIZON;
  const snow = snowy ? P.firSnow : null;
  clearL();
  const groups = [[0.05, 0.7, 1], [0.12, 0.675, 0.7], [0.95, 0.705, 1.05], [0.3, 0.645, 0.4], [0.68, 0.645, 0.42]];
  for (const [gx, gy, s] of groups) fir(lg, W * gx + (rand() - 0.5) * 16, H * gy, (70 + rand() * 40) * s, P.firSide, P.firTrunk, snow);
  blurInto(g, lg.canvas, 1.6);
  if (festive) {                                           // the decorated fir: warm string lights and a star
    const x = W * 0.8, y = H * 0.76, h = 104, glow = canvas(), gg = glow.getContext('2d');
    clearL();
    fir(lg, x, y, h, P.firSide, P.firTrunk, snow);
    const cols = ['#ffd36b', '#ff9b5c', '#fff0b8', '#ffc24a'];
    let k = 0;
    for (const { bot, top, half } of firTiers(x, y, h)) {
      for (let s = 0; s <= 1.001; s += 0.2) {              // a drooping string across each tier
        const lx = x - half * 0.8 + s * half * 1.6, ly = bot - (bot - top) * 0.18 + Math.sin(s * Math.PI) * 3;
        lg.fillStyle = cols[k++ % cols.length]; dot(lg, lx, ly, 1.5);
        gg.fillStyle = night ? 'rgba(255,190,90,0.7)' : 'rgba(255,200,110,0.45)'; dot(gg, lx, ly, night ? 5 : 3.5);
      }
    }
    const sy = y - h - 2;
    lg.fillStyle = '#ffd34d'; star(lg, x, sy, 7);
    gg.fillStyle = night ? 'rgba(255,220,120,0.75)' : 'rgba(255,225,140,0.5)'; dot(gg, x, sy, night ? 14 : 9);
    blurInto(g, lg.canvas, 0.6);
    blurInto(g, glow, night ? 4 : 3);
  }
  if (P.mist) {                                            // the mist softens their feet
    clearL();
    lg.fillStyle = vGrad(lg, hz - 10, hz + 50, [[0, 'rgba(0,0,0,0)'], [0.5, P.mist], [1, 'rgba(0,0,0,0)']]);
    lg.fillRect(0, hz - 10, W, 60);
    blurInto(g, lg.canvas, 6, 0.6);
  }
  clearL();                                                // big out-of-focus firs at the edges
  fir(lg, W * 0.02, H * 1.05, 300 + rand() * 40, P.firSide, P.firTrunk, snow);
  fir(lg, W * 0.99, H * 1.07, 240 + rand() * 40, P.firSide, P.firTrunk, snow);
  blurInto(g, lg.canvas, 4.5);
}

/** The sun glow + soft rays (screen-blended over the sky; black = no change). */
function paintSun(c) {
  const g = c.getContext('2d'), s = c.width, m = s / 2;
  g.fillStyle = '#000'; g.fillRect(0, 0, s, s);
  g.fillStyle = radial(g, m, m, 0, m, [[0, 'rgb(255,252,236)'], [0.06, 'rgb(255,246,214)'], [0.16, 'rgb(190,170,120)'], [0.4, 'rgb(70,58,36)'], [0.7, 'rgb(18,14,8)'], [1, 'rgb(0,0,0)']]);
  g.fillRect(0, 0, s, s);
  const L = canvas(s, s), lg = L.getContext('2d'), rand = rng(99);
  lg.fillStyle = radial(lg, m, m, s * 0.04, m, [[0, 'rgba(255,240,200,0.22)'], [0.6, 'rgba(255,240,200,0.07)'], [1, 'rgba(255,240,200,0)']]);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6 + rand() * 0.3, w = 0.05 + rand() * 0.06;
    lg.beginPath(); lg.moveTo(m, m);
    lg.lineTo(m + Math.cos(a - w) * s, m + Math.sin(a - w) * s);
    lg.lineTo(m + Math.cos(a + w) * s, m + Math.sin(a + w) * s);
    lg.closePath(); lg.fill();
  }
  g.globalCompositeOperation = 'lighter';
  g.filter = 'blur(4px)'; g.drawImage(L, 0, 0); g.filter = 'none';
  g.globalCompositeOperation = 'multiply';                 // fade to black at the quad's edge: no seam
  g.fillStyle = radial(g, m, m, m * 0.7, m, [[0, '#fff'], [1, '#000']]);
  g.fillRect(0, 0, s, s);
  g.globalCompositeOperation = 'source-over';
}

// ------------------------------------------------------------------ the sky meshes
function canvasTexture(c) {
  const t = new THREE.CanvasTexture(c);
  t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = false;   // NPOT on WebGL1
  return t;
}
const key = (v, night) => `${v}:${night ? 'n' : 'd'}`;

export class Sky {
  /** variant: from seasonVariant(); night: paint the night picture first (the other follows ~3 s later). */
  constructor(variant, night) {
    this.u = {
      uA: { value: null }, uB: { value: null }, uMix: { value: 0 },
      uTint: { value: new THREE.Vector3(1, 1, 1) }, uFogCol: { value: new THREE.Vector3(0.8, 0.8, 0.8) }, uFog: { value: 0 },
      uFxCol: { value: new THREE.Vector3() }, uFxAmt: { value: 0 }, uShade: { value: 1 },
      uUvScale: { value: new THREE.Vector2(1, 1) },
    };
    const mat = new THREE.ShaderMaterial({ vertexShader: skyVertex, fragmentShader: skyFragment, uniforms: this.u, depthTest: false, depthWrite: false, transparent: false, blending: THREE.NoBlending });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = -1000;

    // the sun: a small screen-blended glow quad, shown only under a clear daytime sky
    const sc = canvas(128, 128); paintSun(sc);
    this.sunU = { uTex: { value: canvasTexture(sc) }, uSun: { value: new THREE.Vector3(-0.7, 0.7, 0.8) }, uAspect: { value: 1.78 }, uCol: { value: new THREE.Vector3() } };
    this.sunMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      vertexShader: sunVertex, fragmentShader: sunFragment, uniforms: this.sunU, transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor,   // "screen": never burns out
    }));
    this.sunMesh.frustumCulled = false; this.sunMesh.renderOrder = -30; this.sunMesh.visible = false;

    this.tex = new Map(); this.clean = new Map();
    this.moonPainter = null; this.paintMs = {};
    this.variant = variant; this.prev = null; this.fade = 1;
    this.ensure(variant, night);
    this.later(variant, !night);
  }

  later(v, night) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (this.variant === v) this.ensure(v, night); }, 3000);
  }

  /** Paint a picture now if it isn't there yet (sync). */
  ensure(v, night) {
    const k = key(v, night);
    if (this.tex.has(k)) return this.tex.get(k);
    const t0 = performance.now();
    const c = canvas();
    paintScene(c, v, night);
    if (night) { const cl = canvas(); cl.getContext('2d').drawImage(c, 0, 0); this.clean.set(k, cl); }
    const t = canvasTexture(c);
    this.tex.set(k, t);
    if (night && this.moonPainter) this.paintMoonOn(k);
    this.paintMs[k] = Math.round(performance.now() - t0);
    return t;
  }

  /** Switch the season variant with a ~4 s cross-fade. */
  setVariant(v) {
    if (!PAL[v.split('+')[0]] || v === this.variant) return;
    if (this.fade < 1 && this.prev) this.drop(this.prev);
    this.prev = this.variant; this.variant = v; this.fade = 0;
  }

  drop(v) {
    for (const n of [false, true]) {
      const k = key(v, n), t = this.tex.get(k);
      if (t) { t.dispose(); this.tex.delete(k); this.clean.delete(k); }
    }
  }

  /** Pick the textures for the current night amount (0..1) and any season fade. */
  update(dt, n) {
    const u = this.u;
    if (this.fade < 1) {
      const side = n >= 0.5;
      u.uA.value = this.ensure(this.prev, side);
      u.uB.value = this.ensure(this.variant, side);
      this.fade = Math.min(1, this.fade + dt / 4);
      u.uMix.value = this.fade * this.fade * (3 - 2 * this.fade);
      if (this.fade >= 1) { this.drop(this.prev); this.prev = null; this.later(this.variant, !side); }
      return;
    }
    if (n <= 0.002) { u.uA.value = this.ensure(this.variant, false); u.uMix.value = 0; }
    else if (n >= 0.998) { u.uA.value = this.ensure(this.variant, true); u.uMix.value = 0; }
    else { u.uA.value = this.ensure(this.variant, false); u.uB.value = this.ensure(this.variant, true); u.uMix.value = n; }
  }

  /** fn(ctx, x, y, r) paints the moon on the night skies; call repaintMoon() again e.g. hourly. */
  setMoonPainter(fn) { this.moonPainter = fn; this.repaintMoon(); }
  repaintMoon() { for (const k of this.tex.keys()) if (k.endsWith(':n')) this.paintMoonOn(k); }
  paintMoonOn(k) {
    const t = this.tex.get(k), clean = this.clean.get(k);
    if (!t || !clean) return;
    const g = t.image.getContext('2d'), pad = MOON.r * 3;
    const x0 = Math.max(0, Math.floor(MOON.x - pad)), y0 = Math.max(0, Math.floor(MOON.y - pad));
    const w = Math.min(SKY_W - x0, pad * 2), h = Math.min(SKY_H - y0, pad * 2);
    g.clearRect(x0, y0, w, h);
    g.drawImage(clean, x0, y0, w, h, x0, y0, w, h);      // restore the clean sky there
    if (this.moonPainter) {
      g.save(); g.beginPath(); g.rect(x0, y0, w, h); g.clip();
      try { this.moonPainter(g, MOON.x, MOON.y, MOON.r); } catch (e) { console.warn('moon painter', e); }
      g.restore();
    }
    t.needsUpdate = true;
  }

  setAspect(aspect) {
    const T = SKY_W / SKY_H, s = this.u.uUvScale.value;
    if (aspect > T) s.set(1, T / aspect); else s.set(aspect / T, 1);
    this.sunU.uAspect.value = aspect;
  }

  dispose() { clearTimeout(this.timer); }
}

// ------------------------------------------------------------------ sun & the home's time
// The wall clock comes from time/kyiv.js (the home's TIMEZONE, set by the server; cheap, no per-call Intl).
/** The home's local time of an epoch ms as a float hour (0..24). */
export function kyivHour(ms = Date.now()) {
  return zoned(ms).hourFloat;
}
/** The home's local date: { month 1-12, day, doy (day of year) }. */
export function kyivDate(ms = Date.now()) {
  const { mo: month, d: day, y: year } = zoned(ms);
  const doy = Math.round((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 0)) / 864e5);
  return { month, day, doy };
}

// Where the sun is computed for until the weather (with real sunrise / sunset) arrives: the home's place.
const sunPlace = { lat: 50.45, lon: 30.52 };
/** The home's coordinates (from the weather snapshot's place). */
export function setSunPlace(lat, lon) {
  if (Number.isFinite(+lat) && Number.isFinite(+lon) && !(+lat === 0 && +lon === 0)) { sunPlace.lat = +lat; sunPlace.lon = +lon; }
}

/** Sunrise / sunset (epoch ms) for a date at lat/lon — the SunCalc algorithm, accurate to ~1 min. */
export function sunTimes(ms = Date.now(), lat = sunPlace.lat, lon = sunPlace.lon) {
  const rad = Math.PI / 180, dayMs = 86400000, J1970 = 2440588, J2000 = 2451545, J0 = 0.0009;
  const lw = rad * -lon, phi = rad * lat, e = rad * 23.4397;
  const d = ms / dayMs - 0.5 + J1970 - J2000;
  const n = Math.round(d - J0 - lw / (2 * Math.PI));
  const ds = J0 + lw / (2 * Math.PI) + n;
  const M = rad * (357.5291 + 0.98560028 * ds);
  const C = rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const Lg = M + C + rad * 102.9372 + Math.PI;
  const dec = Math.asin(Math.sin(e) * Math.sin(Lg));
  const transit = (a) => J2000 + a + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * Lg);
  const Jnoon = transit(ds);
  const cosW = (Math.sin(rad * -0.833) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
  const w = Math.acos(Math.max(-1, Math.min(1, cosW)));
  const Jset = transit(J0 + (w + lw) / (2 * Math.PI) + n);
  const Jrise = Jnoon - (Jset - Jnoon);
  const toMs = (j) => (j + 0.5 - J1970) * dayMs;
  return { rise: toMs(Jrise), set: toMs(Jset) };
}
