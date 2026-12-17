// The whole face (eyes, lids, pupils, brows, mouth, blush, forehead light) is drawn by ONE
// fragment shader on a patch of the head's surface: one draw call, no textures, no
// derivatives, mediump-safe (Mali-470 has no highp in fragment shaders, WebGL1 only).

// Jelly wobble shared by the shell and the face patch so the face stays glued to the surface.
// uJelly: x = phase, y = amplitude.
export const JELLY = /* glsl */ `
uniform vec2 uJelly;
vec3 jelly(vec3 p, vec3 n) {
  float w = sin(p.y * 3.4 + uJelly.x) + 0.6 * sin(p.x * 4.1 - uJelly.x * 1.3) + 0.4 * sin(p.z * 3.7 + uJelly.x * 0.7);
  return p + n * w * uJelly.y;
}
`;

export const faceVertex = /* glsl */ `
varying vec2 vUv;
${JELLY}
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(jelly(position, normal), 1.0);
}
`;

export const faceFragment = /* glsl */ `
varying vec2 vUv;

uniform vec4 uEye;    // openL, openR, lidTilt, lidLower
uniform vec4 uPupil;  // x, y, size, sparkle
uniform vec4 uBrow;   // L, R, inner, arch
uniform vec4 uMouth;  // open, wide, smile, round
uniform vec4 uMisc;   // asym, cheek, glow, tintViolet
uniform vec4 uMisc2;  // tintRed, eyeCross, forehead pulse, aspect fix
uniform vec4 uFx;     // hearts, tears, dizzy, sweat (0 = off)
uniform vec4 uFxT;    // heart pulse (-1..1), tear phase (0..1), spiral phase (0..2pi), sweat phase (0..1)

uniform vec3 uCyan;
uniform vec3 uBlue;
uniform vec3 uViolet;
uniform vec3 uRed;
uniform vec3 uInk;
uniform vec3 uLine;     // ink colour of the bumblebee's face (dark brown)
uniform vec3 uIris;     // honey-brown eyes
uniform float uInkMix;  // 1 = ink lines on the yellow body, 0 = glowing neon lines (Matrix / Terminator flashbacks)

// Paint a layer "over" what is already there.
void over(inout vec4 acc, vec3 col, float a) {
  a = clamp(a, 0.0, 1.0);
  acc.rgb = mix(acc.rgb, col, a);       // premultiplied "over"
  acc.a = a + acc.a * (1.0 - a);
}

float dot2(vec2 v) { return dot(v, v); }
// heart: tip at (0,0), lobes up to y ~ 1 (Inigo Quilez)
float sdHeart(vec2 p) {
  p.x = abs(p.x);
  if (p.y + p.x > 1.0) return sqrt(dot2(p - vec2(0.25, 0.75))) - 0.35355;
  return sqrt(min(dot2(p - vec2(0.0, 1.0)), dot2(p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}
// a falling drop, pointy on top
float sdDrop(vec2 q, vec2 c, float r) {
  vec2 d = q - c;
  d.y *= d.y > 0.0 ? 0.42 : 1.0;
  return length(d) - r;
}

float glowOf(float d, float width, float falloff) {
  // bright core of 'width', then a soft halo
  float core = 1.0 - smoothstep(width * 0.55, width, abs(d));
  float halo = exp(-max(abs(d) - width, 0.0) * falloff);
  return max(core, halo * 0.55);
}
// a face line: crisp ink on the yellow body, or a neon glow in a flashback
float lineA(float d, float width, float falloff, float glow) {
  float ink = 1.0 - smoothstep(width * 0.75, width * 1.25, abs(d));
  return mix(glowOf(d, width, falloff) * glow, ink, uInkMix);
}
vec3 lineC(vec3 tint) { return mix(tint * 1.15, uLine, uInkMix); }

// ---- eye: returns signed distance of the visible eye opening (lids applied)
float eyeShape(vec2 q, vec2 c, float side, float open, out vec2 local, out float ry) {
  float rx = 0.31;
  ry = 0.335 * max(open, 0.03);
  local = q - c;
  vec2 e = local / vec2(rx, ry);
  float dEll = (length(e) - 1.0) * mix(ry, rx, 0.35);
  float xn = clamp(local.x / rx, -1.0, 1.0);
  float inner = -xn * side;                       // +1 at the nose side
  // upper lid: tilt moves the inner corner down (angry/focused) or up (sad)
  float upperY = c.y + ry - uEye.z * 0.1 * (inner + 1.0) * 0.5 * min(open, 1.0);
  float fUp = q.y - upperY;
  // lower lid: rises in the middle -> happy crescent
  float lowerY = c.y - ry + uEye.w * 1.35 * ry * (1.0 - 0.85 * xn * xn);
  float fLo = lowerY - q.y;
  return max(dEll, max(fUp, fLo));
}

vec4 drawEye(vec4 acc, vec2 q, float side, float open, vec3 tint, float glow) {
  vec2 c = vec2(0.4 * side, 0.02);
  vec2 local; float ry;
  float d = eyeShape(q, c, side, open, local, ry);
  float inside = 1.0 - smoothstep(-0.004, 0.004, d);

  // soft outer halo + rim line
  over(acc, lineC(tint), lineA(d, 0.017, 45.0, glow));

  // bright glowing sclera, deep iris, dark pupil: the classic cute eye
  vec2 gaze = vec2(uPupil.x * 0.09 - side * uMisc2.y * 0.08, uPupil.y * 0.075);
  vec2 ic = c + gaze;
  float irisR = 0.185 * uPupil.z;
  float di = length(q - ic);
  vec3 sclera = mix(mix(tint, vec3(0.92, 0.98, 1.0), 0.72), vec3(1.0, 0.98, 0.93), uInkMix) * (0.7 + 0.3 * glow);
  // a round eyeball: a little darker toward its edge and under the upper lid
  vec2 lb = local / vec2(0.31, 0.335);
  sclera *= (0.86 + 0.14 * (1.0 - min(dot(lb, lb), 1.0))) * (0.9 + 0.1 * smoothstep(0.0, ry * 1.2, (c.y + ry) - q.y));
  over(acc, sclera, inside);
  float plain = 1.0 - max(uFx.x, uFx.z);          // hearts / spirals replace iris and pupil
  if (uFx.z > 0.01) {
    vec2 l = q - c;
    float sp = sin(atan(l.y, l.x) * side - length(l) * 95.0 + uFxT.z);
    over(acc, mix(uInk, uViolet, 0.35), smoothstep(0.25, 0.75, sp) * inside * uFx.z);
  }
  if (uFx.x > 0.01) {
    float hs = irisR * (2.1 + 0.18 * uFxT.x);
    float dh = sdHeart((q - ic) / hs + vec2(0.0, 0.52)) * hs;
    over(acc, vec3(1.0, 0.32, 0.58), (1.0 - smoothstep(-0.004, 0.004, dh)) * inside * uFx.x);
  }
  float iris = (1.0 - smoothstep(irisR - 0.006, irisR, di)) * inside * plain;
  vec3 irisIn = mix(mix(uBlue, uViolet, 0.25) * 1.15, uIris * 1.6, uInkMix);
  vec3 irisOut = mix(uInk + uBlue * 0.35, uLine + uIris * 0.25, uInkMix);
  vec3 irisCol = mix(irisIn, irisOut, smoothstep(irisR * 0.2, irisR, di));
  irisCol += mix(tint, vec3(1.0, 0.75, 0.3), uInkMix) * 0.35 * (1.0 - smoothstep(irisR * 0.75, irisR, di)) * smoothstep(irisR * 0.55, irisR * 0.8, di);
  over(acc, irisCol, iris);
  float pr = irisR * 0.5;
  float pupil = (1.0 - smoothstep(pr - 0.005, pr, di)) * inside * plain;
  over(acc, uInk, pupil);
  // sparkle highlights
  float s1 = 1.0 - smoothstep(0.03, 0.043, length(q - ic - vec2(-0.066, 0.072) * uPupil.z));
  float s2 = 1.0 - smoothstep(0.009, 0.02, length(q - ic - vec2(0.06, -0.055) * uPupil.z));
  over(acc, vec3(1.0), clamp(s1 + s2 * 0.7, 0.0, 1.0) * (0.45 + 0.55 * uPupil.w) * inside);
  return acc;
}

vec4 drawBrow(vec4 acc, vec2 q, float side, float height, vec3 tint, float glow) {
  float cx = 0.39 * side;
  float halfLen = 0.12;
  float t = (q.x - cx) / halfLen * -side;        // -1 outer .. +1 inner
  float tc = clamp(t, -1.0, 1.0);
  float baseY = 0.49 + height * 0.08;
  float y = baseY + uBrow.w * 0.04 * (1.0 - tc * tc) + uBrow.z * 0.055 * (tc + 0.2) * 0.85;
  float dx = (t - tc) * halfLen;
  // bushy, a little shaggy (house-spirit brows): thicker with a hairy edge
  // ink: a smooth cartoon arc, thick in the middle, tapering to round ends; neon: bushy and a little shaggy
  float w = mix(0.022 * (1.0 - 0.4 * abs(tc - 0.25)), 0.031 * (1.0 - 0.5 * tc * tc), uInkMix);
  float d = length(vec2(dx, q.y - y)) - w;
  d += (1.0 - uInkMix) * 0.005 * sin(tc * 41.0 + side) * sin((q.y - y) * 160.0);
  over(acc, lineC(tint), mix(glowOf(d, 0.006, 45.0) * glow, 1.0 - smoothstep(-0.003, 0.004, d), uInkMix));   // ink brows are filled
  return acc;
}

vec4 drawMouth(vec4 acc, vec2 q, vec3 tint, float glow) {
  float open = uMouth.x, wide = uMouth.y, smile = uMouth.z, round_ = uMouth.w, asym = uMisc.x;
  float halfW = 0.22 * (1.0 + 0.28 * wide) * (1.0 - 0.42 * round_);
  float cy = -0.46;
  float xn = q.x / halfW;
  float xc = clamp(xn, -1.0, 1.0);
  // lip line: corners up for a smile, down for a frown, tilted for a smirk
  float base = cy + smile * 0.075 * (xc * xc - 0.35) + asym * 0.035 * xc;
  float h = open * 0.28 * (1.0 + 0.35 * round_);
  float prof = pow(max(1.0 - xc * xc, 0.0), mix(0.75, 0.5, round_));
  float yU = base + h * 0.28 * prof;
  float yL = base - h * 0.72 * prof;
  float dx = (abs(xn) - 1.0) * halfW;
  float d = max(dx, max(q.y - yU, yL - q.y));
  float inside = 1.0 - smoothstep(-0.003, 0.003, d);

  // interior: deep violet with a warm lower glow (tongue hint) and a teeth band on big smiles
  vec3 interior = mix(mix(uInk, uViolet * 0.55, 0.55), vec3(0.36, 0.08, 0.05), uInkMix);
  over(acc, interior, inside * 0.95);
  float tongue = (1.0 - smoothstep(0.0, 0.05, q.y - yL)) * inside * smoothstep(0.15, 0.5, open);
  over(acc, mix(uViolet * 0.9, vec3(1.0, 0.45, 0.42), uInkMix), tongue * 0.5);
  float teeth = (1.0 - smoothstep(0.004, 0.012, abs(q.y - (yU - 0.016)))) * inside
              * smoothstep(0.15, 0.4, open) * smoothstep(0.2, 0.7, smile);
  over(acc, vec3(0.85, 0.97, 1.0), teeth * 0.55);

  // lips outline (thicker when closed so a closed smile reads well)
  float lw = mix(0.016, 0.01, smoothstep(0.0, 0.3, open));
  over(acc, lineC(tint), lineA(d, lw, 42.0, glow));

  // smile dimples at the corners
  vec2 cornerL = vec2(-halfW - 0.028, base + smile * 0.075 * 0.65 + 0.018 - asym * 0.035);
  vec2 cornerR = vec2( halfW + 0.028, base + smile * 0.075 * 0.65 + 0.018 + asym * 0.035);
  float dim = max(0.0, smile - 0.35) * 1.6;
  float dl = abs(length((q - cornerL) * vec2(1.0, 0.6)) - 0.022);
  float dr = abs(length((q - cornerR) * vec2(1.0, 0.6)) - 0.022);
  float arcMask = step(q.y, max(cornerL.y, cornerR.y) + 0.01);
  over(acc, lineC(tint), (lineA(dl, 0.004, 90.0, 1.0) * step(q.x, cornerL.x + 0.004)
                 + lineA(dr, 0.004, 90.0, 1.0) * step(cornerR.x - 0.004, q.x)) * dim * arcMask * 0.7);
  return acc;
}

void main() {
  // face coordinates: x -1..1 left->right, y -1..1 bottom->top, corrected to be isotropic
  vec2 p = vUv * 2.0 - 1.0;
  vec2 q = vec2(p.x * uMisc2.w, p.y);

  float glow = uMisc.z;
  vec3 tint = mix(uCyan, uViolet, uMisc.w * 0.75);
  tint = mix(tint, uRed, uMisc2.x * 0.8);

  vec4 acc = vec4(0.0);

  // Each pixel only evaluates the features that can touch it (Mali-4xx branches are cheap,
  // ALU is not): one eye and one brow per side, mouth only in the lower face.
  float side = q.x < 0.0 ? -1.0 : 1.0;
  float ax = abs(abs(q.x) - 0.4);

  if (uMisc.y > 0.01 && abs(q.y + 0.38) < 0.34 && ax < 0.4) {
    vec2 cp = vec2(abs(q.x) - 0.6, q.y + 0.38);
    over(acc, mix(mix(uViolet, vec3(1.0, 0.45, 0.75), 0.55), vec3(1.0, 0.42, 0.36), uInkMix), exp(-dot(cp, cp) * 40.0) * uMisc.y * 0.5);
  }
  if (ax < 0.36 && q.y > -0.36 && q.y < 0.4) {
    acc = drawEye(acc, q, side, side < 0.0 ? uEye.x : uEye.y, tint, glow);
  }
  if (ax < 0.24 && q.y > 0.38 && q.y < 0.76) {
    acc = drawBrow(acc, q, side, side < 0.0 ? uBrow.x : uBrow.y, tint, glow);
  }
  if (abs(q.x) < 0.48 && q.y < -0.2 && q.y > -0.92) {
    acc = drawMouth(acc, q, tint, glow);
  }
  // tears roll from under the eyes (each side half a cycle apart)
  if (uFx.y > 0.01 && abs(abs(q.x) - 0.46) < 0.06 && q.y < -0.2 && q.y > -0.8) {
    float ph = fract(uFxT.y + (side > 0.0 ? 0.5 : 0.0));
    float d = sdDrop(q, vec2(side * 0.46, -0.26 - ph * 0.46), 0.03);
    float a = smoothstep(0.0, 0.12, ph) * (1.0 - smoothstep(0.75, 1.0, ph)) * uFx.y;
    over(acc, mix(mix(tint, vec3(0.9, 0.98, 1.0), 0.45), vec3(0.55, 0.82, 1.0), uInkMix), max(1.0 - smoothstep(-0.003, 0.003, d), glowOf(d, 0.006, 70.0)) * a);
    over(acc, vec3(1.0), (1.0 - smoothstep(0.003, 0.008, length(q - vec2(side * 0.454 - 0.006, -0.252 - ph * 0.46)))) * a);
  }
  // a sweat drop slides down the temple (viewer's right)
  if (uFx.w > 0.01 && abs(q.x - 0.62) < 0.08 && q.y > 0.18 && q.y < 0.56) {
    float d = sdDrop(q, vec2(0.62, 0.44 - uFxT.w * 0.14), 0.03);
    over(acc, vec3(0.6, 0.9, 1.0), (1.0 - smoothstep(-0.004, 0.004, d)) * 0.85 * uFx.w);
    over(acc, vec3(1.0), (1.0 - smoothstep(0.004, 0.01, length(q - vec2(0.612, 0.452 - uFxT.w * 0.14)))) * uFx.w);
  }

  // fade the patch edges into the head
  float edge = 1.0 - smoothstep(0.82, 1.0, max(abs(p.x), abs(p.y)));
  // acc.rgb is premultiplied by its alpha: undo it, or every soft edge and the blush turn muddy
  gl_FragColor = vec4(acc.rgb / max(acc.a, 0.001), acc.a * edge);
}
`;
