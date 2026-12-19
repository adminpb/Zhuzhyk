// Жужик (code name SHUSHYK): a small velvet bumblebee: a big round fuzzy head with huge eyes, a striped
// tummy under it, tiny black arms with mitten hands, little boots, two antennae with glowing balls and
// iridescent wings that buzz behind him.
// Everything that runs per pixel is in shaders; the CPU only moves a few joints and the antenna points.

import * as THREE from '../../vendor/three.module.min.js';
import { faceVertex, faceFragment, JELLY } from './faceShader.js';
import { festive } from '../season.js';

// velvet colours are given as they should look on screen (the shaders write them out as they are)
const raw = (hex) => new THREE.Color().setStyle(hex, THREE.LinearSRGBColorSpace);

export const PALETTE = {
  bg: 0x141228,
  cyan: new THREE.Color('#48DDF5'),     // neon look of the movie flashbacks
  blue: new THREE.Color('#368BFF'),
  violet: new THREE.Color('#9068FF'),
  red: new THREE.Color('#FF5A7A'),
  ink: new THREE.Color('#06101F'),
  honey: raw('#FFE88A'),    // velvet sheen at the rim / emotional tint at rest
  amber: raw('#FFB020'),
  body: raw('#FFC81E'),     // lit velvet: sunny yellow
  shade: raw('#F08A06'),    // the same velvet in shadow: deep orange
  stripe: raw('#1E1612'),   // black velvet bands
  line: new THREE.Color('#22140A'),     // face ink
  iris: new THREE.Color('#A0581A'),     // warm brown eyes
  leg: raw('#1C1410'),      // antenna stalks
  limb: raw('#3A2D25'),     // arms and boots: dark velvet
  limbShade: raw('#0E0A08'),
  limbSheen: raw('#8E7C6E'),
};

// ---------- shell: soft velvet lit by a baked "matcap" (the light is computed once at boot in JS into a
// small texture; the TV only looks it up: one texture fetch per pixel).
// Matcap channels are light MASKS, so emotions and flashbacks can still recolour him:
//   r = diffuse light (shade -> lit colour), g = velvet sheen at the rim, b = warm bounce light, a = soft sheen.
const shellVertex = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying vec2 vMat;
varying vec3 vP;
uniform float uLift;
${JELLY}
void main() {
  vec3 p = jelly(position, normal);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  // matcap coordinates in the vertex shader: the fragment shader reads the texture straight from a varying
  // (Mali-400 family: no dependent texture read)
  vec3 ax = normalize(vec3(vV.z, 0.0, -vV.x));
  vec3 ay = cross(vV, ax);
  vMat = vec2(dot(ax, vN), dot(ay, vN)) * 0.495 + 0.5;
  vP = position;
  gl_Position = projectionMatrix * mv;
  // uLift > 0 (the arms): same place on screen, but depth as if nearer to the camera, so the big head
  // never hides the little hands; the arm still sorts correctly against itself (the shift is monotonic)
  vec4 nearer = projectionMatrix * vec4(mv.xy, mv.z + uLift, 1.0);
  gl_Position.z = nearer.z / nearer.w * gl_Position.w;
}
`;

const shellFragment = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying vec2 vMat;
varying vec3 vP;
uniform sampler2D uMatcap;
uniform vec3 uBody;        // lit colour
uniform vec3 uShade;       // colour in shadow
uniform vec3 uRim;         // velvet sheen
uniform vec3 uWarm;
uniform float uWarmAmt;
uniform float uGlow;
uniform float uSweep;
uniform float uStripe;     // 1 = bumblebee bands (the tummy only)
uniform vec3 uStripeCol;
uniform vec4 uBands;       // three band centres (object y) + half width
uniform float uFuzz;       // furry silhouette
float band(float s, float c) { return 1.0 - smoothstep(uBands.w - 0.035, uBands.w + 0.035, abs(s - c)); }
void main() {
  vec4 m = texture2D(uMatcap, vMat);
  vec3 col = mix(uShade, uBody, m.r);
  col += uWarm * m.b * uWarmAmt * uGlow;
  if (uStripe > 0.5) {
    // velvet bands with a ragged, furry edge
    float fur = sin(vP.x * 97.0 + vP.z * 71.0) * sin(vP.z * 83.0 - vP.y * 89.0) * 0.011;
    float s = vP.y + fur;
    float b = band(s, uBands.x) + band(s, uBands.y) + band(s, uBands.z);
    col = mix(col, uStripeCol * (0.5 + 0.9 * m.r), min(b, 1.0));
  }
  // velvet: the fibres catch the light at grazing angles, so the whole silhouette glows softly
  col += uRim * m.g * 0.62 * uGlow;
  col += vec3(1.0, 0.97, 0.88) * m.a * 0.45 * min(uGlow, 1.0);
  // "magic" shimmer band down the head (tidying up by magic, waking up), off the rest of the time
  if (uSweep < 5.0) col += mix(uRim, uWarm, 0.5) * exp(-abs(vP.y - uSweep) * 14.0) * 0.6 * uGlow;
  // a soft, furry silhouette instead of jagged stairs (the TV has no MSAA)
  float f = 1.0 - max(dot(normalize(vN), normalize(vV)), 0.0);
  f += uFuzz * 0.05 * sin(vP.x * 71.0 + vP.y * 53.0) * sin(vP.y * 67.0 - vP.z * 59.0);
  gl_FragColor = vec4(col, 1.0 - smoothstep(0.8, 0.97, f));
}
`;

/** Bake the velvet lighting once: a 128x128 RGBA texture of light masks (see shellFragment). */
function makeMatcap(size = 128) {
  const data = new Uint8Array(size * size * 4);
  const norm = (x, y, z) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; };
  const key = norm(-0.5, 0.62, 0.62);             // soft window light, upper left
  const warm = norm(0.75, -0.55, 0.2);            // warm bounce from below right
  const hKey = norm(key[0], key[1], key[2] + 1);  // half vector (viewer looks along +z)
  const cl = (v) => Math.max(0, Math.min(1, v));
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let x = ((i + 0.5) / size) * 2 - 1, y = ((j + 0.5) / size) * 2 - 1;
    const r = Math.hypot(x, y);
    if (r > 0.999) { x *= 0.999 / r; y *= 0.999 / r; }
    const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    const fr = 1 - z;                               // 0 facing us, 1 at the silhouette
    const dKey = x * key[0] + y * key[1] + z * key[2];
    const dWarm = x * warm[0] + y * warm[1] + z * warm[2];
    // r: soft wrapped light (velvet never has a hard terminator), a touch darker toward the edge
    const wrap = cl((dKey + 0.5) / 1.5);
    const diffuse = cl(Math.pow(wrap, 0.9) * (1 - 0.18 * fr * fr) + 0.12);
    // g: velvet sheen: all around the silhouette, brighter on the lit side
    const rimDir = cl(0.55 + 0.45 * (x * -0.6 + y * 0.8) / Math.max(0.001, Math.hypot(x, y)));
    const sheen = cl(Math.pow(fr, 1.7) * (0.45 + 0.55 * rimDir) * 1.15);
    // b: warm bounce light at the lower right edge
    const bounce = cl(Math.pow(fr, 1.8) * Math.pow(cl(dWarm + 0.15), 1.1) * 1.3);
    // a: a broad, soft sheen toward the light (no crisp spot: it read as a pimple)
    const sk = cl(x * hKey[0] + y * hKey[1] + z * hKey[2]);
    const gloss = cl(Math.pow(sk, 7) * 0.32);
    const o = (j * size + i) * 4;
    data[o] = diffuse * 255; data[o + 1] = sheen * 255; data[o + 2] = bounce * 255; data[o + 3] = gloss * 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

// ---------- aura: additive radial glow + voice ripples, one quad behind the head
const quadVertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const auraFragment = /* glsl */ `
varying vec2 vUv;
uniform vec3 uColor;
uniform vec3 uColor2;
uniform float uLevel;
uniform float uVoice;
uniform float uPhase;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float core = exp(-r * r * 3.0);
  float ring = 0.0;
  if (uVoice > 0.02) for (int i = 0; i < 3; i++) {
    float rr = fract(uPhase + float(i) / 3.0);
    ring += exp(-abs(r - (0.32 + rr * 0.62)) * 26.0) * (1.0 - rr);
  }
  vec3 col = mix(uColor2, uColor, core) * (core * 0.5 * uLevel + ring * 0.25 * uVoice);
  col *= 1.0 - smoothstep(0.75, 1.0, r);
  gl_FragColor = vec4(col, 1.0);
}
`;
// under the floating bee: a soft shadow on the meadow by day, a warm glow at night (premultiplied "over")
const poolFragment = /* glsl */ `
varying vec2 vUv;
uniform vec3 uColor;
uniform float uLevel;
uniform float uShadow;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float a = exp(-dot(p, p) * 3.5);
  gl_FragColor = vec4(uColor * a * uLevel, a * uShadow);
}
`;

// ---------- particles: drift, swirl, twinkle and burst — all in the vertex shader
const particleVertex = /* glsl */ `
attribute vec3 aSeed;
attribute vec3 color;
uniform float uTime;
uniform float uBurst;
uniform float uSwirl;
uniform float uSize;
uniform vec2 uWind;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec3 p = position;
  float t = uTime;
  // pollen and fireflies: drift up very slowly and meander, like dust in a sunbeam; the wind carries them
  p.y = mod(p.y + t * (0.025 + aSeed.x * 0.04) + 3.25, 6.5) - 3.25;
  p.x = mod(p.x + uWind.x * (0.6 + aSeed.y) + 5.5, 11.0) - 5.5;
  p.x += sin(t * (0.18 + aSeed.y * 0.2) + aSeed.z * 6.2831) * 0.3;
  p.z += cos(t * (0.15 + aSeed.x * 0.15) + aSeed.y * 6.2831) * 0.2;
  float ang = uSwirl * (0.3 + aSeed.y * 0.5);
  float c = cos(ang), s = sin(ang);
  p.xz = mat2(c, -s, s, c) * p.xz;
  vec3 dir = normalize(p - vec3(0.0, 0.4, 0.0) + vec3(0.001));
  p += dir * uBurst * (1.0 + aSeed.z * 2.2);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float tw = 0.5 + 0.5 * sin(t * (0.5 + aSeed.y * 1.1) + aSeed.z * 6.2831);
  tw = 0.2 + 0.8 * tw * tw;   // fireflies: a slow glow-up and fade, not a nervous flicker
  vAlpha = tw * (1.0 + uBurst * 1.2);
  vColor = color;
  gl_PointSize = uSize * (0.6 + aSeed.x) * (1.0 + uBurst * 0.8) / -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;
const particleFragment = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
uniform float uOpacity;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = exp(-dot(d, d) * 18.0);
  gl_FragColor = vec4(vColor * a * vAlpha * uOpacity, 1.0);
}
`;

// ---------- antennae as camera-facing ribbons with round caps (smooth at any angle).
// The CPU rebuilds their centre lines every frame (a few dozen points); the vertex shader turns them to the camera.
const limbVertex = /* glsl */ `
attribute vec3 aTan;
attribute float aSide;
attribute float aWidth;
attribute float aCap;
attribute float aT;
attribute vec4 aColor;     // rgb + fur amount
varying float vSide;
varying float vCap;
varying float vT;
varying vec4 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 tv = normalize((modelViewMatrix * vec4(aTan, 0.0)).xyz);
  vec3 side = normalize(cross(tv, normalize(-mv.xyz)) + vec3(1e-4, 0.0, 0.0));
  mv.xyz += side * aWidth * aSide;
  vSide = aSide; vCap = aCap; vT = aT; vColor = aColor;
  gl_Position = projectionMatrix * mv;
}
`;
const limbFragment = /* glsl */ `
varying float vSide;
varying float vCap;
varying float vT;
varying vec4 vColor;
uniform float uGlow;
uniform vec3 uSheen;
void main() {
  float r2 = vSide * vSide + vCap * vCap;               // round end cap
  float a = 1.0 - smoothstep(0.72, 1.0, r2);
  // furry legs: a ragged, slightly see-through edge
  a *= 1.0 - vColor.a * smoothstep(0.45, 1.0, r2) * (0.55 + 0.45 * sin(vT * 97.0 + vSide * 2.0));
  float e = 1.0 - vSide * vSide;                        // round profile
  vec3 col = vColor.rgb * (0.55 + 0.6 * e) * uGlow;
  col += uSheen * e * e * e * e * 0.22 * (1.0 - vColor.a * 0.6);
  gl_FragColor = vec4(col * a, a);
}
`;

// ---------- wings: iridescent membranes behind him, like a soap bubble with light veins. All the flapping
// happens in the shader: a crisp wing at the current stroke position plus a motion-blur fan over the whole
// stroke (a bumblebee's wings beat ~200 times a second: on a 30 fps TV only a shimmering blur can show it).
const wingVertex = /* glsl */ `
varying vec2 vQ;
void main() { vQ = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const wingFragment = /* glsl */ `
varying vec2 vQ;
uniform float uRest;    // fold angle (down when tired or asleep)
uniform float uAmp;     // half the stroke angle
uniform float uPh;      // current stroke position -1..1
uniform float uBlur;    // 0 crisp single wing .. 1 buzzing blur
uniform float uGlow;
uniform float uShift;   // slowly drifting rainbow of the membrane
uniform float uScale;   // plane -> wing units
vec2 rot(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x + s * p.y, -s * p.x + c * p.y); }
// < 0 inside: a big rounded forewing and a smaller hindwing under it
float wing(vec2 p) {
  vec2 a = p - vec2(0.3, 0.045);
  a = vec2(a.x * 0.96 + a.y * 0.28, a.y * 0.96 - a.x * 0.28);
  float f = length(a / vec2(0.29, 0.135)) - 1.0;
  vec2 b = p - vec2(0.2, -0.085);
  b = vec2(b.x * 0.98 - b.y * 0.2, b.y * 0.98 + b.x * 0.2);
  float h = length(b / vec2(0.18, 0.085)) - 1.0;
  return min(f, h);
}
float fill(float d) { return 1.0 - smoothstep(-0.07, 0.03, d); }
void main() {
  vec2 w = vQ * uScale;
  if (dot(w, w) > 0.4) discard;
  vec2 q = rot(w, uRest + uPh * uAmp);
  float d = wing(q);
  float crisp = fill(d);
  // light veins fanning from the root, and a bright glassy rim
  float veins = (1.0 - smoothstep(0.003, 0.009, abs(q.y - q.x * 0.16 - 0.012))) * 0.8
              + (1.0 - smoothstep(0.003, 0.009, abs(q.y + q.x * 0.2 + 0.02))) * step(q.x, 0.34) * 0.8
              + (1.0 - smoothstep(0.003, 0.009, abs(q.y - q.x * 0.55 - 0.01))) * step(q.x, 0.28) * 0.6
              + (1.0 - smoothstep(0.0, 0.07, abs(d + 0.035)));
  float ink = clamp(veins, 0.0, 1.0) * crisp;
  float h = fract(q.x * 1.6 + q.y * 2.4 + uShift);
  vec3 film = 0.5 + 0.5 * cos(6.2831 * (h + vec3(0.0, 0.33, 0.67)));
  vec3 col = mix(vec3(0.93, 0.95, 1.0), film, 0.42) * uGlow;
  col = mix(col, vec3(1.0, 0.99, 0.96) * min(uGlow * 1.1, 1.2), ink * 0.75);
  float a = crisp * (0.4 + 0.5 * ink);
  if (uBlur > 0.01) {
    // the fan over the stroke; the turn points weigh more (the wing lingers there)
    float fan = fill(wing(rot(w, uRest - uAmp))) * 0.3 + fill(wing(rot(w, uRest - uAmp * 0.5))) * 0.2
              + fill(wing(rot(w, uRest))) * 0.2 + fill(wing(rot(w, uRest + uAmp * 0.5))) * 0.2
              + fill(wing(rot(w, uRest + uAmp))) * 0.3;
    a = mix(a, fan * 0.45 + a * 0.45, uBlur);
    col = mix(col, vec3(0.97, 0.97, 1.0) * uGlow, uBlur * 0.35);
  }
  gl_FragColor = vec4(col * a, a);
}
`;

const WARM = new THREE.Color('#FFB46B');
const MOTES = ['#FFD27D', '#FFF1B0', '#FFB46B', '#FFE4A0', '#FF9E5E', '#FFFFFF', '#FFC67D'].map((c) => new THREE.Color(c));
const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
const over = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
const WHITE = new THREE.Color('#ffffff');

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rnd = (a, b) => a + Math.random() * (b - a);

/** A 2nd-order spring for one number: bouncy secondary motion of the antennae. */
class Spring {
  constructor(x = 0, k = 60, z = 0.4) { this.x = x; this.v = 0; this.k = k; this.c = 2 * z * Math.sqrt(k); }
  step(target, dt) { this.v += (this.k * (target - this.x) - this.c * this.v) * dt; this.x += this.v * dt; return this.x; }
}

/** All the limb ribbons in one mesh (one draw call). spec: [{ n, widths(t), color, fur }] */
function makeLimbs(specs) {
  let verts = 0, quads = 0;
  for (const s of specs) { s.base = verts; verts += (s.n + 2) * 2; quads += s.n + 1; }
  const pos = new Float32Array(verts * 3), tan = new Float32Array(verts * 3);
  const side = new Float32Array(verts), width = new Float32Array(verts), cap = new Float32Array(verts);
  const at = new Float32Array(verts), color = new Float32Array(verts * 4);
  const idx = [];
  for (const s of specs) {
    for (let i = 0; i <= s.n + 1; i++) {
      const t = Math.min(1, i / s.n);
      for (let k = 0; k < 2; k++) {
        const v = s.base + i * 2 + k;
        side[v] = k ? 1 : -1; at[v] = t; cap[v] = i > s.n ? 1 : 0;
        width[v] = s.width(t);
        color.set([s.color.r, s.color.g, s.color.b, s.fur], v * 4);
      }
      if (i <= s.n) { const q = s.base + i * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aTan', new THREE.BufferAttribute(tan, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
  g.setAttribute('aWidth', new THREE.BufferAttribute(width, 1));
  g.setAttribute('aCap', new THREE.BufferAttribute(cap, 1));
  g.setAttribute('aT', new THREE.BufferAttribute(at, 1));
  g.setAttribute('aColor', new THREE.BufferAttribute(color, 4));
  g.setIndex(idx);
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    vertexShader: limbVertex, fragmentShader: limbFragment,
    uniforms: { uGlow: { value: 1 }, uSheen: { value: new THREE.Color('#FFE9B8') } },
    side: THREE.DoubleSide, ...over,
  }));
  mesh.frustumCulled = false;
  return mesh;
}

/** Write one ribbon's centre line (pts: n+1 Vector3) into the limb mesh, with a round cap past the end. */
function writeRibbon(mesh, spec, pts) {
  const P = mesh.geometry.attributes.position.array, T = mesh.geometry.attributes.aTan.array;
  const n = spec.n;
  let tx = 0, ty = 1, tz = 0;
  for (let i = 0; i <= n + 1; i++) {
    let x, y, z;
    if (i <= n) {
      const a = pts[Math.max(0, Math.min(i, n - 1))], b = pts[Math.max(1, Math.min(i + 1, n))];
      tx = b.x - a.x; ty = b.y - a.y; tz = b.z - a.z;
      const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
      ({ x, y, z } = pts[i]);
    } else {                                   // the cap: one ribbon width past the end
      const w = spec.width(1);
      x = pts[n].x + tx * w; y = pts[n].y + ty * w; z = pts[n].z + tz * w;
    }
    for (let k = 0; k < 2; k++) {
      const o = (spec.base + i * 2 + k) * 3;
      P[o] = x; P[o + 1] = y; P[o + 2] = z; T[o] = tx; T[o + 1] = ty; T[o + 2] = tz;
    }
  }
}


/** Bake several primitives into one geometry (one draw call): parts = [[geometry, Matrix4], ...]. */
function mergeParts(parts) {
  let nv = 0, ni = 0;
  for (const [g] of parts) { nv += g.attributes.position.count; ni += g.index.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), idx = new Uint16Array(ni);
  const v = new THREE.Vector3(), nm = new THREE.Matrix3();
  let ov = 0, oi = 0;
  for (const [g, m] of parts) {
    nm.getNormalMatrix(m);
    const P = g.attributes.position, N = g.attributes.normal, I = g.index.array;
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m); pos.set([v.x, v.y, v.z], (ov + i) * 3);
      v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); nor.set([v.x, v.y, v.z], (ov + i) * 3);
    }
    for (let i = 0; i < I.length; i++) idx[oi + i] = I[i] + ov;
    ov += P.count; oi += I.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}
const _q = new THREE.Quaternion(), _e = new THREE.Euler();
/** Placement matrix: position, rotation (radians), scale. */
function M(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
}

// ---------- arm poses: per arm [raise sideways, swing forward, elbow forward, elbow in the arm's plane]
// (radians); [left arm (screen left), right arm]. Emotions, states and gestures pick and blend these.
const REST = [0.5, 0.15, 0.45, 0.45];
const both = (p) => [...p, ...p];
const ARMS = {
  rest: both(REST),
  happy: both([0.8, 0.25, 0.6, 0.25]),
  excited: both([2.45, 0.1, 0.15, 0.35]),          // both arms up: hooray!
  surprised: both([1.3, 0.6, 1.3, 0.6]),           // hands up beside the face
  scared: both([0.45, 1.15, 2.1, 0.15]),           // hands in front of the face
  sad: both([0.1, 0.05, 0.12, 0]),
  shy: both([-0.3, 0.55, 1.1, 0]),                 // fiddles with his fingers at the tummy
  proud: both([0.8, -0.2, 0.5, -1.6]),             // hands on hips
  love: both([0.95, 0.8, 1.8, 0.9]),               // hands on the cheeks
  curious: [...REST, -0.2, 0.9, 1.9, 0],           // hand under the chin
  confused: [...REST, 2.5, 0.25, 0.3, 1.7],        // scratches his head
  thinking: [-0.1, 0.5, 1.4, 0, -0.25, 1.0, 2.0, 0],
  listen: [...REST, 2.0, 0.35, 0.3, 1.6],          // a hand to the antenna: "what was that?"
  sleep: both([0.06, 0.05, 0.08, 0]),
  bored: both([0.15, 0.05, 0.2, 0]),
  concerned: both([-0.2, 0.6, 1.3, 0]),
  dizzy: both([1.1, 0.1, 0.3, 0.2]),               // arms out for balance
  playful: [0.6, 0.25, 0.6, 0.25, 1.9, 0.3, 0.2, 1.2],
  wave: [...REST, 1.95, 0.3, 0.2, 1.25],
  shrug: both([0.7, 0.55, 1.2, -0.5]),             // palms up: "who knows"
  stretch: both([2.7, 0.1, 0.1, 0.2]),             // a big stretch
  handMouth: [...REST, -0.2, 1.0, 2.15, 0],        // giggles into his hand
  chest: [0.2, -0.5, 1.1, 0, -0.4, 0.5, 1.6, 0],   // a hand on the heart (bow)
  hug: both([-0.5, 0.7, 1.45, 0]),                 // hugs himself (cold!)
  hop: both([1.2, 0.1, 0.3, 0.4]),
  flail: both([1.6, -0.6, 0.2, 0.3]),
  catch: both([0.9, 0.95, 1.2, 0.5]),              // cupped hands held out (snowflakes, rain drops)
  sunbathe: both([1.5, -0.25, 0.3, 0.9]),          // arms open to the sun
  shelter: both([2.2, 0.55, 0.3, 1.9]),            // hands over his head (rain, thunder)
};
const EMO_ARMS = { happy: 'happy', excited: 'excited', surprised: 'surprised', scared: 'scared', sad: 'sad',
  shy: 'shy', proud: 'proud', grumpy: 'proud', love: 'love', curious: 'curious', confused: 'confused',
  sleepy: 'sleep', bored: 'bored', concerned: 'concerned', dizzy: 'dizzy', playful: 'playful' };
const GEST_ARMS = { small_wave: 'wave', shrug: 'shrug', yawn: 'stretch', stretch: 'stretch', sneeze: 'scared',
  giggle: 'handMouth', sigh: 'sad', bow: 'chest', shiver: 'hug', hop: 'hop', matrix_dodge: 'flail',
  look_tuft: 'listen', wiggle: 'excited' };
const lerp8 = (out, b, k) => { for (let i = 0; i < 8; i++) out[i] += (b[i] - out[i]) * k; };

export class ShushykHead {
  constructor(quality) {
    const seg = quality.segments;
    const low = quality.name === 'low';
    this.root = new THREE.Group();        // float height, lean
    this.rig = new THREE.Group();         // overall size, stretch along the flight
    this.size = 0.8;                      // head + tummy + boots are taller than the old gummy: fit the same frame
    this.rig.position.y = 0.12;
    this.root.add(this.rig);
    this.head = new THREE.Group();        // pitch / yaw / roll / squash
    this.head.position.set(0, 0.42, 0.05);
    this.torso = new THREE.Group();       // the tummy follows the head lazily
    this.torso.position.set(0, -0.8, -0.1);
    this.rig.add(this.torso, this.head);
    this.jelly = { value: new THREE.Vector2(0, 0) };   // shared by shell + face
    this.time = 0;
    this.night = 0;                       // 0 sunny day .. 1 night (set by the scene)
    this.weatherWind = { x: 0, s: 0 };    // real wind outside (set by the scene)

    const R = 1.0;
    const scale = new THREE.Vector3(0.97, 0.93, 0.9);
    this.baseScale = scale;
    this.R = R;
    const surface = (x, y, z) => { const l = Math.hypot(x, y, z); return new THREE.Vector3(x / l * R * scale.x, y / l * R * scale.y, z / l * R * scale.z); };

    const matcap = makeMatcap();
    const velvet = (o) => new THREE.ShaderMaterial({
      vertexShader: shellVertex, fragmentShader: shellFragment, transparent: true,
      uniforms: {
        uJelly: o.jelly || { value: new THREE.Vector2() },
        uBody: { value: o.body }, uShade: { value: o.shade }, uRim: { value: o.rim },
        uMatcap: { value: matcap }, uWarm: { value: WARM.clone() }, uWarmAmt: { value: o.warm ?? 0.3 },
        uGlow: { value: 1 }, uSweep: { value: 9 },
        uStripe: { value: o.bands ? 1 : 0 }, uStripeCol: { value: PALETTE.stripe.clone() },
        uBands: { value: o.bands || new THREE.Vector4(9, 9, 9, 0.1) }, uFuzz: { value: o.fuzz ?? 1 },
        uLift: { value: o.lift ?? 0 },
      },
    });

    // head
    this.shellMat = velvet({ jelly: this.jelly, body: PALETTE.body.clone(), shade: PALETTE.shade.clone(), rim: PALETTE.honey.clone() });
    this.shell = new THREE.Mesh(new THREE.SphereGeometry(R, seg, Math.round(seg * 0.75)), this.shellMat);
    this.shell.scale.copy(scale);
    this.shell.renderOrder = 0;
    this.head.add(this.shell);

    // tummy with three black velvet bands
    this.bodyMat = velvet({ body: PALETTE.body.clone(), shade: PALETTE.shade.clone(), rim: PALETTE.honey.clone(),
      bands: new THREE.Vector4(0.12, -0.36, -0.82, 0.135) });
    const tummy = new THREE.Mesh(new THREE.SphereGeometry(1, Math.round(seg * 0.8), Math.round(seg * 0.6)), this.bodyMat);
    tummy.scale.set(0.86, 0.82, 0.78);
    tummy.renderOrder = -0.3;              // under the head: the head's soft edge lies over it
    this.torso.add(tummy);
    this.tummy = tummy;

    // face patch
    const phiLen = 1.95, thetaStart = Math.PI * 0.26, thetaLen = Math.PI * 0.56;
    const faceGeo = new THREE.SphereGeometry(R * 1.004, seg, Math.round(seg * 0.75),
      Math.PI / 2 - phiLen / 2, phiLen, thetaStart, thetaLen);
    const w = 2 * Math.sin(phiLen / 2) * R * scale.x;
    const h = (Math.cos(thetaStart) - Math.cos(thetaStart + thetaLen)) * R * scale.y;
    // theme: recoloured for movie flashbacks (green Matrix, red Terminator): then the face glows neon again
    this.theme = { color: new THREE.Color('#33ff77'), mix: 0, dim: 1 };
    this.faceCyan = PALETTE.cyan.clone(); this.faceBlue = PALETTE.blue.clone(); this.faceViolet = PALETTE.violet.clone();
    this.faceUniforms = {
      uJelly: this.jelly,
      uFx: { value: new THREE.Vector4() },
      uFxT: { value: new THREE.Vector4() },
      uEye: { value: new THREE.Vector4(1, 1, 0, 0.12) },
      uPupil: { value: new THREE.Vector4(0, 0, 1, 0.6) },
      uBrow: { value: new THREE.Vector4(0, 0, 0, 0.35) },
      uMouth: { value: new THREE.Vector4(0, 0, 0.15, 0) },
      uMisc: { value: new THREE.Vector4(0, 0, 1, 0) },
      uMisc2: { value: new THREE.Vector4(0, 0, 0, w / h) },
      uCyan: { value: this.faceCyan }, uBlue: { value: this.faceBlue },
      uViolet: { value: this.faceViolet }, uRed: { value: PALETTE.red }, uInk: { value: PALETTE.ink },
      uLine: { value: PALETTE.line.clone() }, uIris: { value: PALETTE.iris.clone() }, uInkMix: { value: 1 },
    };
    const face = new THREE.Mesh(faceGeo, new THREE.ShaderMaterial({
      vertexShader: faceVertex, fragmentShader: faceFragment, uniforms: this.faceUniforms,
      transparent: true, depthWrite: false,
    }));
    face.scale.copy(scale);
    face.renderOrder = 2;
    this.head.add(face);

    // ----- arms and boots: dark velvet, one material
    this.limbMat = velvet({ body: PALETTE.limb.clone(), shade: PALETTE.limbShade.clone(), rim: PALETTE.limbSheen.clone(), warm: 0, fuzz: 0.6 });
    const cs = low ? 3 : 4, rs = low ? 7 : 9;
    const cap = (r, l) => new THREE.CapsuleGeometry(r, l, cs, rs);
    const ball = () => new THREE.SphereGeometry(1, low ? 9 : 12, low ? 7 : 9);
    const upperGeo = mergeParts([[cap(0.085, 0.14), M(0, -0.07, 0)]]);
    // forearm + mitten hand (palm toward the viewer, three chubby fingers and a thumb toward the body)
    const handGeo = (s) => mergeParts([
      [cap(0.08, 0.13), M(0, -0.065, 0)],
      [ball(), M(0, -0.28, 0, 0, 0, 0, 0.14, 0.15, 0.09)],
      [cap(0.047, 0.07), M(-0.078, -0.41, 0, 0, 0, -0.25)],
      [cap(0.049, 0.08), M(0, -0.43, 0)],
      [cap(0.047, 0.07), M(0.078, -0.41, 0, 0, 0, 0.25)],
      [cap(0.047, 0.06), M(-s * 0.135, -0.25, 0.02, 0, 0, -s * 0.95)],
    ]);
    // the arms share the limb colours (same uniform objects) but are drawn "lifted" in front of the head
    this.armMat = new THREE.ShaderMaterial({ vertexShader: shellVertex, fragmentShader: shellFragment, transparent: true,
      uniforms: { ...this.limbMat.uniforms, uLift: { value: 0.75 } } });
    this.arms = [-1, 1].map((s) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(s * 0.72, 0.2, 0.24);
      shoulder.rotation.order = 'ZXY';
      const upper = new THREE.Mesh(upperGeo, this.armMat);
      const elbow = new THREE.Group();
      elbow.position.y = -0.2;
      elbow.rotation.order = 'ZXY';
      const fore = new THREE.Mesh(handGeo(s), this.armMat);
      upper.renderOrder = fore.renderOrder = 2.5;   // after the head and the face
      elbow.add(fore); shoulder.add(upper, elbow); this.torso.add(shoulder);
      return { s, shoulder, elbow, sp: [0, 1, 2, 3].map((i) => new Spring(REST[i], 55, 0.55)) };
    });
    this._armT = new Float32Array(8);
    this.beat = { next: 1, t: 9, side: 1, amp: 0, both: false };
    this.armAct = { pose: null, w: 0, until: 0 };    // a pose held by an act or a weather reaction

    // little legs in boots
    const legGeo = mergeParts([
      [cap(0.09, 0.2), M(0, -0.1, 0)],
      [ball(), M(0, -0.36, 0.07, -0.15, 0, 0, 0.17, 0.14, 0.24)],
    ]);
    this.legs = [-1, 1].map((s, i) => {
      const hip = new THREE.Group();
      hip.position.set(s * 0.3, -0.6, 0.1);
      const m = new THREE.Mesh(legGeo, this.limbMat);
      m.renderOrder = -0.35;
      hip.add(m); this.torso.add(hip);
      return { s, i, hip, x: new Spring(0.2, 26, 0.3), z: new Spring(0, 26, 0.35) };
    });

    // ----- wings on his back: still small for such a round bee (bumblebees "shouldn't be able to fly")
    this._tint = new THREE.Color();   // scratch colours: no allocation per frame
    this._c2 = new THREE.Color();
    const WS = 2.6;
    const wingGeo = new THREE.PlaneGeometry(0.68, 0.9).translate(0.29, 0, 0).scale(WS, WS, 1);
    this.wings = [-1, 1].map((s) => {
      const u = {
        uRest: { value: 0 }, uAmp: { value: 0.3 }, uPh: { value: 0 }, uBlur: { value: 1 },
        uGlow: { value: 1 }, uShift: { value: Math.random() },
      };
      const mesh = new THREE.Mesh(wingGeo, new THREE.ShaderMaterial({
        vertexShader: wingVertex, fragmentShader: wingFragment, uniforms: u, side: THREE.DoubleSide, ...over,
      }));
      // basis: span out, up and a little back; the membrane faces mostly toward the viewer
      const X = new THREE.Vector3(s * 0.95, 0.42, -0.25).normalize();
      const Zt = new THREE.Vector3(s * 0.1, 0.12, 1);
      const Z = Zt.sub(X.clone().multiplyScalar(Zt.dot(X))).normalize();
      const Y = new THREE.Vector3().crossVectors(Z, X);
      mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
      mesh.position.set(s * 0.32, 0.5, -0.5);
      u.uScale = { value: 1 / WS };
      mesh.renderOrder = -0.6;                 // first: the body covers the roots
      this.torso.add(mesh);
      return { mesh, u, s, ph: Math.random() * 6.28 };
    });
    this.wingBoost = 0;                        // the "propeller" act: full power

    // ----- antennae: one ribbon mesh
    const AN = 10;
    this.antSpecs = [-1, 1].map((s) => ({ s, n: AN, color: PALETTE.leg, fur: 0, width: (t) => 0.03 - 0.009 * t }));
    this.limbs = makeLimbs(this.antSpecs);
    this.limbs.renderOrder = 3;
    this.head.add(this.limbs);
    const pts = (n) => Array.from({ length: n + 1 }, () => new THREE.Vector3());
    this.antPts = this.antSpecs.map((a) => pts(a.n));
    this.antRoot = [-1, 1].map((s) => surface(s * 0.3, 0.93, 0.2));
    // each antenna tip lags on its own spring (x sideways, y, z forward) — one of them a bit softer
    this.antTip = [0, 1].map((i) => ({ x: new Spring(0, 38 + i * 9, 0.22), y: new Spring(0, 45, 0.3), z: new Spring(0, 40 + i * 7, 0.25) }));
    this.antPerk = [new Spring(0, 30, 0.45), new Spring(0, 34, 0.45)];
    this.twitch = { next: rnd(2, 5), side: 0, v: 0 };
    this._v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

    // glowing antenna balls
    const ballGeo = new THREE.SphereGeometry(1, low ? 12 : 16, low ? 9 : 12);
    this.tipMat = velvet({ body: raw('#FFDA30'), shade: raw('#F5A000'), rim: raw('#FFF6B0'), warm: 0.5, fuzz: 0 });
    this.tips = [0, 1].map(() => { const m = new THREE.Mesh(ballGeo, this.tipMat); m.scale.setScalar(0.11); m.renderOrder = 3.5; this.head.add(m); return m; });
    const glowTex = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d'); const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, 'rgba(255,240,170,1)'); gr.addColorStop(0.35, 'rgba(255,200,80,0.35)'); gr.addColorStop(1, 'rgba(255,170,40,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
      const t = new THREE.CanvasTexture(c); t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; return t;
    })();
    this.tipGlowMat = new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.3 });
    this.tipGlow = this.tips.map((t) => { const sp = new THREE.Sprite(this.tipGlowMat); sp.scale.setScalar(4.2); sp.renderOrder = 3.6; t.add(sp); return sp; });

    // the winter holidays: a red Santa hat on his crown (the antennae poke through it), the tip flopping over
    this.hat = null;
    if (festive()) {
      const hs = low ? 14 : 22;
      const red = velvet({ body: raw('#D3242B'), shade: raw('#7E0E14'), rim: raw('#FF9A9A'), warm: 0.2, fuzz: 0.6 });
      const fur = velvet({ body: raw('#FFFFFF'), shade: raw('#C3CAD6'), rim: raw('#FFFFFF'), warm: 0.15, fuzz: 2 });
      const hat = new THREE.Group();
      const prof = [];
      for (let i = 0; i <= 12; i++) { const t = i / 12; prof.push(new THREE.Vector2(0.58 * (1 - t) ** 1.15 + 0.03, t * 0.95)); }
      const cone = new THREE.LatheGeometry(prof, hs);
      const P = cone.attributes.position;
      for (let i = 0; i < P.count; i++) {        // the upper half flops over to one side and a little down
        const y = P.getY(i), t = y / 0.95;
        P.setX(i, P.getX(i) + t * t * 0.55);
        P.setY(i, y - t * t * t * 0.25);
      }
      cone.computeVertexNormals();
      hat.add(new THREE.Mesh(cone, red));
      const brim = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.13, low ? 8 : 12, hs * 2), fur);
      brim.rotation.x = Math.PI / 2;
      hat.add(brim);
      const pom = new THREE.Mesh(ball(), fur);
      pom.scale.setScalar(0.16); pom.position.set(0.61, 0.72, 0);
      hat.add(pom);
      // on the crown, tilted back and a little to one side
      const up = new THREE.Vector3(-0.18, 1, -0.32).normalize();
      hat.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
      hat.position.copy(up).multiplyScalar(0.7);
      hat.scale.setScalar(1.12);
      hat.traverse((m) => { m.renderOrder = 1; });
      this.head.add(hat);
      this.hat = hat;
    }
    // the old tuft API now drives the antennae: flop = one antenna droops over his eyes,
    // style: -1 tangled into springs, 0 their usual selves, 1 neatly swept back; wind; "propeller" = wings
    this.tuftFlop = { x: 0, v: 0, target: 0 };
    this.tuftStyle = { x: 0, v: 0, target: 0 };
    this.wind = { x: 0, s: 0 };          // a gust in an act: direction (-1..1) and strength (0..1)
    this.tuftSpin = { a: 0, speed: 0 };

    // aura behind
    this.auraUniforms = {
      uColor: { value: PALETTE.honey.clone() }, uColor2: { value: WARM.clone() },
      uLevel: { value: 0.8 }, uVoice: { value: 0 }, uPhase: { value: 0 },
    };
    this.aura = new THREE.Mesh(new THREE.PlaneGeometry(6, 6),
      new THREE.ShaderMaterial({ vertexShader: quadVertex, fragmentShader: auraFragment, uniforms: this.auraUniforms, ...additive }));
    this.aura.position.set(0, -0.05, -2.2);
    this.aura.renderOrder = -1;
    this.root.add(this.aura);

    // shadow / glow on the floor (stays on the floor: not in root)
    this.poolUniforms = { uColor: { value: WARM.clone() }, uLevel: { value: 0.5 }, uShadow: { value: 0 } };
    this.pool = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.1),
      new THREE.ShaderMaterial({ vertexShader: quadVertex, fragmentShader: poolFragment, uniforms: this.poolUniforms, ...over }));
    this.pool.position.set(0, -2.25, 0);
    this.pool.rotation.x = -Math.PI / 2.6;
    this.pool.renderOrder = -2;

    // particles: pollen by day, fireflies at night
    const n = quality.particles;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), seed = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos.set([(Math.random() - 0.5) * 11, (Math.random() - 0.5) * 6.5, (Math.random() - 0.5) * 5 - 1.5], i * 3);
      const c = MOTES[i % MOTES.length];
      col.set([c.r, c.g, c.b], i * 3);
      seed.set([Math.random(), Math.random(), Math.random()], i * 3);
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    pg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    pg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
    this.particleUniforms = {
      uTime: { value: 0 }, uBurst: { value: 0 }, uSwirl: { value: 0 },
      uSize: { value: 70 * quality.pixelRatio }, uOpacity: { value: 0.6 }, uWind: { value: new THREE.Vector2() },
    };
    this.particles = new THREE.Points(pg, new THREE.ShaderMaterial({
      vertexShader: particleVertex, fragmentShader: particleFragment, uniforms: this.particleUniforms, ...additive,
    }));
    this.particles.frustumCulled = false;
    this.burst = 0; this.burstVel = 0; this.swirl = 0; this.windDrift = 0;
    this.sweepT = 3;
  }

  addTo(scene) {
    scene.add(this.root, this.pool, this.particles);
  }

  /** Sparkle burst outward from the head (happy / surprised moments). */
  sparkle(strength = 1) { this.burstVel += 2.2 * strength; }

  /** One antenna flops down over his eyes; blowTuft() sends it springing back up. */
  flopTuft() { this.tuftFlop.target = 1; }
  blowTuft() { this.tuftFlop.target = 0; this.tuftFlop.v -= 7; }

  /** Shimmer band down the head. */
  sweep() { this.sweepT = 0; }

  /** Antennae: -1 tangled into springs, 0 usual, 1 neatly swept back. */
  styleTuft(x) { this.tuftStyle.target = x; this.tuftStyle.v += (x - this.tuftStyle.x) * 4; }
  /** A gust on the antennae: direction -1..1 (where it blows to), strength 0..1. */
  setWind(x, s) { this.wind.x = x; this.wind.s = s; }
  /** Wings at full power (the old "propeller": speed 0 = normal, 16 = take-off). */
  spinTuft(speed) { this.tuftSpin.speed = speed; }
  /** Back to everyday antennae (an act was cut short): no flop, no styling, no wind, normal wings, free arms. */
  resetTuft() { this.tuftFlop.target = 0; this.styleTuft(0); this.setWind(0, 0); this.spinTuft(0); this.armPose(null); }

  /** Hold an arm pose for a while (acts, weather reactions): see ARMS; null lets go. */
  armPose(name, seconds = 3) {
    if (!name || !ARMS[name]) { this.armAct.pose = null; return; }
    this.armAct.pose = name; this.armAct.until = this.time + seconds;
  }
  /** Wave hello. */
  wave(seconds = 2.2) { this.armPose('wave', seconds); }
  get armPoses() { return Object.keys(ARMS); }

  /** After a jump to a new place: the antennae start at rest instead of whipping across the screen. */
  resetTrail() {
    for (const t of this.antTip) for (const k of ['x', 'y', 'z']) { t[k].x = 0; t[k].v = 0; }
  }

  /** 0 = sunny day, 1 = night: shadow on the meadow by day, a warm glow under him at night. */
  setDaylight(night) { this.night = clamp(night, 0, 1); }
  /** Real wind outside: direction -1..1, strength 0..1. */
  setWeatherWind(x, s) { this.weatherWind.x = x; this.weatherWind.s = clamp(s, 0, 1); }

  /** Recolour for a flashback: colour, how much (0..1), brightness (1 normal, low = silhouette). */
  setTheme(color, mix, dim) { if (color) this.theme.color.copy(color); this.theme.mix = mix; this.theme.dim = dim; }

  /** Antennae: a rod that bends along its length (a gentle arc, a droop, a spring-like curl), plus a lagging tip. */
  updateAntennae(v, fx, st, dt) {
    const t = this.time;
    const [D0, B, p, d, tmp] = this._v;
    const tf = this.tuftFlop, sty = this.tuftStyle;
    const combed = Math.max(0, sty.x), tangled = Math.max(0, -sty.x);
    // occasional twitch: they sense the room; more often while listening, with the voice
    const tw = this.twitch;
    tw.next -= dt * (1 + fx.listen * 2 + fx.voice * 3);
    if (tw.next <= 0) { tw.next = rnd(2.5, 7); tw.side = Math.random() < 0.5 ? 0 : 1; this.antTip[tw.side].z.v += rnd(1.2, 2.2); this.antTip[tw.side].x.v += rnd(-1, 1); }
    const svx = st ? st.vx : 0, svy = st ? st.vy : 0;
    const w = this.wind, ww = this.weatherWind;
    const gust = w.s * (0.75 + 0.25 * Math.sin(t * 23) + 0.15 * Math.sin(t * 37));
    const breeze = ww.s * (0.6 + 0.4 * Math.sin(t * 1.3) * Math.sin(t * 0.7 + 1));
    const flutter = Math.sin(t * 19) * (gust * 0.12 + ww.s * 0.03);
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, spec = this.antSpecs[i];
      // perk: emotion + listening; confusion bends one down and the other up
      const asym = fx.asym * (i ? -0.55 : 0.4);
      const perk = clamp(this.antPerk[i].step(fx.perk + asym, dt), -1.2, 1.2);
      const up = Math.max(0, perk), down = Math.max(0, -perk);
      const flop = i ? clamp(tf.x, -0.3, 1.3) : 0;
      // base direction: up, splayed out, a little forward (more when listening: toward whoever speaks)
      D0.set(s * (0.42 + 0.4 * down - 0.14 * up), 1 - 0.3 * down, 0.12 + 0.2 * up + 0.3 * fx.listen);
      D0.lerp(tmp.set(s * 0.22, 1, -0.45), combed * 0.8).lerp(tmp.set(s * 0.1, 0.5, 1), flop * 0.85).normalize();
      // bend plane: outward and a little forward; swept back when combed, forward-down when flopped
      B.set(s, -0.15, 0.3 + 0.3 * up).lerp(tmp.set(s * 0.3, 0, -1), combed * 0.8).lerp(tmp.set(0, -1, 0.5), flop * 0.9);
      B.addScaledVector(D0, -B.dot(D0)).normalize();
      const k0 = 1.25 + 2.4 * down - 0.85 * up + 1.2 * combed + 2.6 * flop;
      // lagging tip: head moves and turns, flight, gusts and the breeze outside
      const tip = this.antTip[i];
      const tx = clamp(-v.headRoll * 1.1 - v.headYaw * 0.5 - svx * 0.05 + w.x * gust * 0.5 + ww.x * breeze * 0.18, -0.6, 0.6) + flutter;
      const ty = clamp(-fx.squashVel * 0.04 - svy * 0.03, -0.3, 0.3);
      const tz = clamp(-v.headPitch * 0.6 - Math.abs(svx) * 0.02, -0.5, 0.5);
      const ox = tip.x.step(tx, dt), oy = tip.y.step(ty, dt), oz = tip.z.step(tz, dt);
      const L = 0.8 * (1 - 0.12 * tangled), n = spec.n, ds = L / n;
      const P = this.antPts[i];
      P[0].copy(this.antRoot[i]);
      p.copy(this.antRoot[i]);
      let th = 0;
      for (let j = 1; j <= n; j++) {
        const u = j / n;
        th += (k0 + tangled * 13 * u * u) * ds;          // tangled: curls into a little spring at the end
        d.copy(D0).multiplyScalar(Math.cos(th)).addScaledVector(B, Math.sin(th));
        p.addScaledVector(d, ds);
        const u2 = u * u;
        P[j].set(p.x + ox * u2, p.y + oy * u2, p.z + oz * u2);
      }
      writeRibbon(this.limbs, spec, P);
      this.tips[i].position.copy(P[n]);
    }
  }

  /** Wings: a gentle flutter when calm, a buzzing blur when lively or flying; folded down in his sleep. */
  updateWings(fx, st, g, dt) {
    const speed = st ? Math.hypot(st.vx, st.vy) : 0;
    const boost = Math.min(2, this.tuftSpin.speed / 8);
    const buzz = clamp(fx.energy * 0.75 + speed * 0.08 + boost + this.weatherWind.s * 0.2, 0, 2.6);
    const blur = clamp((buzz - 0.25) / 0.45, 0, 1);
    const hz = 2.5 + 44 * blur;                       // fast enough to alias into a shimmer on a 30 fps TV
    for (const wg of this.wings) {
      wg.ph = (wg.ph + dt * hz * 6.2832 * (1 + 0.07 * wg.s)) % 6.2832;
      const u = wg.u;
      u.uAmp.value = 0.18 + 0.2 * Math.min(buzz, 1.6);
      u.uPh.value = Math.sin(wg.ph);
      u.uBlur.value = blur;
      u.uRest.value = -0.5 * fx.sleep + 0.12 * boost - 0.15 * Math.max(0, 0.8 - fx.energy);
      u.uGlow.value = 0.85 + 0.25 * g;
      u.uShift.value = (u.uShift.value + dt * 0.03) % 1;
    }
  }

  /** Arms: a pose from his emotion / state / current gesture / an act, plus talking hands and a little life. */
  updateArms(v, fx, st, dt) {
    const t = this.time, T = this._armT;
    T.set(ARMS.rest);
    const emo = EMO_ARMS[fx.emotion];
    if (emo) lerp8(T, ARMS[emo], 1);
    if (fx.thinking > 0.01) lerp8(T, ARMS.thinking, fx.thinking);
    if (fx.listen > 0.01) lerp8(T, ARMS.listen, fx.listen * 0.85);
    if (fx.sleep > 0.01) lerp8(T, ARMS.sleep, fx.sleep);
    // a gesture of the face controller moves the arms too (rise fast, hold, let go)
    const gName = GEST_ARMS[fx.gesture];
    let busy = 0;
    if (gName) {
      const gt = fx.gestureT;
      busy = Math.min(1, gt / 0.18, (1 - gt) / 0.25);
      lerp8(T, ARMS[gName], busy);
    }
    // an act or a weather reaction holds a pose
    const act = this.armAct;
    const want = act.pose && t < act.until ? 1 : 0;
    act.w += (want - act.w) * Math.min(1, dt * 6);
    if (act.w > 0.01 && act.pose) { lerp8(T, ARMS[act.pose], act.w); busy = Math.max(busy, act.w); }
    if (act.w < 0.01 && !want) act.pose = null;
    // life on top of the pose
    const waving = (gName === 'wave' ? 1 : 0) * busy + (act.pose === 'wave' ? act.w : 0);
    T[7] += Math.sin(t * 10) * 0.45 * Math.min(1, waving);                       // hello!
    if (fx.emotion === 'confused') T[7] += Math.sin(t * 15) * 0.12;             // scratch scratch
    if (fx.emotion === 'excited') { const p = Math.sin(t * 8) * 0.22; T[0] += p; T[4] -= p; }
    if (fx.emotion === 'dizzy') { T[0] += Math.sin(t * 3) * 0.3; T[4] += Math.sin(t * 3 + 2) * 0.3; }
    if (fx.emotion === 'shy') { T[3] += Math.sin(t * 6) * 0.08; T[7] -= Math.sin(t * 6) * 0.08; }
    if (act.pose === 'catch') { T[1] += Math.sin(t * 2.2) * 0.12; T[5] += Math.sin(t * 2.2) * 0.12; }
    const br = fx.breath * 0.05;
    T[0] += br; T[4] += br;
    // talking hands: a beat now and then while he speaks
    const b = this.beat;
    b.next -= dt; b.t += dt;
    if (fx.voice > 0.08 && busy < 0.3 && fx.sleep < 0.3 && fx.thinking < 0.5 && b.next <= 0) {
      b.next = rnd(0.7, 1.7); b.t = 0; b.side = Math.random() < 0.5 ? 0 : 1; b.amp = rnd(0.5, 1); b.both = Math.random() < 0.25;
    }
    const env = b.t < 0.22 ? b.t / 0.22 : Math.max(0, 1 - (b.t - 0.22) / 0.65);
    if (env > 0) for (let side = 0; side < 2; side++) {
      const a = (side === b.side ? 1 : b.both ? 0.6 : 0) * b.amp * env * (1 - busy);
      if (!a) continue;
      const o = side * 4;
      T[o] += 0.35 * a; T[o + 1] += 0.45 * a; T[o + 2] += 0.6 * a; T[o + 3] += 0.3 * a;
    }
    for (const arm of this.arms) {
      const o = arm.s < 0 ? 0 : 4, sp = arm.sp;
      const sz = sp[0].step(T[o], dt), sx = sp[1].step(T[o + 1], dt), ex = sp[2].step(T[o + 2], dt), ez = sp[3].step(T[o + 3], dt);
      arm.shoulder.rotation.set(-sx, 0, arm.s * sz);
      arm.elbow.rotation.set(-ex, 0, arm.s * ez);
    }
  }

  /** Legs: dangle lazily, trail behind when he flies up, paddle when he is excited, hang still in his sleep. */
  updateLegs(fx, st, dt) {
    const t = this.time;
    const vy = st ? st.vy : 0, vx = st ? st.vx : 0;
    const kick = Math.max(0, fx.energy - 1.1) * 0.5;
    const awake = 1 - 0.7 * fx.sleep;
    for (const leg of this.legs) {
      const base = leg.i ? 0.3 : 0.05;                            // one boot a little forward, like in flight
      const dangle = 0.1 * Math.sin(t * 1.7 + leg.i * 1.9);
      const paddle = kick * Math.sin(t * 8 + leg.i * Math.PI);
      const trail = clamp(-vy * 0.06 - Math.abs(vx) * 0.02, -0.5, 0.5);
      const x = leg.x.step((base + dangle + paddle + trail) * awake, dt);
      const z = leg.z.step(leg.s * (0.1 + kick * 0.15) - vx * 0.02, dt);
      leg.hip.rotation.set(-x, 0, z);
    }
  }

  apply(v, fx, dt, st = null) {
    this.time += dt;
    const u = this.faceUniforms;
    u.uEye.value.set(v.eyeOpenL * fx.blink, v.eyeOpenR * fx.blink * fx.winkR, v.lidTilt, v.lidLower);
    u.uPupil.value.set(v.pupilX, v.pupilY, v.pupilSize, v.sparkle);
    u.uBrow.value.set(v.browL, v.browR, v.browInner, v.browArch);
    u.uMouth.value.set(Math.max(0, v.mouthOpen), v.mouthWide, v.mouthSmile, Math.max(0, v.mouthRound));
    u.uMisc.value.set(v.mouthAsym, Math.max(0, v.cheek), v.glow, Math.max(0, v.tintViolet));
    u.uMisc2.value.x = Math.max(0, v.tintRed);
    u.uMisc2.value.y = Math.max(0, v.eyeCross);
    u.uMisc2.value.z = fx.forehead;
    u.uFx.value.set(Math.max(0, v.hearts), Math.max(0, v.tears), Math.max(0, v.dizzy), Math.max(0, v.sweat));
    if (v.hearts > 0.01 || v.tears > 0.01 || v.dizzy > 0.01 || v.sweat > 0.01) {
      const t = this.time;
      u.uFxT.value.set(Math.sin(t * 7), (t * 0.42) % 1, (t * 7) % 6.2832, (t * 0.3) % 1);
    }

    // squash & stretch with volume preservation (the tummy follows at half strength)
    const sy = Math.max(0.6, 1 + v.squash);
    const sxz = 1 / Math.sqrt(sy);
    this.head.scale.set(sxz, sy, sxz);
    this.torso.scale.set(1 + (sxz - 1) * 0.5, 1 + (sy - 1) * 0.5, 1 + (sxz - 1) * 0.5);
    // the stage moves him around the screen; flying fast stretches him along the motion
    const sx = st ? st.stretchX : 0, sv = st ? st.stretchY : 0;
    this.rig.scale.set(this.size * (1 + sx - sv * 0.4), this.size * (1 + sv - sx * 0.4), this.size);
    this.head.rotation.set(v.headPitch, v.headYaw + (st ? st.spin : 0), v.headRoll);
    // the tummy turns lazily after the head
    this.torso.rotation.set(0.08 + v.headPitch * 0.25, v.headYaw * 0.4 + (st ? st.spin : 0), v.headRoll * 0.45);
    this.root.position.set(st ? st.x : 0, v.hover + fx.breath * 0.03 + (st ? st.y : 0), v.lean * 0.6 + (st ? st.z : 0));
    const sc = st ? st.scale : 1;
    this.root.scale.setScalar(Math.max(0.001, sc));
    this.root.rotation.z = st ? st.bank : 0;
    // a strong wind outside pushes him aside a little, in gusts (he leans into it)
    const ww = this.weatherWind;
    if (ww.s > 0.3) {
      const t = this.time, gust = (ww.s - 0.3) * ww.x * (0.55 + 0.45 * Math.sin(t * 0.9) * Math.sin(t * 1.7 + 1));
      this.root.position.x += gust * 0.6;
      this.root.rotation.z -= gust * 0.15;
    }
    this.root.visible = sc > 0.01;

    // jelly wobble amplitude follows how hard the squash spring is moving
    const wob = Math.min(0.03, Math.abs(fx.squashVel) * 0.01 + 0.003);
    this.jelly.value.set((this.jelly.value.x + dt * 7.0) % 62.83, this.jelly.value.y + (wob - this.jelly.value.y) * Math.min(1, dt * 10));

    // colours
    const th = this.theme;
    const g = v.glow * th.dim;
    const tint = this._tint.copy(PALETTE.honey).lerp(PALETTE.violet, Math.min(1, v.tintViolet)).lerp(PALETTE.red, Math.min(1, v.tintRed));
    if (th.mix > 0.001) tint.lerp(th.color, th.mix);
    this.faceCyan.copy(PALETTE.cyan).lerp(th.color, th.mix);
    this.faceBlue.copy(PALETTE.blue).lerp(th.color, th.mix * 0.8);
    this.faceViolet.copy(PALETTE.violet).lerp(th.color, th.mix * 0.7);
    u.uMisc.value.z = v.glow * (0.4 + 0.6 * th.dim);   // eyes keep shining in a silhouette
    u.uInkMix.value = 1 - th.mix;                      // neon face lines only in a recoloured flashback
    const lit = 0.1 + 0.9 * th.dim;                    // lights off: a dark silhouette with shining eyes
    const flash = this._c2.copy(th.color).multiplyScalar(0.22);
    this.sweepT += dt;
    for (const mat of [this.shellMat, this.bodyMat]) {
      const su = mat.uniforms;
      su.uGlow.value = g;
      su.uRim.value.copy(tint);
      su.uBody.value.copy(PALETTE.body).lerp(flash, th.mix).multiplyScalar(lit);
      su.uShade.value.copy(PALETTE.shade).lerp(flash, th.mix).multiplyScalar(lit * (1 - 0.4 * th.mix));
      su.uStripeCol.value.copy(PALETTE.stripe).multiplyScalar(lit);
      // golden accents fade out in a flashback recolour (green Matrix, red Terminator) and in anger
      su.uWarmAmt.value = 0.3 * (1 - th.mix) * (1 - 0.7 * Math.min(1, v.tintRed));
      su.uSweep.value = this.sweepT < 1.2 ? 1.6 - this.sweepT * 3.0 : 9;
    }
    this.bodyMat.uniforms.uSweep.value = 9;
    const lu = this.limbMat.uniforms;
    lu.uGlow.value = g;
    lu.uBody.value.copy(PALETTE.limb).multiplyScalar(lit);
    lu.uShade.value.copy(PALETTE.limbShade).multiplyScalar(lit);
    lu.uRim.value.copy(PALETTE.limbSheen).lerp(th.color, th.mix * 0.6);

    // antenna balls glow while he listens or thinks (they are his ears), and shine through the dark
    const tu = this.tipMat.uniforms;
    tu.uGlow.value = (0.95 + fx.forehead * 0.7 + fx.voice * 0.2) * (0.5 + 0.5 * th.dim);
    tu.uRim.value.copy(tint).lerp(WHITE, 0.4);
    this.tipGlowMat.opacity = (0.12 + 0.55 * Math.min(1, fx.forehead) + 0.2 * this.night) * (0.6 + 0.4 * (1 - th.mix));
    this.limbs.material.uniforms.uGlow.value = 0.6 + 0.4 * lit;

    // antennae
    const tf = this.tuftFlop;
    tf.v += (55 * (tf.target - tf.x) - 2 * 0.3 * Math.sqrt(55) * tf.v) * dt;   // bouncy
    tf.x += tf.v * dt;
    const sty = this.tuftStyle;
    sty.v += (30 * (sty.target - sty.x) - 2 * 0.35 * Math.sqrt(30) * sty.v) * dt;
    sty.x += sty.v * dt;
    const ldt = Math.min(dt, 0.05);
    this.updateAntennae(v, fx, st, ldt);
    this.limbs.geometry.attributes.position.needsUpdate = true;
    this.limbs.geometry.attributes.aTan.needsUpdate = true;
    this.updateArms(v, fx, st, ldt);
    this.updateLegs(fx, st, ldt);
    this.updateWings(fx, st, g, dt);
    for (const wg of this.wings) wg.u.uGlow.value *= 0.4 + 0.6 * lit;

    // aura: a cosy glow around him, mostly at night (on a sunny day it would only wash the picture out)
    const nt = this.night;
    const au = this.auraUniforms;
    au.uColor.value.copy(tint);
    au.uColor2.value.copy(PALETTE.amber).lerp(WARM, 0.5).lerp(th.color, th.mix);
    au.uLevel.value = (0.45 + 0.45 * g) * (0.3 + 0.7 * Math.max(nt, th.mix));
    // ripples only while he listens: softer while he waits for his name, livelier with the voice he hears
    au.uVoice.value += (fx.ear * (1.2 + fx.mic * 0.6) - au.uVoice.value) * Math.min(1, dt * 6);
    au.uPhase.value = (au.uPhase.value + dt * (0.35 + fx.mic * 0.6)) % 1;

    // floor: a soft shadow by day, a warm glow under him at night; follows him, fades when he is
    // high up, far away or gone
    const rp = this.root.position;
    this.pool.position.x = rp.x;
    const near = Math.max(0, 1 - Math.max(0, Math.abs(rp.y) - 0.6) / 2.5) * Math.max(0, 1 - Math.max(0, -rp.z) / 15) * Math.min(1, sc);
    const height = Math.max(0.2, 0.55 - v.hover * 0.5);
    this.poolUniforms.uColor.value.copy(tint).lerp(WARM, 0.5 * (1 - th.mix));
    this.poolUniforms.uLevel.value = height * g * near * Math.max(nt, th.mix);
    this.poolUniforms.uShadow.value = height * 0.55 * near * (1 - nt) * (1 - th.mix) * th.dim;

    // particles: burst spring + swirl speed; the real wind carries the pollen
    this.burstVel += (-this.burst * 9 - this.burstVel * 3.2) * dt;
    this.burst = Math.max(0, this.burst + this.burstVel * dt);
    this.swirl += dt * (0.05 + fx.thinking * 0.5);
    this.windDrift = (this.windDrift + dt * this.weatherWind.x * this.weatherWind.s * 0.8) % 1100;
    const pu = this.particleUniforms;
    pu.uTime.value = this.time % 20000;   // vertex shader (highp): wrap rarely, a wrap makes every particle jump
    pu.uBurst.value = this.burst;
    pu.uSwirl.value = this.swirl % 62.83;
    pu.uWind.value.set(this.windDrift, 0);
    pu.uOpacity.value = (0.35 + 0.35 * g) * (0.45 + 0.55 * nt);
  }
}
