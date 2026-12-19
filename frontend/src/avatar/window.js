// A big panoramic window: Жужик flies in front of it, the Carpathian view (sky.js) is outside.
//
//   frame   — warm honey-walnut wood: top rail, deep windowsill, side posts and two mullions that sit
//             exactly behind the wall calendar and the wall clock (projected from their world positions).
//             Thin opaque strips (one draw call, one texture fetch) — no full-screen overlay.
//   glass   — weather on the panes: raindrops sliding down with short trails (vertex-animated quads),
//             frost ferns creeping in from the pane corners when it freezes, a condensation mist along
//             the bottom when it is foggy / humid. All small quads, hidden (zero cost) when off.
//
// Lighting: daylight from outside by day; dim with a faint warm room light on the inner edges at night;
// the lightning flash lights the frame too.

import * as THREE from '../../vendor/three.module.min.js';
import { festive } from '../season.js';

// world positions of the calendar and the clock (world.js) — the mullions go behind them
export const MULLION_AT = [new THREE.Vector3(-3.25, 0.45, -1.2), new THREE.Vector3(3.35, 0.45, -1.2)];
const CAMERA = { fov: 34, pos: new THREE.Vector3(0, 0.1, 8.2) };

// sizes in clip units (x: of the width, y: of the height)
const POST = 0.05, MULLION = 0.09, TOP = 0.075, SILL = 0.15;

// ------------------------------------------------------------------ shaders
const frameVertex = /* glsl */ `
attribute float aGlow;     // 1 on the edge that meets the glass
varying vec2 vUv;
varying float vGlow;
void main() {
  vUv = uv; vGlow = aGlow;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
const frameFragment = /* glsl */ `
uniform sampler2D uTex;
uniform vec3 uLight;       // daylight / room light on the wood
uniform vec3 uGlow;        // warm room light on the inner edges (night)
varying vec2 vUv;
varying float vGlow;
void main() {
  vec3 c = texture2D(uTex, vUv).rgb * uLight + uGlow * (vGlow * vGlow);
  gl_FragColor = vec4(c, 1.0);
}
`;
// glass quads: anchor + offset × size, a texture, one alpha
const glassVertex = /* glsl */ `
attribute vec2 aAnchor;
attribute vec2 aOff;
uniform float uSize;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(aAnchor + aOff * uSize, 0.0, 1.0);
}
`;
const glassFragment = /* glsl */ `
uniform sampler2D uTex;
uniform float uAlpha;
uniform vec3 uTint;
varying vec2 vUv;
void main() {
  vec4 t = texture2D(uTex, vUv);
  gl_FragColor = vec4(t.rgb * uTint, t.a * uAlpha);
}
`;
// raindrops on the glass: stop-and-go sliding, a short trail while moving
const dropVertex = /* glsl */ `
attribute vec4 aSeed;      // x, y phase, speed (0 = a bead that just sits), size
attribute vec2 aCorner;    // 0..1
uniform float uTime;
uniform float uAspect;
uniform vec2 uPaneY;       // bottom, top of the panes (clip y)
varying vec2 vUv;
varying float vA;
void main() {
  float sp = aSeed.z;
  float t = uTime * (0.25 + sp * 1.4) + aSeed.y * 17.0;
  float st = floor(t), fr = fract(t);
  float slide = sp < 0.15 ? 0.0 : (st + smoothstep(0.55, 1.0, fr)) * (0.05 + sp * 0.12);
  float span = uPaneY.y - uPaneY.x + 0.3;
  float y = uPaneY.y + 0.15 - mod(aSeed.y * span + slide, span);
  float w = (0.011 + aSeed.w * 0.02);
  float moving = sp < 0.15 ? 0.0 : smoothstep(0.5, 0.75, fr) * (1.0 - smoothstep(0.98, 1.0, fr)) + 0.35;
  float h = sp < 0.15 ? w : w * (1.2 + moving * (2.0 + sp * 5.0));       // the quad grows a trail above the drop
  vec2 p = vec2(aSeed.x * 2.0 - 1.0 + (aCorner.x - 0.5) * w * 2.0 / uAspect, y - w * 0.9 + aCorner.y * h * 2.0);
  vUv = vec2(aCorner.x, aCorner.y * (h / w) / 6.0);      // the texture: drop at the bottom, trail above
  float edge = smoothstep(uPaneY.x - 0.05, uPaneY.x + 0.1, y) * (1.0 - smoothstep(uPaneY.y - 0.1, uPaneY.y + 0.1, y));
  vA = edge;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;
const dropFragment = /* glsl */ `
uniform sampler2D uTex;
uniform float uAlpha;
uniform vec3 uTint;
varying vec2 vUv;
varying float vA;
void main() {
  vec4 t = texture2D(uTex, vUv);
  gl_FragColor = vec4(t.rgb * uTint, t.a * uAlpha * vA);
}
`;

// ------------------------------------------------------------------ painted textures
// ---- the holidays: a garland under the top rail (bulbs: quads in clip space, premultiplied "over" + glow)
const bulbVertex = /* glsl */ `
attribute vec2 aCorner;
attribute vec3 aColor;
attribute float aPhase;
uniform float uTime;
uniform float uAspect;
uniform float uSize;
varying vec2 vC;
varying vec3 vCol;
varying float vOn;
void main() {
  vC = aCorner * 3.0; vCol = aColor;
  // calm: every bulb breathes slowly on its own beat, the colours drift through the string in waves
  float s = 0.5 + 0.5 * sin(uTime * (0.5 + 0.3 * fract(aPhase * 7.31)) + aPhase * 6.2831);
  vOn = 0.15 + 0.85 * s * s * (3.0 - 2.0 * s);
  gl_Position = vec4(position.xy + aCorner * vec2(uSize / uAspect, uSize) * 3.0, 0.0, 1.0);
}
`;
const bulbFragment = /* glsl */ `
uniform vec3 uLight;
uniform float uNight;
varying vec2 vC;
varying vec3 vCol;
varying float vOn;
void main() {
  vec2 b = vec2(vC.x / 0.72, vC.y + 0.2);
  float d = length(b);
  float body = smoothstep(1.0, 0.82, d);
  float cap = step(abs(vC.x), 0.42) * step(0.62, vC.y) * step(vC.y, 1.2);
  vec3 lit = vCol * (0.45 + 0.75 * vOn) + vec3(1.0) * pow(max(0.0, 1.0 - length(b - vec2(-0.32, 0.38)) * 2.4), 2.0) * 0.7;
  vec3 glass = mix(vCol * 0.3 * uLight, lit, vOn);
  vec3 capCol = vec3(0.16, 0.2, 0.12) * uLight;
  float a = max(body, cap);
  vec3 col = mix(glass * body, capCol, cap);
  float glow = exp(-dot(vC, vC) * 0.32) * vOn * (0.18 + 0.5 * uNight) * (1.0 - a);
  gl_FragColor = vec4(col + vCol * glow, a);
}
`;
const wireVertex = /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const wireFragment = /* glsl */ `uniform vec3 uLight; void main() { gl_FragColor = vec4(vec3(0.1, 0.16, 0.09) * uLight, 1.0); }`;
const spriteVertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const spriteFragment = /* glsl */ `
uniform sampler2D uTex;
uniform vec3 uLight;
varying vec2 vUv;
void main() { vec4 t = texture2D(uTex, vUv); gl_FragColor = vec4(t.rgb * uLight, t.a); }
`;
// tinsel ("дощик") that Жужик hangs on the garland himself: a quad per strand, a bunch of thin wavy silver
// threads with glints running down them; it grows down while he hangs it
const tinselVertex = /* glsl */ `
attribute vec2 aUv;
attribute float aGrow;
attribute float aSeed;
varying vec2 vUv;
varying float vGrow;
varying float vSeed;
void main() { vUv = aUv; vGrow = aGrow; vSeed = aSeed; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const tinselFragment = /* glsl */ `
uniform float uTime;
uniform vec3 uLight;
uniform float uNight;
varying vec2 vUv;
varying float vGrow;
varying float vSeed;
void main() {
  float a = 0.0, spark = 0.0;
  vec3 col = vec3(0.0);
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float len = vGrow * (0.8 + 0.2 * fract(sin(fi * 12.9898 + vSeed * 78.233) * 43758.5453));
    if (vUv.y > len) continue;
    float x0 = 0.14 + fi * 0.12 + 0.05 * vUv.y * sin(vUv.y * 8.0 + fi * 1.7 + vSeed * 6.0 + uTime * 0.7);
    float line = smoothstep(0.06, 0.0, abs(vUv.x - x0)) * smoothstep(len, len - 0.04, vUv.y);
    // foil twists: dark and bright bands along each thread, so it reads on a bright day sky too
    float twist = 0.5 + 0.5 * sin(vUv.y * (34.0 + fi * 5.0) + fi * 2.7 + vSeed * 9.0 + uTime * 1.1);
    vec3 c = mix(vec3(0.48, 0.52, 0.6), vec3(1.0, 1.0, 1.0), twist);
    if (line > a) { a = line; col = c; }
    spark += line * pow(0.5 + 0.5 * sin(vUv.y * 55.0 - uTime * 1.6 + fi * 2.3 + vSeed * 10.0), 14.0);
  }
  col = col * uLight + vec3(1.0) * min(spark, 1.0) * (0.6 + 0.6 * uNight);
  gl_FragColor = vec4(col * a, a);
}
`;
const TINSEL_MAX = 18;
const TINSEL_KEY = 'zhuzhyk.tinsel';
const BULB_COLORS = [[1, 0.16, 0.12], [0.2, 0.85, 0.3], [0.28, 0.5, 1], [1, 0.78, 0.18], [1, 0.32, 0.78]];

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function tex(c, srgb = false) {
  const t = new THREE.CanvasTexture(c);
  t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Wood atlas 256x256: left half a strip profile (grain along v), right half the sill (grain along u). */
function paintWood() {
  const c = canvas(256, 256), g = c.getContext('2d'), rand = rng(7);
  const grain = (x0, w, h, vertical) => {
    g.save(); g.beginPath(); g.rect(x0, 0, w, h); g.clip();
    g.fillStyle = '#bf8447'; g.fillRect(x0, 0, w, h);
    for (let i = 0; i < 60; i++) {                         // wavy grain lines
      const p = rand() * (vertical ? w : h), a = 0.05 + rand() * 0.18, dark = rand() < 0.6;
      g.strokeStyle = dark ? `rgba(80,42,16,${a})` : `rgba(220,170,110,${a * 0.8})`;
      g.lineWidth = 0.6 + rand() * 2;
      g.beginPath();
      for (let s = 0; s <= 1.001; s += 0.05) {
        const wob = Math.sin(s * 6 + i) * (1 + rand() * 0.6) * 1.5;
        const x = vertical ? x0 + p + wob : x0 + s * w, y = vertical ? s * h : p + wob;
        s ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
    }
    g.restore();
  };
  // strip: u across (0 = outer edge, 1 = the edge on the glass)
  grain(0, 128, 256, true);
  const sg = g.createLinearGradient(0, 0, 128, 0);
  sg.addColorStop(0, 'rgba(40,20,6,0.55)'); sg.addColorStop(0.07, 'rgba(40,20,6,0.1)');
  sg.addColorStop(0.11, 'rgba(255,225,170,0.28)'); sg.addColorStop(0.2, 'rgba(255,225,170,0)');
  sg.addColorStop(0.75, 'rgba(0,0,0,0)'); sg.addColorStop(0.84, 'rgba(255,220,160,0.22)');
  sg.addColorStop(0.9, 'rgba(60,30,10,0.25)'); sg.addColorStop(1, 'rgba(30,14,4,0.7)');
  g.fillStyle = sg; g.fillRect(0, 0, 128, 256);
  // sill: v profile from the glass (canvas top) to the front edge (canvas bottom)
  grain(128, 128, 256, false);
  const lg = g.createLinearGradient(0, 0, 0, 256);
  lg.addColorStop(0, 'rgba(30,14,4,0.75)'); lg.addColorStop(0.05, 'rgba(30,14,4,0.2)');
  lg.addColorStop(0.08, 'rgba(255,230,180,0.18)'); lg.addColorStop(0.5, 'rgba(255,230,180,0.08)');   // the top face
  lg.addColorStop(0.58, 'rgba(255,236,190,0.4)'); lg.addColorStop(0.62, 'rgba(255,236,190,0.05)');   // the rounded front edge
  lg.addColorStop(0.66, 'rgba(50,24,8,0.3)'); lg.addColorStop(1, 'rgba(30,12,4,0.6)');               // the front face
  g.fillStyle = lg; g.fillRect(128, 0, 128, 256);
  return c;
}

/** Frost ferns growing from the bottom-left corner of a 256 texture. */
function paintFrost() {
  const S = 256, c = canvas(S, S), g = c.getContext('2d'), rand = rng(31);
  g.lineCap = 'round';
  const fern = (x, y, len, ang, w, depth) => {
    const x1 = x + Math.cos(ang) * len, y1 = y - Math.sin(ang) * len;
    g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.lineTo(x1, y1); g.stroke();
    if (depth <= 0 || len < 4) return;
    const n = 4 + ((rand() * 3) | 0);
    for (let i = 1; i <= n; i++) {                         // needles on both sides along the stem
      const t = i / (n + 1), bx = x + (x1 - x) * t, by = y + (y1 - y) * t, l = len * (0.45 - t * 0.3) * (0.7 + rand() * 0.5);
      fern(bx, by, l, ang + 1.0 + (rand() - 0.5) * 0.3, w * 0.6, depth - 1);
      fern(bx, by, l, ang - 1.0 + (rand() - 0.5) * 0.3, w * 0.6, depth - 1);
    }
    if (rand() < 0.7) fern(x1, y1, len * 0.55, ang + (rand() - 0.5) * 0.6, w * 0.7, depth - 1);
  };
  const draw = (style, dx, dy) => {
    g.strokeStyle = style;
    const r = rng(77);
    for (let i = 0; i < 16; i++) {
      const along = r() ** 1.3, onBottom = i % 2 === 0;
      const x = onBottom ? along * S * 0.85 : 0, y = onBottom ? S : S - along * S * 0.85;
      const ang = onBottom ? 0.5 + r() * 1.0 : 0.05 + r() * 0.9;
      fern(x + dx, y + dy, (70 + r() * 90) * (1 - along * 0.55), ang, 2.6, 2);
    }
  };
  draw('rgba(120,140,170,0.35)', 1.5, 1.5);                // a faint blue-grey shadow: reads on a pale sky
  draw('rgba(250,253,255,0.85)', 0, 0);
  // fade out away from the corner (the ice is thickest in the corner)
  g.globalCompositeOperation = 'destination-in';
  const fade = g.createRadialGradient(0, S, 0, 0, S, S * 1.05);
  fade.addColorStop(0, 'rgba(0,0,0,1)'); fade.addColorStop(0.55, 'rgba(0,0,0,0.75)'); fade.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = fade; g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'destination-over';         // a milky film in the very corner
  const film = g.createRadialGradient(0, S, 0, 0, S, S * 0.5);
  film.addColorStop(0, 'rgba(235,242,250,0.7)'); film.addColorStop(0.5, 'rgba(235,242,250,0.3)'); film.addColorStop(1, 'rgba(235,242,250,0)');
  g.fillStyle = film; g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'source-over';
  return c;
}

/** A raindrop with a short wet trail above it: 32x192 (drop at the bottom). */
// the strands hung so far this holiday season (December 1 .. January 14): kept in the page's storage
function seasonId(d = new Date()) { return String(d.getMonth() === 11 ? d.getFullYear() : d.getFullYear() - 1); }
function loadTinsel() {
  try {
    const v = JSON.parse(localStorage.getItem(TINSEL_KEY) || 'null');
    if (!v || v.season !== seasonId() || !Array.isArray(v.strands)) return [];
    return v.strands.slice(0, TINSEL_MAX).map((t) => ({ x: +t.x, len: +t.len, seed: +t.seed, grow: 1 }));
  } catch { return []; }
}
function saveTinsel(strands) {
  try {
    localStorage.setItem(TINSEL_KEY, JSON.stringify({ season: seasonId(),
      strands: strands.filter((t) => t.grow >= 1).map(({ x, len, seed }) => ({ x, len, seed })) }));
  } catch { /* storage full or off: the tinsel just does not survive a reload */ }
}

// a long fluffy fir bough along the top of the window (painted once), its ends tapering off naturally
const BOUGH_W = 2048, BOUGH_H = 150;
const boughStem = (x) => 34 + Math.sin((x / BOUGH_W) * Math.PI) * 22 + Math.sin(x * 0.011) * 5;   // px, sags a little
function paintBough(low) {
  const W = BOUGH_W, H = BOUGH_H, c = canvas(W, H), g = c.getContext('2d'), r = rng(7);
  const taper = (x) => { const e = Math.min(x, W - x) / (W * 0.14); return e >= 1 ? 1 : e * e * (3 - 2 * e); };
  const x0 = 26, x1 = W - 26;
  g.lineCap = 'round';
  const twigs = [];
  const step = low ? 30 : 22;
  for (let x = x0 + 10; x < x1 - 10; x += step * (0.8 + r() * 0.4)) {
    const k = 0.3 + 0.7 * taper(x);
    for (const sd of [-1, 1]) {
      const len = (60 + r() * 50) * k, ang = (sd < 0 ? -0.5 : 0.55) + (r() - 0.5) * 0.5;
      const dir = x < W / 2 ? -1 : 1;
      twigs.push([x, boughStem(x), Math.cos(ang) * len * 0.7 * dir + (r() - 0.5) * 20 * k, Math.sin(ang) * len + 8 * k, k]);
    }
  }
  // the very tips: a few short shoots past the end of the stem
  for (const [x, dir] of [[x0, -1], [x1, 1]]) for (let i = 0; i < 3; i++) twigs.push([x, boughStem(x), dir * (18 + r() * 16), (r() - 0.5) * 18, 0.35]);
  const needleLayer = (cols, width, lenK, density, alpha) => {
    g.lineWidth = width; g.globalAlpha = alpha;
    const along = (xa, ya, dx, dy, n, k) => {
      const l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l;
      for (let i = 0; i < n; i++) {
        const t = r(), x = xa + dx * t, y = ya + dy * t, L = (12 + r() * 11) * lenK * (1 - 0.4 * t) * (0.45 + 0.55 * k);
        for (const sd of [-1, 1]) {
          const ang = Math.atan2(uy, ux) + sd * (0.75 + r() * 0.45) + 0.25;
          g.strokeStyle = cols[Math.floor(r() * cols.length)];
          g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(ang) * L, y + Math.sin(ang) * L); g.stroke();
        }
      }
    };
    for (let x = x0; x < x1; x += 12) { const k = taper(x); along(x, boughStem(x), 12, boughStem(x + 12) - boughStem(x), Math.round(4 * density * (0.3 + 0.7 * k)), k); }
    for (const [x, y, dx, dy, k] of twigs) along(x, y, dx, dy, Math.round((Math.hypot(dx, dy) / 3) * density), k);
  };
  g.strokeStyle = '#4a2f1c';
  for (let x = x0; x < x1; x += 8) { g.lineWidth = 2 + 5 * taper(x); g.beginPath(); g.moveTo(x, boughStem(x)); g.lineTo(x + 8, boughStem(x + 8)); g.stroke(); }
  g.lineWidth = 2.5; for (const [x, y, dx, dy] of twigs) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + dx, y + dy); g.stroke(); }
  const d = low ? 0.6 : 1;
  needleLayer(['#0c2214', '#102a19', '#14301d'], 3.2, 1.15, d, 1);              // deep shade inside
  needleLayer(['#1a4527', '#1f5230', '#245a35', '#2b5f4a'], 2.4, 1.0, d, 1);    // the body, a touch of blue
  needleLayer(['#2f6e3e', '#3a7d47', '#4c8f59'], 1.8, 0.8, d * 0.7, 0.95);      // lit needles
  needleLayer(['#7fb07a', '#a6c99a'], 1.2, 0.45, d * 0.35, 0.8);                // bright young tips
  g.globalAlpha = 1;
  for (const x of [W * 0.3, W * 0.71]) {                                        // two cones
    const y = boughStem(x) + 16;
    g.fillStyle = '#6b4424'; g.beginPath(); g.ellipse(x, y, 9, 17, 0.2, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#3e2512'; g.lineWidth = 1.5;
    for (let k = -12; k <= 12; k += 6) { g.beginPath(); g.moveTo(x - 8, y + k); g.lineTo(x + 8, y + k + 3); g.stroke(); }
  }
  return c;
}

// glass baubles: one atlas cell (64×160) per colour: the thread from the top, the cap, the ball at the bottom
const BAUBLE_COLS = [['#e0262c', '#6e0a10'], ['#f2c230', '#8a5a08'], ['#2f62e8', '#0c2470'], ['#c22a8f', '#560a3c']];
const BALL_AT = 130 / 160;   // the ball's centre along the cell, from the top
function paintBaubles() {
  const c = canvas(256, 160), g = c.getContext('2d');
  BAUBLE_COLS.forEach(([col, dark], i) => {
    const x = i * 64 + 32, cy = 130, rad = 26;
    g.strokeStyle = '#d9c58a'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, cy - rad - 6); g.stroke();
    g.fillStyle = '#c9a646'; g.fillRect(x - 6, cy - rad - 8, 12, 9);
    const gr = g.createRadialGradient(x - rad * 0.35, cy - rad * 0.4, rad * 0.08, x, cy, rad);
    gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.18, col); gr.addColorStop(0.85, dark); gr.addColorStop(1, dark);
    g.fillStyle = gr; g.beginPath(); g.arc(x, cy, rad, 0, Math.PI * 2); g.fill();
  });
  return c;
}
// where they hang: clip x, colour, size (quad height in clip y); none under the weather card on the right
const BAUBLES = [[-0.6, 0, 0.23], [-0.47, 1, 0.19], [-0.33, 2, 0.25], [-0.17, 3, 0.21], [-0.02, 0, 0.19], [0.13, 1, 0.24], [0.28, 2, 0.2]];
const BOUGH_COLS = 32;

function paintDrop() {
  const W = 32, H = 192, c = canvas(W, H), g = c.getContext('2d');
  const tr = g.createLinearGradient(0, 0, 0, H - 32);
  tr.addColorStop(0, 'rgba(210,225,240,0)'); tr.addColorStop(1, 'rgba(210,225,240,0.35)');
  g.fillStyle = tr; g.fillRect(W / 2 - 2.5, 0, 5, H - 32);
  const cx = W / 2, cy = H - 16, r = 13;
  // body: refraction — darker at the top, light pooling at the bottom
  const body = g.createLinearGradient(0, cy - r, 0, cy + r);
  body.addColorStop(0, 'rgba(40,55,75,0.55)'); body.addColorStop(0.55, 'rgba(120,140,165,0.3)'); body.addColorStop(1, 'rgba(240,248,255,0.7)');
  g.fillStyle = body; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(30,40,55,0.55)'; g.lineWidth = 2;
  g.beginPath(); g.arc(cx, cy, r - 1, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke();   // a dark lower rim
  g.fillStyle = 'rgba(255,255,255,0.95)'; g.beginPath(); g.ellipse(cx - 4, cy - 5, 3.2, 2.2, -0.5, 0, Math.PI * 2); g.fill();
  return c;
}

/** Condensation along the bottom of the glass: 256x64, a soft milky band with tiny droplets. */
function paintMist() {
  const W = 256, H = 64, c = canvas(W, H), g = c.getContext('2d'), rand = rng(5);
  const gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, 'rgba(235,240,245,0)'); gr.addColorStop(0.6, 'rgba(235,240,245,0.35)'); gr.addColorStop(1, 'rgba(235,240,245,0.7)');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 260; i++) {
    const y = H * (0.25 + 0.75 * rand() ** 0.6), a = 0.15 + rand() * 0.35;
    g.fillStyle = `rgba(250,252,255,${a})`; g.beginPath(); g.arc(rand() * W, y, 0.4 + rand() * 1.1, 0, Math.PI * 2); g.fill();
  }
  return c;
}

// ------------------------------------------------------------------ the window
export class WindowFrame {
  constructor(low) {
    this.low = low;
    this.enabled = true;
    this.cam = new THREE.PerspectiveCamera(CAMERA.fov, 16 / 9, 0.1, 100);
    this.cam.position.copy(CAMERA.pos); this.cam.lookAt(0, 0, 0);
    this.aspect = 0;
    this.layout = null;

    // ---- frame: up to 8 quads (2 posts, 2 mullions × 2 halves, top rail, sill)
    const QUADS = 8;
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(QUADS * 12), 3));
    fg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(QUADS * 8), 2));
    fg.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(QUADS * 4), 1));
    fg.setIndex(quadIndex(QUADS));
    this.frameU = { uTex: { value: tex(paintWood()) }, uLight: { value: new THREE.Vector3(1, 1, 1) }, uGlow: { value: new THREE.Vector3() } };
    this.frame = new THREE.Mesh(fg, new THREE.ShaderMaterial({
      vertexShader: frameVertex, fragmentShader: frameFragment, uniforms: this.frameU,
      transparent: true, blending: THREE.NoBlending, depthTest: false, depthWrite: false,   // opaque, but in the transparent list: after the weather, before the calendar / clock (-5)
    }));
    this.frame.renderOrder = -8; this.frame.frustumCulled = false;

    // ---- frost: corner quads per pane (anchor = the corner, offsets grow into the pane)
    this.frostU = { uTex: { value: null }, uAlpha: { value: 0 }, uSize: { value: 0.4 }, uTint: { value: new THREE.Vector3(1, 1, 1) } };
    this.frostGeo = glassGeometry(8);
    this.frost = new THREE.Mesh(this.frostGeo, new THREE.ShaderMaterial({ vertexShader: glassVertex, fragmentShader: glassFragment, uniforms: this.frostU, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    this.frost.renderOrder = -14; this.frost.frustumCulled = false; this.frost.visible = false;

    // ---- condensation mist along the bottom of the panes
    this.mistU = { uTex: { value: null }, uAlpha: { value: 0 }, uSize: { value: 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) } };
    this.mistGeo = glassGeometry(1);
    this.mist = new THREE.Mesh(this.mistGeo, new THREE.ShaderMaterial({ vertexShader: glassVertex, fragmentShader: glassFragment, uniforms: this.mistU, transparent: true, depthTest: false, depthWrite: false }));
    this.mist.renderOrder = -15; this.mist.frustumCulled = false; this.mist.visible = false;

    // ---- raindrops on the glass
    this.dropMax = low ? 28 : 54;
    const n = this.dropMax, seed = new Float32Array(n * 16), cor = new Float32Array(n * 8), r = rng(19);
    for (let i = 0; i < n; i++) {
      const moving = r() < 0.55;
      const s = [r(), r(), moving ? 0.2 + r() * 0.8 : r() * 0.1, moving ? 0.4 + r() * 0.6 : r() * 0.5];
      for (let k = 0; k < 4; k++) seed.set(s, i * 16 + k * 4);
      cor.set([0, 0, 1, 0, 0, 1, 1, 1], i * 8);
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 12), 3));
    dg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    dg.setAttribute('aCorner', new THREE.BufferAttribute(cor, 2));
    dg.setIndex(quadIndex(n));
    this.dropU = { uTex: { value: null }, uTime: { value: 0 }, uAspect: { value: 1.78 }, uPaneY: { value: new THREE.Vector2(-0.85, 0.925) }, uAlpha: { value: 0 }, uTint: { value: new THREE.Vector3(1, 1, 1) } };
    this.drops = new THREE.Mesh(dg, new THREE.ShaderMaterial({ vertexShader: dropVertex, fragmentShader: dropFragment, uniforms: this.dropU, transparent: true, depthTest: false, depthWrite: false }));
    this.drops.renderOrder = -13; this.drops.frustumCulled = false; this.drops.visible = false;

    // ---- the holidays: a garland under the top rail and a fir sprig over the calendar
    this.festive = festive();
    this.bulbMax = 64;
    const bn = this.bulbMax, bc = new Float32Array(bn * 8), bp = new Float32Array(bn * 4);
    for (let i = 0; i < bn; i++) bc.set([-1, -1, 1, -1, -1, 1, 1, 1], i * 8);
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bn * 12), 3));
    bg.setAttribute('aCorner', new THREE.BufferAttribute(bc, 2));
    bg.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(bn * 12), 3));
    bg.setAttribute('aPhase', new THREE.BufferAttribute(bp, 1));
    bg.setIndex(quadIndex(bn));
    this.bulbU = { uTime: { value: 0 }, uAspect: { value: 1.78 }, uSize: { value: 0.016 }, uLight: { value: new THREE.Vector3(1, 1, 1) }, uNight: { value: 0 } };
    this.bulbs = new THREE.Mesh(bg, new THREE.ShaderMaterial({
      vertexShader: bulbVertex, fragmentShader: bulbFragment, uniforms: this.bulbU, transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    this.bulbs.renderOrder = -6; this.bulbs.frustumCulled = false; this.bulbs.visible = false;
    this.wireU = { uLight: this.bulbU.uLight };
    this.wire = new THREE.Line(new THREE.BufferGeometry(), new THREE.ShaderMaterial({ vertexShader: wireVertex, fragmentShader: wireFragment, uniforms: this.wireU, transparent: true, depthTest: false, depthWrite: false }));
    this.wire.renderOrder = -6.5; this.wire.frustumCulled = false; this.wire.visible = false;
    // the bough: a strip of columns that give way when Жужик brushes past (springs), baubles on pendulums
    const nc = BOUGH_COLS, sg = new THREE.BufferGeometry(), suv = new Float32Array((nc + 1) * 4), sidx = [];
    for (let j = 0; j <= nc; j++) { suv.set([j / nc, 1, j / nc, 0], j * 4); }
    for (let j = 0; j < nc; j++) { const v = j * 2; sidx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
    sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array((nc + 1) * 6), 3));
    sg.setAttribute('uv', new THREE.BufferAttribute(suv, 2));
    sg.setIndex(sidx);
    this.sprigU = { uTex: { value: null }, uLight: this.bulbU.uLight };
    const spriteMat = (u) => new THREE.ShaderMaterial({ vertexShader: spriteVertex, fragmentShader: spriteFragment, uniforms: u, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    this.sprig = new THREE.Mesh(sg, spriteMat(this.sprigU));
    this.sprig.renderOrder = -7; this.sprig.frustumCulled = false; this.sprig.visible = false;
    this.cols = Array.from({ length: nc + 1 }, () => ({ dx: 0, dy: 0, vx: 0, vy: 0 }));
    const nb = BAUBLES.length, bgeo = new THREE.BufferGeometry(), buv = new Float32Array(nb * 8);
    BAUBLES.forEach(([, ci], i) => { const u0 = ci * 0.25, u1 = u0 + 0.25; buv.set([u0, 0, u1, 0, u0, 1, u1, 1], i * 8); });
    bgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nb * 12), 3));
    bgeo.setAttribute('uv', new THREE.BufferAttribute(buv, 2));
    bgeo.setIndex(quadIndex(nb));
    this.baubleU = { uTex: { value: null }, uLight: this.bulbU.uLight };
    this.baubles = new THREE.Mesh(bgeo, spriteMat(this.baubleU));
    this.baubles.renderOrder = -6.9; this.baubles.frustumCulled = false; this.baubles.visible = false;
    this.swing = BAUBLES.map(() => ({ a: 0, w: 0 }));
    this.bee = null;          // Жужик's position (a live Vector3 from main.js): he sets the bough swinging
    this.beePrev = null;
    this.bough = null;        // layout: { xa, xb, top, h }
    const tg = new THREE.BufferGeometry(), tn = TINSEL_MAX;
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tn * 12), 3));
    tg.setAttribute('aUv', new THREE.BufferAttribute(new Float32Array(tn * 8), 2));
    tg.setAttribute('aGrow', new THREE.BufferAttribute(new Float32Array(tn * 4), 1));
    tg.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(tn * 4), 1));
    tg.setIndex(quadIndex(tn));
    this.tinselU = { uTime: this.bulbU.uTime, uLight: this.bulbU.uLight, uNight: this.bulbU.uNight };
    this.tinsel = new THREE.Mesh(tg, new THREE.ShaderMaterial({
      vertexShader: tinselVertex, fragmentShader: tinselFragment, uniforms: this.tinselU, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    this.tinsel.renderOrder = -6.8; this.tinsel.frustumCulled = false; this.tinsel.visible = false;
    this.strands = this.festive ? loadTinsel() : [];   // [{x, len, seed, grow}]
    this.wireY = null;

    this.level = { frost: 0, mist: 0, drops: 0 };
    this.time = 0;
  }

  get meshes() { return [this.frame, this.frost, this.mist, this.drops, this.sprig, this.baubles, this.tinsel, this.wire, this.bulbs]; }

  // ---- tinsel: Жужик hangs it strand by strand (acts.js); it stays until the holidays are over
  tinselFull() { return this.strands.length >= TINSEL_MAX; }

  /** A clip-space x on the glass for the next strand: off the mullions, apart from the others; null when full. */
  pickTinselX() {
    if (!this.festive || this.tinselFull() || !this.layout) return null;
    const { mx, post } = this.layout;
    for (let i = 0; i < 40; i++) {
      const x = -1 + post + 0.06 + Math.random() * (2 - 2 * post - 0.12);
      if (mx.some((m) => Math.abs(x - m) < 0.08)) continue;
      if (this.strands.some((t) => Math.abs(x - t.x) < 0.085)) continue;
      return x;
    }
    return null;
  }

  /** Starts a strand growing down from the garland (it finishes and is saved on its own). */
  startTinsel(x) {
    if (this.tinselFull()) return;
    this.strands.push({ x, len: 0.28 + Math.random() * 0.3, seed: Math.random(), grow: 0 });
    this.layoutTinsel();
  }

  layoutTinsel() {
    if (!this.wireY) return;
    const g = this.tinsel.geometry, P = g.attributes.position.array, U = g.attributes.aUv.array;
    const G = g.attributes.aGrow.array, S = g.attributes.aSeed.array, w = 0.026;
    this.strands.forEach((t, i) => {
      const top = this.wireY(t.x) - 0.004, bot = top - t.len;
      P.set([t.x - w, top, 0, t.x + w, top, 0, t.x - w, bot, 0, t.x + w, bot, 0], i * 12);
      U.set([0, 0, 1, 0, 0, 1, 1, 1], i * 8);
      G.fill(t.grow, i * 4, i * 4 + 4); S.fill(t.seed, i * 4, i * 4 + 4);
    });
    g.setDrawRange(0, this.strands.length * 6);
    for (const a of ['position', 'aUv', 'aGrow', 'aSeed']) g.attributes[a].needsUpdate = true;
  }

  /** Where the bough is now: its columns bent by their springs (top edge held by the rail, bottom free). */
  moveBough(aspect) {
    const b = this.bough, P = this.sprig.geometry.attributes.position.array, nc = BOUGH_COLS;
    for (let j = 0; j <= nc; j++) {
      const x = b.xa + (b.xb - b.xa) * j / nc, c = this.cols[j];
      P.set([x + c.dx * 0.3 / aspect, b.top + c.dy * 0.3, 0, x + c.dx / aspect, b.top - b.h + c.dy, 0], j * 6);
    }
    this.sprig.geometry.attributes.position.needsUpdate = true;
    // baubles: each hangs from the stem at its x, swinging on its thread
    const B = this.baubles.geometry.attributes.position.array;
    BAUBLES.forEach(([bx, , L], i) => {
      const t = (bx - b.xa) / (b.xb - b.xa), j = Math.min(nc, Math.max(0, Math.round(t * nc))), c = this.cols[j];
      const px = bx * aspect + c.dx * 0.6, py = b.top - b.h * (boughStem(t * BOUGH_W) / BOUGH_H) + c.dy * 0.6;
      const a = this.swing[i].a, cs = Math.cos(a), sn = Math.sin(a), w = L * 0.4 * 0.5;
      const corner = (lx, ly) => [(px + lx * cs - ly * sn) / aspect, py + lx * sn + ly * cs, 0];
      B.set([...corner(-w, -L), ...corner(w, -L), ...corner(-w, 0), ...corner(w, 0)], i * 12);
    });
    this.baubles.geometry.attributes.position.needsUpdate = true;
  }

  /** Springs and pendulums: Жужик flying close pushes the bough his way and knocks the baubles. */
  physics(dt, aspect) {
    if (!this.bough) return;
    dt = Math.min(dt, 0.05);
    let bx = 99, by = 99, vx = 0, vy = 0;
    if (this.bee) {
      const p = this.project(this.bee, aspect);
      bx = p.x * aspect; by = p.y;
      if (this.beePrev) { vx = clampV((bx - this.beePrev[0]) / dt); vy = clampV((by - this.beePrev[1]) / dt); }
      this.beePrev = [bx, by];
    }
    const b = this.bough, nc = BOUGH_COLS, R = 0.62;
    for (let j = 0; j <= nc; j++) {
      const c = this.cols[j], x = (b.xa + (b.xb - b.xa) * j / nc) * aspect, y = b.top - b.h * 0.6;
      const d = Math.hypot(bx - x, by - y), f = d < R ? (1 - d / R) ** 2 : 0;
      c.vx += (-60 * c.dx - 5 * c.vx + 0.35 * vx * f) * dt;
      c.vy += (-60 * c.dy - 5 * c.vy + 0.35 * vy * f) * dt;
      c.dx = Math.max(-0.05, Math.min(0.05, c.dx + c.vx * dt));
      c.dy = Math.max(-0.05, Math.min(0.05, c.dy + c.vy * dt));
    }
    BAUBLES.forEach(([x0, , L], i) => {
      const s = this.swing[i], t = (x0 - b.xa) / (b.xb - b.xa), c = this.cols[Math.round(t * nc)];
      const px = x0 * aspect, py = b.top - b.h * (boughStem(t * BOUGH_W) / BOUGH_H);
      const cx = px + Math.sin(s.a) * L * BALL_AT, cy = py - Math.cos(s.a) * L * BALL_AT;
      const d = Math.hypot(bx - cx, by - cy), f = d < R * 0.8 ? 1 - d / (R * 0.8) : 0;
      // gravity, air, the bough jerking the thread, and Жужик brushing past (his speed, and a nudge away)
      s.w += (-(20 / (L * 4)) * Math.sin(s.a) - 0.9 * s.w - c.vx * 6 + vx * f * 3 + Math.sign(cx - bx) * f * 4) * dt;
      s.a = Math.max(-1.1, Math.min(1.1, s.a + s.w * dt));
    });
    this.moveBough(aspect);
  }

  /** The garland: scallops along the top rail, bulbs hanging from the wire; the sprig over the left mullion. */
  buildFestive(aspect, mx, yTop, post) {
    const x0 = -1 + post, x1 = 1 - post, n = Math.max(4, Math.round((x1 - x0) / 0.24)), w = (x1 - x0) / n, sag = 0.05;
    const wireY = (x) => { const t = (((x - x0) / w) % 1 + 1) % 1; return yTop - 0.012 - sag * Math.sin(Math.PI * t); };
    this.wireY = wireY;
    const pts = [];
    for (let i = 0; i <= n * 12; i++) { const x = x0 + (x1 - x0) * i / (n * 12); pts.push(new THREE.Vector3(x, wireY(Math.min(x, x1 - 1e-6)), 0)); }
    this.wire.geometry.setFromPoints(pts);
    const P = this.bulbs.geometry.attributes.position.array, C = this.bulbs.geometry.attributes.aColor.array, F = this.bulbs.geometry.attributes.aPhase.array;
    const r = rng(23);
    let k = 0;
    for (let s = 0; s < n && k < this.bulbMax; s++) {
      for (const t of [0.17, 0.39, 0.61, 0.83]) {
        if (k >= this.bulbMax) break;
        const x = x0 + (s + t) * w, y = wireY(x) - 0.016 * 1.1;
        const ci = k % BULB_COLORS.length;
        for (let v = 0; v < 4; v++) { P.set([x, y, 0], (k * 4 + v) * 3); C.set(BULB_COLORS[ci], (k * 4 + v) * 3); F[k * 4 + v] = ci / BULB_COLORS.length + r() * 0.15; }
        k++;
      }
    }
    this.bulbs.geometry.setDrawRange(0, k * 6);
    for (const a of ['position', 'aColor', 'aPhase']) this.bulbs.geometry.attributes[a].needsUpdate = true;
    // the bough: from just right of the logo to the right post, hanging from the top rail
    const xa = -0.72, xb = 0.97;
    this.bough = { xa, xb, top: yTop + 0.04, h: (xb - xa) * aspect * (BOUGH_H / BOUGH_W) };
    this.moveBough(aspect);
    this.layoutTinsel();
  }

  /** Clip-space x of a world point seen by the scene camera. */
  project(v, aspect) {
    this.cam.aspect = aspect; this.cam.updateProjectionMatrix(); this.cam.updateMatrixWorld();
    return v.clone().project(this.cam);
  }

  /** Rebuild the frame and glass quads for an aspect (only when it changes). */
  build(aspect) {
    this.aspect = aspect;
    const post = POST, mull = MULLION, top = TOP, sill = SILL;
    const mx = MULLION_AT.map((v) => this.project(v, aspect).x);
    const yTop = 1 - top, yBot = -1 + sill;
    this.layout = { mx, yTop, yBot, post, mull };

    // frame quads: [x0, y0, x1, y1, uv mapping, glow per corner]
    const P = this.frame.geometry.attributes.position.array, U = this.frame.geometry.attributes.uv.array, G = this.frame.geometry.attributes.aGlow.array;
    let q = 0;
    const put = (x0, y0, x1, y1, uv, glow) => {
      // corners: 0 (x0,y0) 1 (x1,y0) 2 (x0,y1) 3 (x1,y1)
      P.set([x0, y0, 0, x1, y0, 0, x0, y1, 0, x1, y1, 0], q * 12);
      U.set(uv, q * 8); G.set(glow, q * 4); q++;
    };
    // vertical strip: u across x (outer → glass), v along y; atlas left half
    const vStrip = (x0, x1, y0, y1, outerLeft, uA = 0, uB = 1, gA = 0, gB = 1) => {
      const a = uA * 0.5, b = uB * 0.5;
      const ul = outerLeft ? a : b, ur = outerLeft ? b : a, gl = outerLeft ? gA : gB, gr = outerLeft ? gB : gA;
      put(x0, y0, x1, y1, [ul, 0, ur, 0, ul, 1, ur, 1], [gl, gr, gl, gr]);
    };
    for (const m of mx) {                                   // mullions: two halves, both edges meet glass
      const h = mull * 0.5;
      vStrip(m - h, m, yBot, yTop, false, 0.5, 1, 0, 1);     // left half: its left edge is on the glass
      vStrip(m, m + h, yBot, yTop, true, 0.5, 1, 0, 1);      // right half mirrored
    }
    vStrip(-1, -1 + post, -1, 1, true);
    vStrip(1 - post, 1, -1, 1, false);
    // top rail: u across y (top = outer), v along x
    put(-1, yTop, 1, 1, [0.5, 0, 0.5, 1, 0, 0, 0, 1], [1, 1, 0, 0]);
    // sill: atlas right half, v = 1 at the glass (its top), 0 at the bottom of the screen
    put(-1, -1, 1, yBot, [0.5, 0, 1, 0, 0.5, 1, 1, 1], [0, 0, 1, 1]);
    this.frame.geometry.attributes.position.needsUpdate = true;
    this.frame.geometry.attributes.uv.needsUpdate = true;
    this.frame.geometry.attributes.aGlow.needsUpdate = true;

    // panes (inner glass rectangles)
    const panes = [[-1 + post, mx[0] - mull / 2], [mx[0] + mull / 2, mx[1] - mull / 2], [mx[1] + mull / 2, 1 - post]];
    this.panes = panes;
    // frost corners: side panes — both bottom corners + the outer top corner; centre pane — bottom corners
    const fr = [];
    const corner = (x, y, dx, dy, k = 1) => fr.push([x, y, dx * k / aspect, dy * k]);   // offset direction × size
    corner(panes[0][0], yBot, 1, 1); corner(panes[0][1], yBot, -1, 1, 0.8); corner(panes[0][0], yTop, 1, -1, 0.8);
    corner(panes[2][1], yBot, -1, 1); corner(panes[2][0], yBot, 1, 1, 0.8); corner(panes[2][1], yTop, -1, -1, 0.8);
    corner(panes[1][0], yBot, 1, 1, 0.7); corner(panes[1][1], yBot, -1, 1, 0.7);
    fillGlass(this.frostGeo, fr.map(([x, y, dx, dy]) => [x, y, dx, dy]));
    // mist: one band over the whole glass width above the sill (frame covers the mullions)
    fillGlass(this.mistGeo, [[-1, yBot, 2, 0.24]], true);
    this.dropU.uPaneY.value.set(yBot, yTop);
    this.dropU.uAspect.value = aspect;
    this.bulbU.uAspect.value = aspect;
    if (this.festive) this.buildFestive(aspect, mx, yTop, post);
  }

  /**
   * s: { aspect, night, tint[3], cloud, flash, shade, dim (act looks 0..1),
   *      rain 0..1, drizzle 0..1, frost 0..1, mist 0..1 }
   */
  update(dt, s) {
    for (const m of this.meshes) if (!this.enabled) m.visible = false;
    if (!this.enabled) return;
    if (Math.abs(s.aspect - this.aspect) > 1e-3) this.build(s.aspect);
    this.time = (this.time + dt) % 1000;
    this.frame.visible = true;
    const n = s.night, lv = this.level;

    // frame light: daylight (tinted by the hour and the clouds) → dim night with a warm room lamp
    const day = 1.05 - 0.12 * s.cloud, k = (1 - 0.85 * s.dim) * s.shade;
    const L = this.frameU.uLight.value, G = this.frameU.uGlow.value, f = s.flash;
    L.set(
      (lerp(s.tint[0] * day, 0.36, n) + f * 0.6) * k,
      (lerp(s.tint[1] * day, 0.29, n) + f * 0.65) * k,
      (lerp(s.tint[2] * day, 0.24, n) + f * 0.75) * k,
    );
    G.set(0.34 * n * k, 0.2 * n * k, 0.08 * n * k);

    // glass: ease levels (frost creeps slowly, rain comes and goes in seconds)
    this.sprig.visible = this.baubles.visible = this.wire.visible = this.bulbs.visible = this.festive;
    if (this.festive) {
      if (!this.sprigU.uTex.value) { this.sprigU.uTex.value = tex(paintBough(this.low)); this.baubleU.uTex.value = tex(paintBaubles()); }
      this.physics(dt, s.aspect);
      this.bulbU.uLight.value.copy(L);
      this.bulbU.uNight.value = n;
      this.bulbU.uTime.value = this.time;
      this.tinsel.visible = this.strands.length > 0;
      const growing = this.strands.findIndex((t) => t.grow < 1);
      if (growing >= 0) {
        const t = this.strands[growing];
        t.grow = Math.min(1, t.grow + dt / 2.2);
        this.tinsel.geometry.attributes.aGrow.array.fill(t.grow, growing * 4, growing * 4 + 4);
        this.tinsel.geometry.attributes.aGrow.needsUpdate = true;
        if (t.grow >= 1) saveTinsel(this.strands);
      }
    } else this.tinsel.visible = false;

    lv.frost = ease(lv.frost, s.frost, dt * 0.06);
    lv.mist = ease(lv.mist, s.mist, dt * 0.15);
    lv.drops = ease(lv.drops, s.rain, dt * 0.5);
    const glassTint = [lerp(1, 0.55, n) * s.shade, lerp(1, 0.6, n) * s.shade, lerp(1, 0.72, n) * s.shade];

    this.frost.visible = lv.frost > 0.01;
    if (this.frost.visible) {
      if (!this.frostU.uTex.value) this.frostU.uTex.value = tex(paintFrost());
      this.frostU.uAlpha.value = Math.min(1, lv.frost * 1.4);
      this.frostU.uSize.value = 0.25 + 0.5 * lv.frost;
      this.frostU.uTint.value.set(...glassTint);
    }
    this.mist.visible = lv.mist > 0.01;
    if (this.mist.visible) {
      if (!this.mistU.uTex.value) this.mistU.uTex.value = tex(paintMist());
      this.mistU.uAlpha.value = lv.mist;
      this.mistU.uTint.value.set(...glassTint);
    }
    this.drops.visible = lv.drops > 0.01;
    if (this.drops.visible) {
      if (!this.dropU.uTex.value) this.dropU.uTex.value = tex(paintDrop());
      const count = Math.ceil(this.dropMax * Math.min(1, 0.2 + lv.drops * (1 - 0.3 * s.drizzle)));
      this.drops.geometry.setDrawRange(0, count * 6);
      this.dropU.uTime.value = this.time;
      this.dropU.uAlpha.value = Math.min(1, 0.3 + lv.drops);
      this.dropU.uTint.value.set(glassTint[0] + f * 0.4, glassTint[1] + f * 0.4, glassTint[2] + f * 0.45);
    }
  }
}

// ------------------------------------------------------------------ geometry helpers
const lerp = (a, b, t) => a + (b - a) * t;
const clampV = (v) => Math.max(-6, Math.min(6, v));
const ease = (v, t, k) => v + (t - v) * Math.min(1, k);
function quadIndex(count) {
  const idx = new Uint16Array(count * 6);
  for (let i = 0; i < count; i++) {
    const v = i * 4, k = i * 6;
    idx[k] = v; idx[k + 1] = v + 1; idx[k + 2] = v + 2; idx[k + 3] = v + 2; idx[k + 4] = v + 1; idx[k + 5] = v + 3;
  }
  return new THREE.BufferAttribute(idx, 1);
}
function glassGeometry(count) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 12), 3));
  g.setAttribute('aAnchor', new THREE.BufferAttribute(new Float32Array(count * 8), 2));
  g.setAttribute('aOff', new THREE.BufferAttribute(new Float32Array(count * 8), 2));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 8), 2));
  g.setIndex(quadIndex(count));
  return g;
}
/**
 * quads: [anchorX, anchorY, dx, dy] — a quad from the anchor (texture corner u=0,v=0) to anchor + (dx, dy).
 * band: the uv is a plain 0..1 (mist), offsets do not flip it.
 */
function fillGlass(geo, quads, band = false) {
  const A = geo.attributes.aAnchor.array, O = geo.attributes.aOff.array, U = geo.attributes.uv.array;
  quads.forEach(([x, y, dx, dy], i) => {
    A.set([x, y, x, y, x, y, x, y], i * 8);
    O.set([0, 0, dx, 0, 0, dy, dx, dy], i * 8);
    U.set(band ? [0, 0, 1, 0, 0, 1, 1, 1] : [0, 0, 1, 0, 0, 1, 1, 1], i * 8);
  });
  geo.attributes.aAnchor.needsUpdate = true; geo.attributes.aOff.needsUpdate = true; geo.attributes.uv.needsUpdate = true;
}
