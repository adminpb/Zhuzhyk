// A little wooden tag hanging on a string under the wall clock: a brass bell and the alarm time («07:00»).
// Same palette as the clock (dark wood rim, honey ring, cream face, dark brown ink). The tag is painted into a
// canvas only when its text changes; the bell is its own tiny mesh, so ringing shakes it with no texture uploads.
// It swings on its nail when it appears (a small "pinned to the wall" bounce) and wobbles while the alarm rings.

const W = 320, H = 160;                    // tag canvas (2:1)
const FONT = '"Segoe UI", Roboto, "Noto Sans", Arial, sans-serif';
const PW = 1.3, PH = PW * H / W;           // plane size in clock-local units (the clock face is ~1.6 across)
const NAIL = { x: 160, y: 12 };            // the nail / string knot in canvas px: the pivot of the swing
const BELL_C = { x: 64, y: 98 };           // where the bell hangs on the tag, canvas px
const BS = 0.36, BELL_PX = 96, BELL_TOP = 10;

function rrect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function paintTag(ctx, time, caption, ringing) {
  ctx.clearRect(0, 0, W, H);
  const bx = 10, by = 40, bw = W - 20, bh = H - 48;
  // the string from the nail to two eyelets, then the nail head
  ctx.strokeStyle = '#3a2412'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(70, by + 10); ctx.lineTo(NAIL.x, NAIL.y); ctx.lineTo(W - 70, by + 10); ctx.stroke();
  // soft shadow on the "wall"
  ctx.fillStyle = 'rgba(0,0,0,0.30)'; rrect(ctx, bx + 5, by + 7, bw, bh, 20); ctx.fill();
  // dark wood rim with a warm top light
  ctx.fillStyle = '#4a2c14'; rrect(ctx, bx, by, bw, bh, 20); ctx.fill();
  const rim = ctx.createLinearGradient(0, by, 0, by + bh);
  rim.addColorStop(0, 'rgba(255,220,160,0.35)'); rim.addColorStop(0.5, 'rgba(0,0,0,0)'); rim.addColorStop(1, 'rgba(0,0,0,0.25)');
  ctx.fillStyle = rim; rrect(ctx, bx, by, bw, bh, 20); ctx.fill();
  // honey ring and the cream face
  ctx.fillStyle = ringing ? '#ffcf3a' : '#e9b21a'; rrect(ctx, bx + 7, by + 7, bw - 14, bh - 14, 15); ctx.fill();
  const face = ctx.createLinearGradient(0, by + 11, 0, by + bh - 11);
  face.addColorStop(0, '#fffaf0'); face.addColorStop(1, '#f1e8d6');
  ctx.fillStyle = face; rrect(ctx, bx + 11, by + 11, bw - 22, bh - 22, 12); ctx.fill();
  // eyelets for the string
  for (const x of [70, W - 70]) {
    ctx.fillStyle = '#b07a10'; ctx.beginPath(); ctx.arc(x, by + 10, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#2a1a0e'; ctx.beginPath(); ctx.arc(x, by + 10, 2.2, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = '#2a1a0e'; ctx.beginPath(); ctx.arc(NAIL.x, NAIL.y, 7, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,230,180,0.55)'; ctx.beginPath(); ctx.arc(NAIL.x - 2, NAIL.y - 2, 2.5, 0, Math.PI * 2); ctx.fill();
  // the time: big, bold, readable across the room (the bell mesh sits on the left part of the face)
  const tx = 208;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#2a1a0e';
  ctx.font = `bold 66px ${FONT}`;
  ctx.fillText(time, tx, by + (caption ? 44 : 56));
  if (caption) {
    ctx.font = `bold 21px ${FONT}`;
    ctx.fillStyle = ringing ? '#d6252b' : '#b07a10';
    ctx.fillText(caption, tx, by + 87);
  }
}

/** The bell, drawn with paths (no emoji font on the TV): handle at the top, clapper peeking below the lip. */
function paintBell(ctx, s) {
  const k = s / 96;
  ctx.clearRect(0, 0, s, s);
  ctx.save(); ctx.scale(k, k);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  // clapper
  ctx.fillStyle = '#7a4e12'; ctx.beginPath(); ctx.arc(48, 80, 7.5, 0, Math.PI * 2); ctx.fill();
  // handle ring
  ctx.strokeStyle = '#7a4e12'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(48, BELL_TOP + 5, 5.5, 0, Math.PI * 2); ctx.stroke();
  // body: a dome flaring out to the lip
  const body = new Path2D();
  body.moveTo(48, 18);
  body.bezierCurveTo(30, 18, 25, 32, 24, 46);
  body.bezierCurveTo(23, 58, 18, 64, 12, 70);
  body.lineTo(84, 70);
  body.bezierCurveTo(78, 64, 73, 58, 72, 46);
  body.bezierCurveTo(71, 32, 66, 18, 48, 18);
  body.closePath();
  const g = ctx.createLinearGradient(18, 0, 80, 0);
  g.addColorStop(0, '#b07a10'); g.addColorStop(0.35, '#ffd65a'); g.addColorStop(0.6, '#e9b21a'); g.addColorStop(1, '#8a5a0c');
  ctx.fillStyle = g; ctx.fill(body);
  ctx.strokeStyle = '#2a1a0e'; ctx.lineWidth = 3.5; ctx.stroke(body);
  // the lip: a rounded band
  ctx.fillStyle = '#c98f16';
  ctx.beginPath(); ctx.ellipse(48, 71, 38, 6.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#2a1a0e'; ctx.lineWidth = 3; ctx.stroke();
  // a glint
  ctx.strokeStyle = 'rgba(255,250,230,0.85)'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(35, 30); ctx.quadraticCurveTo(31, 42, 31, 54); ctx.stroke();
  ctx.restore();
}

/**
 * createAlarmPlaque(THREE) -> { group, show(time, caption), hide(), setCaption(caption), setRinging(on),
 * update(dt), setDim(f), get visible }. Add `group` to the clock's group (clock-local units, below its face).
 */
export function createAlarmPlaque(THREE) {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  const bellCanvas = document.createElement('canvas');
  bellCanvas.width = bellCanvas.height = BELL_PX;
  paintBell(bellCanvas.getContext('2d'), BELL_PX);
  const bellTex = new THREE.CanvasTexture(bellCanvas);
  for (const t of [tex, bellTex]) {
    t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
    if ('colorSpace' in t && THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace;
  }
  const mats = [];
  const mat = (map) => { const m = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }); mats.push([m, m.color.clone()]); return m; };

  // pivot (the nail) -> tag mesh hanging below it -> bell pivot (its handle) -> bell mesh
  const group = new THREE.Group();
  group.name = 'alarmPlaque';
  group.position.set(0, -0.86, 0.01);    // just under the clock's rim
  group.visible = false;
  const pxX = (x) => (x / W - 0.5) * PW, pxY = (y) => (0.5 - y / H) * PH;
  const tag = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), mat(tex));
  tag.position.set(-pxX(NAIL.x), -pxY(NAIL.y), 0);
  tag.renderOrder = -5;
  group.add(tag);
  const bellPivot = new THREE.Group();
  const bellTopOff = (0.5 - BELL_TOP / BELL_PX) * BS;          // from the bell plane's centre up to its handle
  bellPivot.position.set(pxX(BELL_C.x), pxY(BELL_C.y) + bellTopOff - BS * 0.06, 0.004);
  tag.add(bellPivot);
  const bell = new THREE.Mesh(new THREE.PlaneGeometry(BS, BS), mat(bellTex));
  bell.position.y = -bellTopOff;
  bell.renderOrder = -4;
  bellPivot.add(bell);

  let time = '', caption = '', ringing = false;
  let target = 0, sc = 0, scV = 0;        // appear / disappear spring
  let ang = 0, angV = 0, t = 0;           // swing on the nail

  function repaint() { paintTag(ctx, time, caption, ringing); tex.needsUpdate = true; }

  function show(newTime, newCaption = '') {
    const changed = newTime !== time || newCaption !== caption;
    time = newTime; caption = newCaption;
    if (changed) repaint();
    if (target !== 1) {
      target = 1;
      if (!group.visible) { group.visible = true; sc = 0.01; scV = 0; ang = 0; angV = 1.2; }   // pinned: a bounce and a swing
      else angV += 0.8;
    } else if (changed) angV += 0.9;     // a new time: a little nudge
  }
  function hide() { target = 0; ringing = false; }
  function setCaption(c) { if (c !== caption) { caption = c; if (time) repaint(); } }
  function setRinging(on) {
    on = !!on;
    if (on === ringing) return;
    ringing = on;
    if (time) repaint();
  }

  /** Every frame; nothing to do while hidden. */
  function update(dt = 1 / 30) {
    if (!group.visible) return;
    dt = Math.min(dt, 0.05);
    t += dt;
    // scale spring with a small overshoot
    scV += (170 * (target - sc) - 2 * 0.42 * 13 * scV) * dt;
    sc += scV * dt;
    if (target === 0 && sc < 0.03) { group.visible = false; sc = 0; scV = 0; return; }
    group.scale.setScalar(Math.max(0.001, sc));
    // a pendulum on the nail; ringing keeps pushing it, otherwise it settles
    const drive = ringing ? Math.sin(t * 17) * 20 : 0;
    angV += (-26 * ang - 2.2 * angV + drive) * dt;
    ang += angV * dt;
    group.rotation.z = ang;
    bellPivot.rotation.z = ringing ? Math.sin(t * 21) * 0.42 : ang * -0.6;
  }

  function setDim(f) {
    f = Math.max(0, Math.min(1, +f || 0));
    const v = 1 - f * 0.45;
    for (const [m, base] of mats) m.color.setRGB(base.r * v * (1 - f * 0.06), base.g * v * (1 - f * 0.02), base.b * v);
  }

  return { group, show, hide, setCaption, setRinging, update, setDim, get visible() { return group.visible; } };
}
