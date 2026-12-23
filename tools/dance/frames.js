// Draws the frames of Жужик dancing over YouTube (android DanceOverlay.kt) with his real 3D model.
// One sheet: COLS × ROWS cells. Every loop lasts two beats and ends where it began; hops are added by the app.
import * as THREE from 'three';
import { ZhuzhykHead } from '/frontend/src/avatar/head.js';
import { FaceController } from '/frontend/src/animation/controller.js';

const W = 256, H = 320, N = 16, COLS = 8, SS = 2;    // keep in step with DanceOverlay.kt
const TAU = Math.PI * 2, { sin, cos, abs, max } = Math;

// p = 0..1 through the loop (two beats). arms: [shoulder out, shoulder forward, elbow bend, elbow out], left then right
const LOOPS = {
  sway: (p) => { const s = sin(p * TAU); return { mood: 'happy', roll: 0.16 * s, yaw: 0.1 * s, look: 0.3 * s,
    arms: [0.75 + 0.3 * s, 0.35, 0.9, 0.3, 0.75 - 0.3 * s, 0.35, 0.9, 0.3], legs: 0.15 * s }; },
  party: (p) => { const s = sin(p * TAU), c = cos(p * TAU); return { mood: 'excited', roll: 0.15 * s, yaw: 0.16 * s, look: 0.4 * s,
    arms: [1.65 + 0.95 * s, 0.1, 0.2, 0.3, 1.65 - 0.95 * s, 0.1, 0.2, 0.3], legs: 0.4 * s, open: 0.35 + 0.15 * abs(c) }; },
  spin: (p) => ({ mood: 'excited', spin: p * TAU, arms: [2.1, 0.1, 0.2, 0.3, 2.1, 0.1, 0.2, 0.3], legs: 0.3 * sin(p * TAU), open: 0.45 }),
};
const STILL = {
  listen: { mood: 'curious', roll: 0.12, look: 0, arms: [0.35, 0.2, 0.5, 0.15, 2.0, 0.35, 0.3, 1.6], legs: 0 },
};

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setSize(W * SS, H * SS, false);
renderer.setClearColor(0x000000, 0);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(19.8, W / H, 0.1, 100);
camera.position.set(0, 0.12, 11.6);
const sheet = document.createElement('canvas');
const total = Object.keys(LOOPS).length * N + Object.keys(STILL).length;
sheet.width = W * COLS; sheet.height = H * Math.ceil(total / COLS);
const g = sheet.getContext('2d');
g.imageSmoothingQuality = 'high';
document.body.append(sheet);

function bee(mood) {
  const head = new ZhuzhykHead({ name: 'high', pixelRatio: 1, segments: 64, particles: 1, antialias: true });
  scene.clear(); head.addTo(scene);
  for (const o of [head.aura, head.pool, head.particles, ...head.tipGlow]) o.visible = false;
  head.twitch.next = 1e9;
  const face = new FaceController();
  face.setEmotion(mood, 1e6); face.gestures = [];
  for (let i = 0; i < 200; i++) { face.nextBlink = 1e9; face.update(1 / 60); }
  return { head, face };
}
const st = { x: 0, y: 0, z: 0, scale: 1, spin: 0, bank: 0, stretchX: 0, stretchY: 0, vx: 0, vy: 0 };

function pose({ head, face }, q, dt) {
  const v = { ...face.value, headRoll: q.roll || 0, headYaw: q.yaw || 0, headPitch: 0, hover: 0, lean: 0, squash: 0, pupilX: q.look || 0, pupilY: 0 };
  if (q.open) v.mouthOpen = max(v.mouthOpen, q.open);
  const fx = { ...face.fx, blink: 1, winkR: 1, breath: 0, energy: 1.1, gesture: null, squashVel: 0 };
  st.spin = q.spin || 0;
  head.apply(v, fx, dt, st);
  head.jelly.value.set(0, 0);
  for (const a of head.arms) {
    const o = a.s < 0 ? 0 : 4, A = q.arms;
    a.shoulder.rotation.set(-A[o + 1], 0, a.s * A[o]);
    a.elbow.rotation.set(-A[o + 2], 0, a.s * A[o + 3]);
  }
  for (const l of head.legs) l.hip.rotation.set(-0.2 - q.legs * l.s, 0, l.s * 0.14);
}
let cell = 0;
function shoot() {
  renderer.render(scene, camera);
  g.drawImage(renderer.domElement, (cell % COLS) * W, Math.floor(cell / COLS) * H, W, H);
  cell++;
}

for (const loop of Object.values(LOOPS)) {
  const b = bee(loop(0).mood);
  for (let lap = 0; lap < 5; lap++) for (let i = 0; i < N; i++) {     // the antennae swing in, then the last lap is drawn
    for (let k = 1; k <= 4; k++) pose(b, loop((i + k / 4 - 1 + 1) % N / N), 1.1 / N / 4);
    pose(b, loop(i / N), 0);
    b.head.wings.forEach((w, j) => { w.u.uPh.value = sin(i / N * TAU * 3 + j); w.u.uBlur.value = 1; w.u.uAmp.value = 0.34; w.u.uShift.value = 0.2; });
    if (lap === 4) shoot();
  }
}
for (const q of Object.values(STILL)) { const b = bee(q.mood); for (let i = 0; i < 200; i++) pose(b, q, 1 / 60); shoot(); }

const name = location.search.includes('plain') ? 'dance_plain' : 'dance_festive';
const blob = await new Promise((r) => sheet.toBlob(r, 'image/webp', 0.88));
await fetch(`/save/${name}.webp`, { method: 'PUT', body: blob });
