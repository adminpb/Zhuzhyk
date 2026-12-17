// A round wall clock floating beside Жужик, as if nailed to an invisible wall (the calendar hangs on the other
// side). The face is painted once into a canvas; the hands are flat meshes that only rotate, so ticking costs
// no texture uploads. Real Kyiv time from time/kyiv.js; just an hour hand and a minute hand, like a calm kitchen clock.

const FACE = 512;
const FONT = '"Segoe UI", Roboto, "Noto Sans", Arial, sans-serif';

function paintFace(ctx, s) {
  const c = s / 2, R = s * 0.46;
  ctx.clearRect(0, 0, s, s);
  // soft shadow on the "wall"
  const sh = ctx.createRadialGradient(c + 6, c + 10, R * 0.9, c + 6, c + 10, R * 1.08);
  sh.addColorStop(0, 'rgba(0,0,0,0.35)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sh; ctx.beginPath(); ctx.arc(c + 6, c + 10, R * 1.08, 0, Math.PI * 2); ctx.fill();
  // rim: warm dark wood, a honey inner ring (his colours)
  ctx.fillStyle = '#4a2c14'; ctx.beginPath(); ctx.arc(c, c, R, 0, Math.PI * 2); ctx.fill();
  const rim = ctx.createLinearGradient(0, c - R, 0, c + R);
  rim.addColorStop(0, 'rgba(255,220,160,0.35)'); rim.addColorStop(0.5, 'rgba(0,0,0,0)'); rim.addColorStop(1, 'rgba(0,0,0,0.25)');
  ctx.fillStyle = rim; ctx.beginPath(); ctx.arc(c, c, R, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e9b21a'; ctx.beginPath(); ctx.arc(c, c, R * 0.9, 0, Math.PI * 2); ctx.fill();
  // cream face with a gentle vignette
  const face = ctx.createRadialGradient(c - R * 0.2, c - R * 0.25, R * 0.1, c, c, R * 0.87);
  face.addColorStop(0, '#fffaf0'); face.addColorStop(1, '#f1e8d6');
  ctx.fillStyle = face; ctx.beginPath(); ctx.arc(c, c, R * 0.86, 0, Math.PI * 2); ctx.fill();
  // minute and hour ticks
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2, big = i % 5 === 0;
    const r1 = R * (big ? 0.7 : 0.76), r2 = R * 0.82;
    ctx.strokeStyle = big ? '#2a1a0e' : '#8a7a66'; ctx.lineWidth = big ? 7 : 3; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(c + Math.sin(a) * r1, c - Math.cos(a) * r1); ctx.lineTo(c + Math.sin(a) * r2, c - Math.cos(a) * r2); ctx.stroke();
  }
  // numerals: big and bold, readable on a TV across the room
  ctx.fillStyle = '#2a1a0e'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let h = 1; h <= 12; h++) {
    const a = (h / 12) * Math.PI * 2, r = R * 0.56;
    ctx.font = `bold ${h % 3 === 0 ? 58 : 46}px ${FONT}`;
    ctx.fillText(String(h), c + Math.sin(a) * r, c - Math.cos(a) * r + 2);
  }
  ctx.font = `bold 20px ${FONT}`; ctx.fillStyle = '#b07a10';
  ctx.fillText('SHUSHYK', c, c + R * 0.3);
  // glass glint
  const gl = ctx.createLinearGradient(c - R, c - R, c + R * 0.2, c + R * 0.3);
  gl.addColorStop(0, 'rgba(255,255,255,0.28)'); gl.addColorStop(0.45, 'rgba(255,255,255,0)');
  ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(c, c, R * 0.86, 0, Math.PI * 2); ctx.fill();
}

/** createWallClock(THREE) -> { group, update(nowMs, k), setDim(f) }. Face diameter ~1.6 world units. */
export function createWallClock(THREE) {
  const SIZE = 1.75;                      // plane size (the face is 92% of it)
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = FACE;
  paintFace(canvas.getContext('2d'), FACE);
  const tex = new THREE.CanvasTexture(canvas);
  tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
  if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  const mats = [];
  const mat = (opts) => { const m = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, ...opts }); mats.push([m, m.color.clone()]); return m; };

  const group = new THREE.Group();
  group.name = 'wallClock';
  const face = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE), mat({ map: tex }));
  group.add(face);
  const R = SIZE * 0.46;
  // a hand: tapered shape from a little behind the centre to its tip, pointing up (+y), rotated about z
  const hand = (len, w, tail, color, z) => {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, -tail); s.lineTo(w / 2, -tail); s.lineTo(w * 0.3, len); s.lineTo(0, len + w * 0.4); s.lineTo(-w * 0.3, len); s.closePath();
    const m = new THREE.Mesh(new THREE.ShapeGeometry(s), mat({ color }));
    m.position.z = z;
    group.add(m);
    return m;
  };
  const hourH = hand(R * 0.48, 0.075, 0.08, 0x2a1a0e, 0.002);
  const minH = hand(R * 0.7, 0.05, 0.1, 0x2a1a0e, 0.004);
  const disc = (r, color, z) => { const m = new THREE.Mesh(new THREE.CircleGeometry(r, 20), mat({ color })); m.position.z = z; group.add(m); return m; };
  disc(0.045, 0x2a1a0e, 0.007);
  disc(0.022, 0xe9b21a, 0.008);
  // explicit draw order: the hands are only millimetres above the face, too close for the depth sort to tell
  group.children.forEach((m, i) => { m.renderOrder = -5 + i * 0.01; });

  /** ms = trusted "now" (epoch ms), k = kyiv(ms) parts. Only an hour hand and a minute hand (no second hand). */
  function update(ms, k) {
    const secs = k.h * 3600 + k.mi * 60 + k.s;
    hourH.rotation.z = -((secs / 43200) % 1) * Math.PI * 2;
    minH.rotation.z = -((secs / 3600) % 1) * Math.PI * 2;
  }
  function setDim(f) {
    f = Math.max(0, Math.min(1, +f || 0));
    const v = 1 - f * 0.45;
    for (const [m, base] of mats) m.color.setRGB(base.r * v * (1 - f * 0.06), base.g * v * (1 - f * 0.02), base.b * v);
  }
  return { group, update, setDim };
}
