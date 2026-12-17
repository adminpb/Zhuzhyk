// Scene effects for SHUSHYK's antics and movie flashbacks: Matrix rain, hyperspace streaks, Kapitoshka rain,
// an E.T. moon, a Terminator HUD, sleepy "Z"s and a firefly to chase — plus the world behind Жужик:
// the painted meadow sky (day / night by the home's real time and sunrise / sunset) and the real home weather
// (rain, drizzle, snow, sleet, fog, clouds, wind, thunderstorms with lightning).
//
// Mali-470 rules: every effect is hidden (zero cost) until switched on; the full-screen ones are drawn in
// clip space by the vertex shader (highp there), the fragment shaders only sample or mix (mediump-safe);
// the Matrix rain collapses every dark cell to a point, so only the lit glyphs reach the rasterizer.

import * as THREE from '../../vendor/three.module.min.js';
import { WindowFrame } from './window.js';
import { Sky, kyivHour, kyivDate, sunTimes, seasonVariant, HORIZON_CLIP_Y } from './sky.js';

const behind = { transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide };

// ---------- Matrix: falling glyphs, one quad per cell
const matrixVertex = /* glsl */ `
attribute vec2 aCell;      // column, row (row 0 = top)
attribute vec2 aCorner;    // 0..1
uniform float uTime;
uniform vec2 uGrid;        // columns, rows
uniform float uLevel;
varying vec2 vUv;
varying float vB;
varying float vHead;
float h1(float n) { return fract(sin(n) * 43758.5453); }
void main() {
  float col = aCell.x, row = aCell.y;
  float speed = 0.45 + h1(col * 1.7 + 0.3) * 0.9;
  float trail = 6.0 + h1(col * 3.1) * 12.0;
  float span = uGrid.y + trail + 8.0;
  float headRow = mod(uTime * speed * 7.0 + h1(col * 7.7) * span, span) - 4.0;
  float d = headRow - row;                       // 0 at the head, grows up the trail
  float b = (d >= 0.0 && d < trail) ? 1.0 - d / trail : 0.0;
  vB = b * uLevel;
  vHead = (d >= 0.0 && d < 1.0) ? 1.0 : 0.0;
  if (vB < 0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }   // dark cell: nothing to draw
  float g = floor(h1(col * 13.1 + row * 7.3 + floor(uTime * (0.7 + h1(row * 3.0 + col) * 2.5))) * 63.99);
  vec2 cell = vec2(mod(g, 8.0), floor(g / 8.0));
  vUv = vec2((cell.x + aCorner.x) / 8.0, 1.0 - (cell.y + aCorner.y) / 8.0);
  vec2 pos = vec2((col + aCorner.x) / uGrid.x, (row + aCorner.y) / uGrid.y);
  gl_Position = vec4(pos.x * 2.0 - 1.0, 1.0 - pos.y * 2.0, 0.0, 1.0);
}
`;
const matrixFragment = /* glsl */ `
uniform sampler2D uAtlas;
varying vec2 vUv;
varying float vB;
varying float vHead;
void main() {
  float a = texture2D(uAtlas, vUv).r;
  vec3 c = mix(vec3(0.08, 0.85, 0.3), vec3(0.75, 1.0, 0.85), vHead);
  gl_FragColor = vec4(c * a * vB, 1.0);
}
`;

// ---------- hyperspace streaks (radial, accelerating)
const streakVertex = /* glsl */ `
attribute vec3 aSeed;      // angle, phase offset, speed
attribute vec2 aCorner;    // x: 0 head .. 1 tail, y: -1 .. 1 across
uniform float uPhase;
uniform float uLevel;
uniform float uWarp;       // 0 dots .. 1 long streaks
uniform float uAspect;
varying float vA;
varying float vS;
void main() {
  float ph = fract(uPhase * (0.6 + aSeed.z) + aSeed.y);
  float ang = aSeed.x * 6.2831;
  vec2 dir = vec2(cos(ang), sin(ang));
  float r = 0.04 + ph * ph * 2.2;
  float len = (0.012 + uWarp * 0.55 * ph) * aCorner.x;
  vec2 p = dir * (r - len) + vec2(-dir.y, dir.x) * aCorner.y * (0.002 + 0.006 * ph);
  p.x /= uAspect;
  vA = ph * (1.0 - aCorner.x * 0.85) * uLevel;
  vS = aCorner.y;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;
const streakFragment = /* glsl */ `
uniform vec3 uColor;
varying float vA;
varying float vS;
void main() { gl_FragColor = vec4(uColor * vA * (1.0 - vS * vS), 1.0); }
`;

// ---------- rain (weather and the Kapitoshka act): normal blending, a bluish-grey core with a light rim,
// so the streaks read over the bright day meadow AND the dark night. Drops fall along the wind slant.
const rainVertex = /* glsl */ `
attribute vec3 aSeed;      // x, phase offset, depth (0 far .. 1 near)
attribute vec2 aCorner;    // x: 0 head .. 1 tail, y: -1 .. 1 across
uniform float uPhase;      // integrated fall (speed changes never make drops jump)
uniform float uSlant;      // clip dx per clip dy
uniform float uLen;
uniform float uWidth;      // clip x
uniform float uAlpha;
varying float vA;
varying float vS;
void main() {
  float z = aSeed.z;
  float ph = fract(uPhase * (0.55 + 0.6 * z) + aSeed.y);
  vec2 d = vec2(uSlant, -1.0);
  float sx = abs(uSlant) * 1.25;
  vec2 p = vec2(mix(-1.25 - sx, 1.25 + sx, aSeed.x) - uSlant * 1.25, 1.25) + d * ph * 2.5;
  p -= d * uLen * (0.45 + 0.75 * z) * aCorner.x;
  p.x += aCorner.y * uWidth * (0.55 + 0.9 * z);
  vA = uAlpha * (0.3 + 0.7 * z) * (1.0 - aCorner.x * 0.8);
  vS = aCorner.y;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;
const rainFragment = /* glsl */ `
uniform vec3 uCore;
uniform vec3 uEdge;
varying float vA;
varying float vS;
void main() {
  float s2 = vS * vS;
  gl_FragColor = vec4(mix(uCore, uEdge, s2), vA * (1.0 - s2 * s2));
}
`;

// ---------- snow: soft round flakes (points), falling, swaying and drifting with the wind
const snowVertex = /* glsl */ `
attribute vec3 aSeed;      // x, phase, depth
uniform float uTime;
uniform float uDrift;      // integrated wind drift (clip x)
uniform float uPx;         // point-size scale for the screen height
uniform float uAlpha;
varying float vA;
void main() {
  float z = aSeed.z;
  float y = 1.12 - mod(uTime * (0.06 + 0.1 * z) + aSeed.y * 2.24, 2.24);
  float x = aSeed.x * 2.5 - 1.25 + uDrift * (0.5 + 0.9 * z)
          + sin(uTime * (0.5 + 0.9 * z) + aSeed.y * 37.0) * (0.012 + 0.022 * z);
  x = mod(x + 1.25, 2.5) - 1.25;
  gl_PointSize = (3.2 + z * z * 10.0) * uPx;
  vA = uAlpha * (0.55 + 0.45 * z);
  gl_Position = vec4(x, y, 0.0, 1.0);
}
`;
const snowFragment = /* glsl */ `
uniform vec3 uEdgeCol;
varying float vA;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float d = dot(q, q);
  vec3 c = mix(vec3(1.0), uEdgeCol, smoothstep(0.25, 0.8, d));   // faint grey rim: reads on the pale day sky
  gl_FragColor = vec4(c, vA * max(0.0, 1.0 - d * d));
}
`;

// ---------- a big full moon (E.T.)
const moonVertex = /* glsl */ `
attribute vec2 aCorner;
uniform vec3 uMoon;        // centre x, y (clip), radius (clip y)
uniform float uAspect;
varying vec2 vP;
void main() {
  vP = (aCorner * 2.0 - 1.0) * 1.35;
  vec2 p = uMoon.xy + vP * uMoon.z * vec2(1.0 / uAspect, 1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;
const moonFragment = /* glsl */ `
uniform float uLevel;
varying vec2 vP;
float crater(vec2 p, vec2 c, float r) { return 1.0 - smoothstep(r * 0.6, r, length(p - c)); }
void main() {
  float d = length(vP);
  vec3 col;
  if (d < 1.0) {
    float cr = crater(vP, vec2(-0.32, 0.28), 0.22) * 0.12 + crater(vP, vec2(0.3, -0.18), 0.3) * 0.1
             + crater(vP, vec2(0.05, 0.52), 0.14) * 0.1 + crater(vP, vec2(-0.45, -0.4), 0.18) * 0.08;
    col = vec3(1.0, 0.96, 0.84) * (0.82 + 0.18 * (1.0 - d * d) - cr) * (1.0 - smoothstep(0.985, 1.0, d));
  } else {
    float h = max(0.0, 1.0 - (d - 1.0) * 3.0);
    col = vec3(0.55, 0.6, 0.75) * h * h * 0.35;     // halo without exp()
  }
  gl_FragColor = vec4(col * uLevel, 1.0);
}
`;

// ---------- Terminator HUD: a target reticle around SHUSHYK (only that square is drawn; the corner
// brackets and the readout are static DOM — a full-screen shader cost the TV 5 fps)
const hudVertex = /* glsl */ `
attribute vec2 aCorner;
uniform vec2 uTarget;
uniform float uAspect;
varying vec2 vQ;
void main() {
  vQ = (aCorner * 2.0 - 1.0) * 0.92;                 // reticle space, isotropic
  gl_Position = vec4(uTarget + vQ * vec2(1.0 / uAspect, 1.0), 0.0, 1.0);
}
`;
const hudFragment = /* glsl */ `
uniform float uLevel;
uniform float uSpin;
varying vec2 vQ;
void main() {
  float r = length(vQ);
  vec3 col = vec3(0.0);
  float dr = min(abs(r - 0.62), abs(r - 0.7));
  if (dr < 0.02) {
    float ring = max(0.0, 1.0 - abs(r - 0.62) * 90.0) + max(0.0, 1.0 - abs(r - 0.7) * 150.0) * 0.6;
    // rotating gaps: sign of a cheap rotated coordinate instead of atan()
    vec2 d = vQ / r;
    float c = cos(uSpin), s = sin(uSpin);
    vec2 rd = vec2(d.x * c - d.y * s, d.x * s + d.y * c);
    float gaps = step(0.0, rd.x * rd.y) * 0.6 + 0.4;
    col = vec3(1.0, 0.12, 0.16) * ring * gaps;
  } else if (r > 0.72 && (abs(vQ.x) < 0.006 || abs(vQ.y) < 0.006)) {
    col = vec3(1.0, 0.12, 0.16) * 0.8;
  }
  gl_FragColor = vec4(col * uLevel, 1.0);
}
`;

function quadGrid(count, perQuad) {
  // indices for `count` quads of 4 vertices
  const idx = new (count * 4 > 65535 ? Uint32Array : Uint16Array)(count * 6);
  for (let i = 0; i < count; i++) {
    const v = i * 4, k = i * 6;
    idx[k] = v; idx[k + 1] = v + 2; idx[k + 2] = v + 1; idx[k + 3] = v + 1; idx[k + 4] = v + 2; idx[k + 5] = v + 3;
  }
  perQuad?.(idx);
  return idx;
}

function clipMesh(geo, mat, order) {
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = order;
  m.visible = false;
  return m;
}

/** 8x8 atlas of mirrored glyphs (katakana when the TV font has them, else digits and Cyrillic). */
function glyphAtlas() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  const probe = (ch) => { g.clearRect(0, 0, 64, 64); g.fillText(ch, 32, 34); return g.getImageData(0, 0, 64, 64).data.join(','); };
  g.font = 'bold 44px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
  const hasKana = probe('ｱ') !== probe('\uFFFF') && probe('ｱ') !== probe('ｲ');
  const kana = 'ｦｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ';
  const alt = 'ЖЩЮЯЄЇҐФЦШЛДБГ';
  const chars = ((hasKana ? kana : alt + alt) + '0123456789Z:+*<>=').slice(0, 64).padEnd(64, '7');
  g.clearRect(0, 0, 512, 512);
  g.fillStyle = '#000'; g.fillRect(0, 0, 512, 512);
  g.fillStyle = '#fff';
  g.shadowColor = '#fff'; g.shadowBlur = 6;
  for (let i = 0; i < 64; i++) {
    const x = (i % 8) * 64 + 32, y = Math.floor(i / 8) * 64 + 34;
    g.save(); g.translate(x, y); g.scale(-1, 1); g.fillText(chars[i], 0, 0); g.restore();   // mirrored, like the film
  }
  const t = new THREE.CanvasTexture(c);
  t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
  return t;
}


function spriteTexture(draw, size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;      // sprite materials decode it: the painted colours show as painted
  return t;
}

/** Quads (4 corners each) with one random seed per quad — shared by hyperspace and rain. */
function seededQuads(count) {
  const seed = new Float32Array(count * 12), cor = new Float32Array(count * 8);
  for (let i = 0; i < count; i++) {
    const s = [Math.random(), Math.random(), Math.random()];
    for (let k = 0; k < 4; k++) seed.set(s, i * 12 + k * 3);
    cor.set([0, -1, 0, 1, 1, -1, 1, 1], i * 8);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 12), 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
  g.setAttribute('aCorner', new THREE.BufferAttribute(cor, 2));
  g.setIndex(new THREE.BufferAttribute(quadGrid(count), 1));
  return g;
}

/** sRGB components (what the sky shader mixes in: it writes its colours straight to the screen). */
const rgb = (hex) => { const c = new THREE.Color(hex); c.convertLinearToSRGB(); return new THREE.Vector3(c.r, c.g, c.b); };
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const ease = (v, tgt, k) => v + (tgt - v) * k;

// per effect: background colour (sRGB), how much of the sky it covers, SHUSHYK theme colour, theme amount, SHUSHYK brightness
const LOOKS = {
  matrix: { bg: rgb(0x000a03), amt: 1, theme: new THREE.Color('#33ff77'), mix: 0.85, dim: 1 },
  warp: { bg: rgb(0x02030c), amt: 1, theme: null, mix: 0, dim: 1 },
  rain: { bg: rgb(0x4a5a78), amt: 0.42, theme: null, mix: 0, dim: 1 },          // a sudden shower: the meadow greys
  moon: { bg: rgb(0x03081a), amt: 1, theme: null, mix: 0, dim: 0.12 },
  terminator: { bg: rgb(0x160306), amt: 1, theme: new THREE.Color('#ff2a3a'), mix: 0.9, dim: 1 },
  dark: { bg: rgb(0x000000), amt: 1, theme: null, mix: 0, dim: 0.06 },          // the light is off: only his eyes glow
};

// sky colours (sRGB): average picture colours for the clear colour, and what clouds / fog mix in
const DAY_AVG = [0.86, 0.85, 0.78], NIGHT_AVG = [0.11, 0.19, 0.34];
const FOG = {
  dayCloud: [0.75, 0.77, 0.79], dayFog: [0.86, 0.87, 0.87], daySnow: [0.88, 0.9, 0.93],
  nightCloud: [0.16, 0.2, 0.31], nightFog: [0.3, 0.36, 0.48],
};
/**
 * Time-of-day tint keyframes (hours relative to sunrise R / sunset S): cool pink-gold dawn, a soft pale
 * morning, neutral midday, golden evening, blue-violet dusk; night is the night picture itself.
 */
function todTint(h, R, S, out) {
  const keys = [
    [R - 0.8, 1, 1, 1], [R - 0.1, 1.0, 0.82, 0.86], [R + 0.4, 1.04, 0.9, 0.8], [R + 1.6, 0.98, 0.98, 1.0],
    [(R + S) / 2, 1, 1, 1], [S - 2.0, 1.02, 0.96, 0.87], [S - 0.5, 1.05, 0.86, 0.66], [S + 0.1, 0.96, 0.74, 0.8],
    [S + 0.6, 0.76, 0.74, 0.98], [S + 1.1, 1, 1, 1],
  ].sort((a, b) => a[0] - b[0]);
  out[0] = out[1] = out[2] = 1;
  if (h <= keys[0][0] || h >= keys[keys.length - 1][0]) return out;
  for (let i = 1; i < keys.length; i++) {
    if (h <= keys[i][0]) {
      const a = keys[i - 1], b = keys[i], t = (h - a[0]) / Math.max(1e-3, b[0] - a[0]);
      for (let k = 0; k < 3; k++) out[k] = a[k + 1] + (b[k + 1] - a[k + 1]) * t;
      return out;
    }
  }
  return out;
}
const FLASH = [0.86, 0.9, 1.0];
const RAIN_COL = { dayCore: [0.34, 0.42, 0.55], dayEdge: [0.86, 0.9, 0.97], nightCore: [0.74, 0.82, 0.96], nightEdge: [0.42, 0.52, 0.72] };
const SNOW_EDGE = { day: [0.6, 0.65, 0.74], night: [0.74, 0.8, 0.9] };

// weather kind → what it does to the scene (targets; intensity 0..1 scales them)
function weatherTargets(cur = {}) {
  const k = cur.kind || 'clear', i = clamp01(cur.intensity ?? 0.5);
  let cloud = clamp01(cur.cloud ?? (k === 'clear' ? 0 : k === 'partly' ? 0.4 : 0.85));
  const t = { rain: 0, drizzle: 0, snow: 0, fog: 0, storm: 0, cloud };
  if (k === 'partly') t.cloud = Math.max(cloud, 0.3);
  else if (k === 'cloudy') t.cloud = Math.max(cloud, 0.75);
  else if (k === 'fog') { t.fog = 0.45 + 0.45 * i; t.cloud = Math.max(cloud, 0.5); }
  else if (k === 'drizzle') { t.rain = 0.3 + 0.25 * i; t.drizzle = 1; t.cloud = Math.max(cloud, 0.75); }
  else if (k === 'rain') { t.rain = 0.45 + 0.55 * i; t.cloud = Math.max(cloud, 0.85); }
  else if (k === 'snow') { t.snow = 0.35 + 0.65 * i; t.cloud = Math.max(cloud, 0.75); }
  else if (k === 'sleet') { t.rain = 0.3 + 0.2 * i; t.drizzle = 0.6; t.snow = 0.3 + 0.3 * i; t.cloud = Math.max(cloud, 0.85); }
  else if (k === 'storm') { t.rain = 0.8 + 0.2 * i; t.storm = 1; t.cloud = 1; }
  // wind: ~2 m/s → 0.1, ≥ 12 m/s → 1
  const v = Math.max(cur.wind ?? 0, (cur.gust ?? 0) * 0.7);
  t.windS = v < 2 ? v * 0.05 : clamp01(0.1 + (v - 2) * 0.09);
  // direction: meteorological "from" degrees → screen x (wind from the west blows to the right)
  t.windDir = Number.isFinite(cur.wind_dir) ? -Math.sin(cur.wind_dir * Math.PI / 180) : 0.7;
  if (Math.abs(t.windDir) < 0.25) t.windDir = t.windDir < 0 ? -0.25 : 0.25;   // head-on wind still leans a little
  return t;
}

export class Effects {
  constructor(quality) {
    const low = quality.name === 'low';
    this.low = low;
    this.level = { matrix: 0, warp: 0, rain: 0, moon: 0, terminator: 0, dark: 0, zzz: 0 };
    this.lookKeys = Object.keys(LOOKS); this.levelKeys = Object.keys(this.level);
    this.target = { ...this.level };
    this.warpAmount = 0; this.warpTarget = 0;
    this.time = 0; this.phase = 0;
    this.bg = new THREE.Color(0x141228);
    this.moonPos = new THREE.Vector3(0.38, 0.3, 0.5);   // clip x, y, radius (the E.T. act's moon)

    // ---- day / night, weather (public, read-only for others)
    this.night = 0;                       // 0 daylight .. 1 night
    this.wind = { x: 0, s: 0 };           // x: -1..1 direction × strength, s: 0..1 strength
    this.weatherKind = 'clear';
    this.onThunder = null;                // (strength 0..1) => void, ~0.6-2 s after a lightning flash
    this.clock = { hour: null, at: 0, rise: null, set: null };
    this.sunFromWeather = null;           // { rise, set } Kyiv hours from the weather snapshot
    this.sunCalc = null; this.sunCalcDay = -1;
    this.nightOverride = null;
    this.clockTick = 1e9; this.nightTarget = 0;
    this.wx = { rain: 0, drizzle: 0, snow: 0, fog: 0, storm: 0, cloud: 0, windS: 0, windDir: 0.7 };
    this.wxT = { ...this.wx };
    this.rainPhase = 0; this.snowDrift = 0;
    this.flashAge = 9; this.flash = 0; this.thunderIn = -1; this.thunderPower = 1; this.nextStrike = 6;
    this._fog = [0, 0, 0]; this._tint = [1, 1, 1];
    this.tod = [1, 1, 1]; this.morning = 0; this.sunPos = { x: -0.7, y: 0.6, vis: 0, alt: 0 };

    // ---- season (Kyiv date; snow depth unknown until the weather arrives) and the painted sky:
    // the picture needed right now first, the other ~3 s later
    const today = kyivDate();
    this.seasonIn = { month: today.month, day: today.day, doy: today.doy, snowDepth: 0 };
    this.updateClock(0, true);
    this.night = this.nightTarget;
    this.sky = new Sky(seasonVariant(today.month, 0, today.day), this.night > 0.5);
    // ---- the panoramic window we look through (frame + weather on the glass)
    this.win = new WindowFrame(low);
    this.temp = null; this.tempOverride = null; this.humidity = null;

    // Matrix
    const cols = low ? 40 : 48, rows = low ? 23 : 27, n = cols * rows;
    const cell = new Float32Array(n * 8), corner = new Float32Array(n * 8);
    for (let r = 0, i = 0; r < rows; r++) for (let c = 0; c < cols; c++, i++) {
      cell.set([c, r, c, r, c, r, c, r], i * 8);
      corner.set([0, 0, 1, 0, 0, 1, 1, 1], i * 8);
    }
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 12), 3));
    mg.setAttribute('aCell', new THREE.BufferAttribute(cell, 2));
    mg.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
    mg.setIndex(new THREE.BufferAttribute(quadGrid(n), 1));
    this.matrixU = { uTime: { value: 0 }, uGrid: { value: new THREE.Vector2(cols, rows) }, uLevel: { value: 0 }, uAtlas: { value: null } };
    this.matrix = clipMesh(mg, new THREE.ShaderMaterial({ vertexShader: matrixVertex, fragmentShader: matrixFragment, uniforms: this.matrixU, ...behind }), -20);

    // hyperspace
    this.warpU = { uPhase: { value: 0 }, uLevel: { value: 0 }, uWarp: { value: 0 }, uAspect: { value: 1.78 }, uColor: { value: new THREE.Color('#cfe6ff') } };
    this.warp = clipMesh(seededQuads(low ? 110 : 170), new THREE.ShaderMaterial({ vertexShader: streakVertex, fragmentShader: streakFragment, uniforms: this.warpU, ...behind }), -19);

    // rain (weather + the Kapitoshka act); only as many drops as the intensity needs are drawn
    const veil = { transparent: true, depthWrite: false, depthTest: false, blending: THREE.NormalBlending, side: THREE.DoubleSide };
    this.rainMax = low ? 130 : 230;
    this.rainU = {
      uPhase: { value: 0 }, uSlant: { value: 0 }, uLen: { value: 0.1 }, uWidth: { value: 0.003 }, uAlpha: { value: 0 },
      uCore: { value: new THREE.Vector3() }, uEdge: { value: new THREE.Vector3() },
    };
    this.rain = clipMesh(seededQuads(this.rainMax), new THREE.ShaderMaterial({ vertexShader: rainVertex, fragmentShader: rainFragment, uniforms: this.rainU, ...veil }), -19);

    // snow
    this.snowMax = low ? 110 : 240;
    const sseed = new Float32Array(this.snowMax * 3);
    for (let i = 0; i < sseed.length; i++) sseed[i] = Math.random();
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.snowMax * 3), 3));
    sg.setAttribute('aSeed', new THREE.BufferAttribute(sseed, 3));
    this.snowU = { uTime: { value: 0 }, uDrift: { value: 0 }, uPx: { value: 1 }, uAlpha: { value: 0 }, uEdgeCol: { value: new THREE.Vector3() } };
    this.snow = new THREE.Points(sg, new THREE.ShaderMaterial({ vertexShader: snowVertex, fragmentShader: snowFragment, uniforms: this.snowU, ...veil }));
    this.snow.frustumCulled = false; this.snow.renderOrder = -18; this.snow.visible = false;

    // moon
    const cornerGeo = () => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
      g.setAttribute('aCorner', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
      g.setIndex([0, 2, 1, 1, 2, 3]);
      return g;
    };
    this.moonU = { uMoon: { value: this.moonPos }, uAspect: { value: 1.78 }, uLevel: { value: 0 } };
    this.moon = clipMesh(cornerGeo(), new THREE.ShaderMaterial({ vertexShader: moonVertex, fragmentShader: moonFragment, uniforms: this.moonU, ...behind }), -21);

    // HUD on top of everything
    this.hudU = { uLevel: { value: 0 }, uAspect: { value: 1.78 }, uSpin: { value: 0 }, uTarget: { value: new THREE.Vector2(0, 0.1) } };
    this.hud = clipMesh(cornerGeo(), new THREE.ShaderMaterial({ vertexShader: hudVertex, fragmentShader: hudFragment, uniforms: this.hudU, ...behind }), 50);

    // sleepy Z's: warm light fill + thin dark-brown outline (normal blending: readable on day AND night)
    const zTex = spriteTexture((g, s) => {
      g.font = `bold ${s * 0.66}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
      g.shadowColor = 'rgba(255,214,120,0.7)'; g.shadowBlur = s * 0.1;
      g.lineWidth = s * 0.075; g.strokeStyle = 'rgba(84,48,16,0.95)'; g.strokeText('Z', s / 2, s / 2);
      g.shadowBlur = 0; g.fillStyle = '#fff1c4'; g.fillText('Z', s / 2, s / 2);
    });
    this.zzz = [0, 1, 2].map(() => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: zTex, transparent: true, depthWrite: false, blending: THREE.NormalBlending, opacity: 0 }));
      sp.visible = false; sp.renderOrder = 6;
      return sp;
    });

    // firefly: glowing core, an amber rim and a soft halo (normal blending: still shows on a bright sky)
    const fTex = spriteTexture((g, s) => {
      const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      gr.addColorStop(0, 'rgba(255,255,236,1)'); gr.addColorStop(0.14, 'rgba(255,240,150,1)');
      gr.addColorStop(0.24, 'rgba(246,176,48,0.9)'); gr.addColorStop(0.33, 'rgba(226,138,30,0.45)');
      gr.addColorStop(0.55, 'rgba(255,206,90,0.2)'); gr.addColorStop(1, 'rgba(255,200,80,0)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
    }, 64);
    this.firefly = new THREE.Sprite(new THREE.SpriteMaterial({ map: fTex, transparent: true, depthWrite: false, blending: THREE.NormalBlending }));
    this.firefly.visible = false; this.firefly.renderOrder = 7; this.firefly.scale.setScalar(0.4);

    this.atlasReady = false;
    this.hudEl = typeof document !== 'undefined' ? document.getElementById('hud') : null;
  }

  addTo(scene) {
    scene.add(...this.win.meshes);
    scene.add(this.sky.mesh, this.sky.sunMesh, this.moon, this.matrix, this.warp, this.rain, this.snow, this.hud, this.firefly, ...this.zzz);
  }

  on(name) { if (name in this.target) this.target[name] = 1; if (name === 'matrix' && !this.atlasReady) { this.matrixU.uAtlas.value = glyphAtlas(); this.atlasReady = true; } }
  off(name) { if (name in this.target) this.target[name] = 0; }
  allOff() {
    for (const k of Object.keys(this.target)) if (k !== 'zzz') this.target[k] = 0;
    this.warpTarget = 0; this.firefly.visible = false;
  }
  get active() { return Object.entries(this.level).some(([k, v]) => k !== 'zzz' && v > 0.01); }
  /** Build the Matrix glyph atlas ahead of time (idle moment), so the flashback starts without a hitch. */
  prepare() { if (!this.atlasReady) { this.matrixU.uAtlas.value = glyphAtlas(); this.atlasReady = true; } }
  /** 0 = dots, 1 = full hyperspace streaks */
  setWarp(x) { this.warpTarget = x; }

  // ------------------------------------------------------------ day / night
  /**
   * Real Kyiv time: hour = local hour (float); sunrise / sunset = local hours (optional — else the weather
   * snapshot's sun times, else computed for the home's place). Between calls the clock runs on by itself.
   */
  setClock({ hour, sunrise, sunset } = {}) {
    if (Number.isFinite(hour)) { this.clock.hour = ((hour % 24) + 24) % 24; this.clock.at = performance.now(); }
    if (Number.isFinite(sunrise)) this.clock.rise = sunrise;
    if (Number.isFinite(sunset)) this.clock.set = sunset;
    this.clockTick = 1e9;                  // re-evaluate on the next frame
  }
  /** Debug: force 0 (day) .. 1 (night); null returns to the real clock. */
  setNightOverride(x) { this.nightOverride = x == null ? null : clamp01(+x); this.clockTick = 1e9; }
  /**
   * Season by the real date and snow cover: month 1-12, day of month, snowDepth in metres (any may be
   * omitted — the last known / today's Kyiv date is kept). Cross-fades over ~4 s when the picture changes.
   */
  setSeason({ month, day, snowDepth } = {}) {
    const s = this.seasonIn;
    if (Number.isFinite(month)) s.month = month;
    if (Number.isFinite(day)) s.day = day;
    if (Number.isFinite(snowDepth)) s.snowDepth = Math.max(0, snowDepth);
    if (Number.isFinite(month) || Number.isFinite(day)) {
      s.doy = Math.round((Date.UTC(2025, s.month - 1, s.day) - Date.UTC(2025, 0, 0)) / 864e5);
    }
    this.sky.setVariant(seasonVariant(s.month, s.snowDepth, s.day));
  }
  /** Outside temperature °C (frost on the glass at ≤ 0 °C); null returns to the weather snapshot's. */
  setTemperature(t) { this.tempOverride = Number.isFinite(t) ? t : null; }
  /** Show / hide the window frame and the glass effects (the view outside stays). */
  setWindowVisible(on) { this.win.enabled = !!on; }
  /** The current picture: 'spring' | 'summer' | 'autumn' | 'winterBare' | 'winterPatchy' | 'winterSnow', '+f' = festive. */
  get season() { return this.sky.variant; }
  /** fn(ctx, x, y, r) paints the real moon phase on the night sky; call again (or repaintMoon) e.g. hourly. */
  setMoonPainter(fn) { this.sky.setMoonPainter(fn); }
  repaintMoon() { this.sky.repaintMoon(); }

  hourNow() {
    if (this.clock.hour == null) return kyivHour();
    return (this.clock.hour + (performance.now() - this.clock.at) / 3.6e6) % 24;
  }
  sunHours() {
    if (this.clock.rise != null && this.clock.set != null) return [this.clock.rise, this.clock.set];
    if (this.sunFromWeather) return [this.sunFromWeather.rise, this.sunFromWeather.set];
    const day = Math.floor(Date.now() / 3.6e6);           // recompute hourly
    if (day !== this.sunCalcDay) {
      this.sunCalcDay = day;
      try { const s = sunTimes(); this.sunCalc = [kyivHour(s.rise), kyivHour(s.set)]; } catch { this.sunCalc = [7.5, 17]; }
    }
    return this.sunCalc;
  }
  updateClock(dt, force) {
    this.clockTick += dt;
    if (!force && this.clockTick < 2) return;              // the sun moves slowly: every 2 s is plenty
    this.clockTick = 0;
    const h = this.hourNow(), [rise, set] = this.sunHours();
    // ~70 min transitions around civil twilight: dark until ~45 min before sunrise, bright ~25 min after;
    // dimming from ~25 min before sunset to full night ~45 min after
    this.nightTarget = h < (rise + set) / 2 ? 1 - smooth((h - (rise - 0.75)) / 1.17) : smooth((h - (set - 0.42)) / 1.17);
    todTint(h, rise, set, this.tod);
    this.morning = smooth((h - (rise - 0.5)) / 1) * (1 - smooth((h - (rise + 2)) / 1.5));
    // the sun's place: rises at the left, sets at the right, higher in summer
    const t = (h - rise) / Math.max(1, set - rise), alt = t > 0 && t < 1 ? Math.sin(Math.PI * t) : 0;
    const summer = 0.5 + 0.5 * Math.cos(2 * Math.PI * ((this.seasonIn?.doy ?? 172) - 172) / 365);
    this.sunPos.x = -0.9 + 1.8 * Math.min(1, Math.max(0, t));
    this.sunPos.y = HORIZON_CLIP_Y + alt * (0.85 + 0.35 * summer);
    this.sunPos.alt = alt; this.sunPos.vis = smooth((alt - 0.03) / 0.15);
    if (this.nightOverride != null) {                      // debug: force day / night, a plain midday look
      this.nightTarget = this.nightOverride;
      this.tod[0] = this.tod[1] = this.tod[2] = 1; this.morning = 0;
      this.sunPos.x = -0.62; this.sunPos.y = 0.62; this.sunPos.alt = 0.6; this.sunPos.vis = 1;
    }
  }

  // ------------------------------------------------------------ weather
  /** The weather snapshot ({ current: { kind, intensity, cloud, wind, gust, temp, is_day }, sun: { rise, set } }). */
  setWeather(w) {
    if (!w) return;
    if (w.current) {
      Object.assign(this.wxT, weatherTargets(w.current));
      if (Number.isFinite(w.current.snow_depth)) this.setSeason({ snowDepth: w.current.snow_depth });
      this.temp = Number.isFinite(w.current.temp) ? w.current.temp : this.temp;
      this.humidity = Number.isFinite(w.current.humidity) ? w.current.humidity : this.humidity;
      if (this.wxT.storm > 0.5 && this.wx.storm < 0.1) this.nextStrike = 4 + Math.random() * 6;
    }
    const s = w.sun;
    if (s && Number.isFinite(s.rise) && Number.isFinite(s.set)) {
      this.sunFromWeather = { rise: kyivHour(s.rise), set: kyivHour(s.set) };
      this.clockTick = 1e9;
    }
  }
  /** A lightning flash now (thunder follows via onThunder). */
  lightning(power = 0.7 + Math.random() * 0.3) {
    this.flashAge = 0; this.thunderPower = power;
    this.thunderIn = 0.6 + Math.random() * 1.4;
  }

  updateWeather(dt) {
    const w = this.wx, t = this.wxT;
    const k = Math.min(1, dt * 0.45);                       // a few seconds, never a pop
    for (const key of ['rain', 'drizzle', 'snow', 'fog', 'storm', 'cloud', 'windS']) w[key] = ease(w[key], t[key], k);
    w.windDir = ease(w.windDir, t.windDir, Math.min(1, dt * 0.2));
    // wind with slow gusty breathing
    const gust = 0.82 + 0.18 * Math.sin(this.time * 0.7) * Math.sin(this.time * 1.9 + 1.3);
    this.wind.s = clamp01(w.windS * gust);
    this.wind.x = Math.max(-1, Math.min(1, w.windDir * this.wind.s));

    // storm: lightning every 8-25 s, thunder 0.6-2 s later
    if (w.storm > 0.4) {
      this.nextStrike -= dt;
      if (this.nextStrike <= 0) { this.lightning(); this.nextStrike = 8 + Math.random() * 17; }
    }
    this.flashAge += dt;
    const a = this.flashAge;
    this.flash = a < 0.07 ? 1 : a > 0.13 && a < 0.19 ? 0.55 : 0;   // two quick flickers (~2 frames each at 30 fps)
    this.flash *= this.thunderPower;
    if (this.thunderIn > 0) {
      this.thunderIn -= dt;
      if (this.thunderIn <= 0) { try { this.onThunder?.(this.thunderPower); } catch (e) { console.warn('onThunder', e); } }
    }

    // the eased dominant kind, for others to read
    this.weatherKind = w.storm > 0.5 ? 'storm'
      : w.snow > 0.25 && w.rain > 0.2 ? 'sleet'
      : w.snow > 0.25 ? 'snow'
      : w.rain > 0.2 ? (w.drizzle > 0.5 ? 'drizzle' : 'rain')
      : w.fog > 0.3 ? 'fog'
      : w.cloud > 0.62 ? 'cloudy'
      : w.cloud > 0.25 ? 'partly' : 'clear';
  }

  /** dt, SHUSHYK's head (for the theme and the Z's), whether he sleeps, camera aspect. */
  update(dt, head, sleeping, aspect) {
    this.time = (this.time + dt) % 3600;
    for (const k of this.levelKeys) {
      const tgt = k === 'zzz' ? (sleeping ? 1 : 0) : this.target[k];
      const speed = tgt > this.level[k] ? 1.2 : 0.9;
      this.level[k] = Math.max(0, Math.min(1, this.level[k] + Math.sign(tgt - this.level[k]) * Math.min(Math.abs(tgt - this.level[k]), dt * speed)));
    }
    const L = this.level;
    this.warpAmount += (this.warpTarget - this.warpAmount) * Math.min(1, dt * 2.5);
    this.phase = (this.phase + dt * (0.25 + this.warpAmount * 1.4)) % 1000;

    this.updateClock(dt);
    this.night = ease(this.night, this.nightTarget, Math.min(1, dt * 0.6));
    if (Math.abs(this.night - this.nightTarget) < 0.001) this.night = this.nightTarget;
    head.setDaylight?.(this.night);
    this.updateWeather(dt);
    const n = this.night, w = this.wx;

    this.matrix.visible = L.matrix > 0.005;
    if (this.matrix.visible) { this.matrixU.uTime.value = this.time; this.matrixU.uLevel.value = L.matrix; }
    this.warp.visible = L.warp > 0.005;
    if (this.warp.visible) {
      const u = this.warpU;
      u.uPhase.value = this.phase; u.uLevel.value = L.warp; u.uWarp.value = this.warpAmount; u.uAspect.value = aspect;
    }

    // rain: the act's shower or the real weather, whichever is stronger
    const actRain = L.rain * 0.85, rainLv = Math.max(w.rain, actRain);
    this.rain.visible = rainLv > 0.005;
    if (this.rain.visible) {
      const u = this.rainU, d = actRain > w.rain ? 0 : w.drizzle, st = w.storm;
      const count = Math.ceil(this.rainMax * Math.min(1, 0.12 + rainLv * (1 - 0.45 * d)));
      this.rain.geometry.setDrawRange(0, count * 6);
      this.rainPhase = (this.rainPhase + dt * (lerp(1.55, 0.85, d) + st * 0.3)) % 1000;
      u.uPhase.value = this.rainPhase;
      u.uSlant.value = (this.wind.x * 0.6 + st * 0.14 * Math.sign(this.wind.x || 1)) / aspect;
      u.uLen.value = lerp(0.13, 0.05, d) + st * 0.04;
      u.uWidth.value = lerp(2.4, 1.4, d) / 640;
      u.uAlpha.value = lerp(0.52, 0.38, d) * Math.min(1, 0.3 + rainLv * 1.4);
      const c = RAIN_COL;
      u.uCore.value.set(lerp(c.dayCore[0], c.nightCore[0], n), lerp(c.dayCore[1], c.nightCore[1], n), lerp(c.dayCore[2], c.nightCore[2], n));
      u.uEdge.value.set(lerp(c.dayEdge[0], c.nightEdge[0], n), lerp(c.dayEdge[1], c.nightEdge[1], n), lerp(c.dayEdge[2], c.nightEdge[2], n));
    }
    // snow
    this.snow.visible = w.snow > 0.005;
    if (this.snow.visible) {
      const u = this.snowU;
      this.snow.geometry.setDrawRange(0, Math.ceil(this.snowMax * Math.min(1, 0.15 + w.snow)));
      this.snowDrift = (this.snowDrift + dt * this.wind.x * 0.35) % 250;
      u.uTime.value = this.time; u.uDrift.value = this.snowDrift;
      u.uPx.value = Math.max(0.6, Math.min(2, (typeof innerHeight === 'number' ? innerHeight : 720) / 720));
      u.uAlpha.value = Math.min(1, 0.25 + w.snow * 1.5);
      const e = SNOW_EDGE;
      u.uEdgeCol.value.set(lerp(e.day[0], e.night[0], n), lerp(e.day[1], e.night[1], n), lerp(e.day[2], e.night[2], n));
    }

    this.moon.visible = L.moon > 0.005;
    if (this.moon.visible) { this.moonU.uLevel.value = L.moon; this.moonU.uAspect.value = aspect; }
    this.hud.visible = L.terminator > 0.005;
    if (this.hud.visible) {
      this.hudU.uLevel.value = L.terminator; this.hudU.uAspect.value = aspect;
      this.hudU.uSpin.value = (this.hudU.uSpin.value + dt * 0.6) % 6.2832;
    }
    if (this.hudEl) this.hudEl.classList.toggle('show', this.target.terminator > 0.5);

    // ---- the sky: picture, dusk tint, clouds / fog, act look, sleep shade, lightning
    this.sky.update(dt, n);
    const su = this.sky.u;
    this.sky.setAspect(aspect);
    const wetR = w.rain, clearSky = (1 - w.cloud) * (1 - w.fog);
    const darken = w.cloud * 0.1 + wetR * 0.12 + w.storm * 0.22 + w.snow * 0.04 + w.cloud * 0.22 * n;
    const tint = this._tint, tod = this.tod, k = 0.35 + 0.65 * clearSky;   // clouds mute the dawn / dusk colours
    for (let i = 0; i < 3; i++) tint[i] = lerp(1, tod[i], k) * (1 - darken);
    tint[0] *= 1 - 0.03 * w.cloud * (1 - n); tint[2] *= 1 + 0.04 * w.cloud * (1 - n);   // overcast is cool
    su.uTint.value.set(tint[0], tint[1], tint[2]);
    // overcast / haze / fog: a dull, low-contrast veil; grey winter mornings get extra mist
    const fogAmt = Math.min(0.82, Math.max(w.fog * 0.72, w.cloud * 0.3 + wetR * 0.14 + w.snow * 0.25 + w.storm * 0.1, this.morning * w.cloud * 0.45 * (1 - n)));
    const wf = w.fog / (w.fog + w.cloud + 1e-3), fc = this._fog;
    for (let i = 0; i < 3; i++) {
      const day = lerp(lerp(FOG.dayCloud[i], FOG.dayFog[i], wf), FOG.daySnow[i], w.snow * 0.8);
      fc[i] = lerp(day, lerp(FOG.nightCloud[i], FOG.nightFog[i], wf), n) * lerp(1, lerp(1, tod[i], k), 0.5);
    }
    su.uFogCol.value.set(fc[0], fc[1], fc[2]);
    su.uFog.value = fogAmt;

    // background and SHUSHYK's theme follow the strongest effect
    let best = null, bl = 0;
    for (const k of this.lookKeys) if (L[k] > bl) { bl = L[k]; best = k; }
    let fxAmt = 0;
    const fx = su.uFxCol.value;
    if (best) {
      const look = LOOKS[best];
      fx.copy(look.bg); fxAmt = bl * look.amt;
      head.setTheme(look.theme, look.mix * bl, 1 - (1 - look.dim) * bl);
    } else head.setTheme(null, 0, 1);
    if (this.flash > 0) {                                  // lightning outshines everything for a blink
      fx.set(lerp(fxAmt > 0 ? fx.x : FLASH[0], FLASH[0], this.flash), lerp(fxAmt > 0 ? fx.y : FLASH[1], FLASH[1], this.flash), lerp(fxAmt > 0 ? fx.z : FLASH[2], FLASH[2], this.flash));
      fxAmt = Math.max(fxAmt, this.flash * 0.5);
    }
    su.uFxAmt.value = fxAmt;
    // the sun glow: only in a clear daytime sky (and not during the act looks)
    const sp = this.sunPos;
    const sunLv = sp.vis * (1 - n) * clearSky ** 2 * (1 - wetR) * (1 - w.snow * 0.8) * (1 - w.storm) * (1 - fxAmt) * (1 - 0.6 * L.zzz);
    this.sky.sunMesh.visible = sunLv > 0.03;
    if (this.sky.sunMesh.visible) {
      const low = 1 - Math.min(1, sp.alt * 1.6), sw = this.sky.sunU;
      sw.uSun.value.set(sp.x, sp.y, 0.78);
      sw.uCol.value.set(0.95 * sunLv, lerp(0.92, 0.75, low) * sunLv, lerp(0.8, 0.52, low) * sunLv);
    }
    su.uShade.value = (1 - 0.45 * L.zzz) * (1 + 0.5 * this.flash);
    head.particleUniforms.uOpacity.value *= 1 - 0.75 * Math.max(L.matrix, L.terminator, L.moon * 0.5, L.dark * 1.3);

    // ---- the window: frame light, rain on the glass, frost when it freezes, condensation when it's damp
    const temp = this.tempOverride ?? this.temp;
    const frost = temp != null && temp <= 0 ? 0.3 + 0.7 * clamp01(-temp / 10) : 0;
    const hum = this.humidity ?? 0;
    const mist = Math.min(0.85, Math.max(w.fog * 0.9, hum >= 85 ? (hum - 85) / 15 * 0.7 : 0, w.rain * 0.3, frost * 0.25));
    this.win.update(dt, {
      aspect, night: n, tint, cloud: w.cloud, flash: this.flash, shade: 1 - 0.45 * L.zzz,
      dim: best && best !== 'rain' ? bl * LOOKS[best].amt : 0,
      rain: Math.max(w.rain, L.rain * 0.85), drizzle: w.drizzle, frost, mist,
    });

    // clear colour ≈ the sky's average (only shows if the sky quad is ever missing)
    const sh = su.uShade.value;
    const c = [0, 1, 2].map((i) => lerp(lerp(lerp(DAY_AVG[i], NIGHT_AVG[i], n) * tint[i], fc[i], fogAmt), [fx.x, fx.y, fx.z][i], fxAmt) * sh);
    this.bg.setRGB(Math.min(1, c[0]), Math.min(1, c[1]), Math.min(1, c[2]), THREE.SRGBColorSpace);

    // Z's rise from above SHUSHYK's head while he sleeps
    const rp = head.root.position;
    for (let i = 0; i < this.zzz.length; i++) {
      const z = this.zzz[i];
      z.visible = L.zzz > 0.01 && head.root.visible;
      if (!z.visible) continue;
      const p = (this.time * 0.22 + i / 3) % 1;
      z.position.set(rp.x + 0.85 + p * 0.7 + Math.sin(p * 6 + i) * 0.12, rp.y + 1.2 + p * 1.6, rp.z + 0.4);
      z.scale.setScalar((0.22 + p * 0.45) * head.root.scale.x);
      z.material.opacity = Math.sin(p * Math.PI) * L.zzz * 0.9;
    }
    if (this.firefly.visible) {
      const fl = 0.34 + 0.08 * Math.sin(this.time * 23) + 0.05 * Math.sin(this.time * 7.3);
      this.firefly.scale.setScalar(fl);
    }
  }
}
