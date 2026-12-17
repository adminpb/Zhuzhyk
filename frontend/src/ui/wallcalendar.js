// Wall calendar in the 3D scene: a thick month card hanging on a rope from a nail on the window mullion
// (big digits, red weekend columns, ISO week numbers, a red frame on today, a slightly curled corner).
// Painted into a 2D canvas → CanvasTexture on a plane; repainted only when the home's date (or language) changes.
// It is a real pendulum: when Жужик flies past, the air pushes it and it sways after him, then settles.
// THREE is passed in (no import), so this module stays free of the three.js version.
import { createAirSway } from './airsway.js';
import { dateLanguage } from '../time/kyiv.js';

const W = 640, H = 540;                       // canvas px; plane keeps this aspect
const PLANE_W = 2.2;                          // world units
const NAIL_X = W / 2, NAIL_Y = 32;            // the pivot: the nail the rope hangs on

const MONTHS_UK = ['СІЧЕНЬ', 'ЛЮТИЙ', 'БЕРЕЗЕНЬ', 'КВІТЕНЬ', 'ТРАВЕНЬ', 'ЧЕРВЕНЬ',
  'ЛИПЕНЬ', 'СЕРПЕНЬ', 'ВЕРЕСЕНЬ', 'ЖОВТЕНЬ', 'ЛИСТОПАД', 'ГРУДЕНЬ'];
const MONTHS_EN = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
  'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
const DAYS_UK = ['понеділок', 'вівторок', 'середа', 'четвер', 'п’ятниця', 'субота', 'неділя'];
const DAYS_EN = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
// Ukrainian public holidays (fixed dates; Easter/Trinity deliberately left out)
const HOLIDAYS = {
  '1-1': 'Новий рік', '3-8': '8 Березня', '5-1': 'День праці', '6-28': 'День Конституції',
  '8-24': 'День Незалежності', '10-1': 'День захисників', '12-25': 'Різдво',
};

const RED = '#d6252b', INK = '#1b1b1d', GREY = '#8d8b86', LINE = '#cfccc4', PAPER = '#fbf8f0';
const FONT = '"Segoe UI", Roboto, "Noto Sans", Arial, sans-serif';

const utc = (y, m, d) => Date.UTC(y, m - 1, d);
const dowMon = (y, m, d) => (new Date(utc(y, m, d)).getUTCDay() + 6) % 7;   // 0 = Monday
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
function isoWeek(ms) {            // ms = some UTC midnight; ISO-8601 week number
  const d = new Date(ms);
  const thu = ms + (3 - ((d.getUTCDay() + 6) % 7)) * 864e5;
  const y = new Date(thu).getUTCFullYear();
  return 1 + Math.floor((thu - Date.UTC(y, 0, 1)) / (7 * 864e5));
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Paint the month sheet for the home's date parts k ({ y, mo, d }) into ctx (any w×h; laid out for 640×330).
 *  Ukrainian sheet (with the English month on the right) for 'uk', an English one otherwise. */
export function paintCalendar(ctx, w, h, k) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.scale(w / W, h / H);

  const px = 18, py = 178, pw = W - 36, ph = H - py - 22;   // the card
  const holeY = py + 22, holeL = px + 44, holeR = px + pw - 44;

  // the pages under the top one: a thick little stack, and its soft shadow on the wall
  ctx.save();
  ctx.shadowColor = 'rgba(30, 20, 5, .35)';
  ctx.shadowBlur = 12; ctx.shadowOffsetY = 7;
  roundRect(ctx, px + 3, py + 6, pw - 2, ph, 16);
  ctx.fillStyle = '#e2ddd2'; ctx.fill();
  ctx.restore();
  roundRect(ctx, px + 1, py + 3, pw - 1, ph, 16);
  ctx.fillStyle = '#eeeae1'; ctx.fill();
  // the top page
  roundRect(ctx, px, py, pw, ph, 16);
  const pg = ctx.createLinearGradient(0, py, 0, py + ph);
  pg.addColorStop(0, '#fdfbf6'); pg.addColorStop(1, '#f1ece2');
  ctx.fillStyle = pg; ctx.fill();
  ctx.strokeStyle = 'rgba(120, 105, 80, .25)'; ctx.lineWidth = 1.5; ctx.stroke();

  // ---- header: МІСЯЦЬ (left) · year (red) · MONTH (right), a red rule under it
  const hy = py + 66;
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'center';
  ctx.fillStyle = '#2b2b2d';
  ctx.font = `900 38px ${FONT}`;
  const uk = dateLanguage() === 'uk';
  ctx.fillText((uk ? MONTHS_UK : MONTHS_EN)[k.mo - 1], px + pw * 0.24, hy, pw * 0.42);
  ctx.fillStyle = RED;
  ctx.font = `900 40px ${FONT}`;
  ctx.fillText(String(k.y), px + pw * 0.54, hy);
  ctx.fillStyle = '#56544f';
  ctx.font = `800 24px ${FONT}`;
  if (uk) ctx.fillText(MONTHS_EN[k.mo - 1], px + pw * 0.81, hy - 3);
  ctx.fillStyle = RED;
  ctx.fillRect(px + 14, hy + 10, pw - 28, 2.5);

  // ---- grid geometry
  const gx = px + 12, gw = pw - 24, wkW = 42;
  const colW = (gw - wkW) / 7;
  const headY = hy + 20, headH = 30;
  const first = dowMon(k.y, k.mo, 1), nDays = daysIn(k.y, k.mo);
  const rows = Math.ceil((first + nDays) / 7);
  const gy = headY + headH + 4, gh = py + ph - 14 - gy;
  const rowH = gh / rows;
  const colX = (c) => gx + wkW + c * colW;

  // weekday tabs: soft grey, weekends red with white letters
  for (let c = 0; c < 7; c++) {
    const we = c >= 5;
    roundRect(ctx, colX(c) + 2, headY, colW - 4, headH, 6);
    ctx.fillStyle = we ? RED : '#e5e2db'; ctx.fill();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = we ? '#ffffff' : '#3a3936';
    ctx.font = `700 14px ${FONT}`;
    ctx.fillText((uk ? DAYS_UK : DAYS_EN)[c], colX(c) + colW / 2, headY + headH / 2 + 1, colW - 8);
  }
  roundRect(ctx, gx, headY, wkW - 4, headH, 6);
  ctx.fillStyle = '#e5e2db'; ctx.fill();
  ctx.fillStyle = '#efede8';
  ctx.fillRect(gx, gy, wkW - 4, gh);

  // grid lines
  ctx.fillStyle = LINE;
  for (let r = 0; r <= rows; r++) ctx.fillRect(gx, Math.round(gy + r * rowH) - 1, gw, 2);
  for (let c = 0; c <= 7; c++) ctx.fillRect(Math.round(colX(c)) - 1, gy, 2, gh);

  // week numbers, day digits, holiday notes
  const digitPx = Math.min(46, Math.round(rowH * 0.8));
  for (let r = 0; r < rows; r++) {
    const top = gy + r * rowH;
    const mondayMs = utc(k.y, k.mo, 1 - first + r * 7);
    ctx.fillStyle = GREY; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `700 16px ${FONT}`;
    ctx.fillText(String(isoWeek(mondayMs)), gx + (wkW - 4) / 2, top + rowH / 2 + 1);
    for (let c = 0; c < 7; c++) {
      const day = r * 7 + c - first + 1;
      if (day < 1 || day > nDays) continue;
      const note = uk ? HOLIDAYS[`${k.mo}-${day}`] : '';
      const red = c >= 5 || !!note;
      const base = top + rowH - Math.max(4, rowH * 0.14);
      let size = digitPx;
      if (note) {
        ctx.fillStyle = '#7d7a74'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        let fs = 10;
        ctx.font = `600 ${fs}px ${FONT}`;
        const tw = ctx.measureText(note).width;
        if (tw > colW - 8) { fs = Math.max(7, fs * (colW - 8) / tw); ctx.font = `600 ${fs}px ${FONT}`; }
        ctx.fillText(note, colX(c) + 4, top + 3, colW - 8);
        size = Math.min(size, Math.floor((base - (top + 4 + fs)) / 0.74));
      }
      ctx.fillStyle = red ? RED : INK;
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.font = `800 ${size}px ${FONT}`;
      ctx.fillText(String(day), colX(c) + colW / 2 + 2, base);
    }
  }

  // TODAY: a red rounded frame
  const ti = first + k.d - 1, tr = Math.floor(ti / 7), tc = ti % 7;
  roundRect(ctx, colX(tc) + 4, gy + tr * rowH + 3, colW - 8, rowH - 6, 7);
  ctx.strokeStyle = RED; ctx.lineWidth = 4.5; ctx.stroke();

  // the bottom right corner curls up a little (the page has been leafed through)
  const cx = px + pw, cy = py + ph;
  ctx.save();
  ctx.beginPath(); ctx.moveTo(cx - 34, cy); ctx.quadraticCurveTo(cx - 6, cy - 6, cx, cy - 34); ctx.lineTo(cx, cy); ctx.closePath();
  ctx.fillStyle = '#e8e3d8'; ctx.fill();
  ctx.beginPath(); ctx.moveTo(cx - 34, cy); ctx.quadraticCurveTo(cx - 6, cy - 6, cx, cy - 34);
  ctx.quadraticCurveTo(cx - 22, cy - 24, cx - 34, cy);
  const cg = ctx.createLinearGradient(cx - 30, cy - 30, cx - 10, cy - 10);
  cg.addColorStop(0, '#ffffff'); cg.addColorStop(1, '#d9d3c6');
  ctx.fillStyle = cg; ctx.fill();
  ctx.strokeStyle = 'rgba(120, 105, 80, .3)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.restore();

  // the punched holes with metal eyelets
  for (const hx of [holeL, holeR]) {
    ctx.beginPath(); ctx.arc(hx, holeY, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = '#b9b6ae'; ctx.fill();
    ctx.beginPath(); ctx.arc(hx, holeY, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = '#5a554c'; ctx.fill();
  }

  // the rope: from each hole up to the nail, twisted (a light strand with darker twists)
  const rope = (x0, y0, x1, y1) => {
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(60, 40, 10, .3)'; ctx.lineWidth = 9;
    ctx.beginPath(); ctx.moveTo(x0, y0 + 2); ctx.lineTo(x1, y1 + 2); ctx.stroke();
    ctx.strokeStyle = '#ecd6a6'; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    const n = Math.floor(Math.hypot(x1 - x0, y1 - y0) / 7);
    ctx.strokeStyle = '#b08a4e'; ctx.lineWidth = 2;
    for (let i = 1; i < n; i++) {
      const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
      ctx.beginPath(); ctx.moveTo(x - 3, y - 3); ctx.lineTo(x + 3, y + 3); ctx.stroke();
    }
  };
  rope(holeL, holeY - 2, NAIL_X - 4, NAIL_Y + 6);
  rope(holeR, holeY - 2, NAIL_X + 4, NAIL_Y + 6);
  for (const hx of [holeL, holeR]) {        // the rope's knot loops through the hole
    ctx.strokeStyle = '#e2c88f'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(hx, holeY + 1, 7, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke();
  }

  // the nail: a round steel head with its shadow on the wood
  ctx.save();
  ctx.shadowColor = 'rgba(30, 15, 0, .5)'; ctx.shadowBlur = 6; ctx.shadowOffsetX = 2; ctx.shadowOffsetY = 4;
  ctx.beginPath(); ctx.arc(NAIL_X, NAIL_Y, 14, 0, Math.PI * 2);
  const ng = ctx.createRadialGradient(NAIL_X - 5, NAIL_Y - 5, 1, NAIL_X, NAIL_Y, 14);
  ng.addColorStop(0, '#ffffff'); ng.addColorStop(0.35, '#c9ccd0'); ng.addColorStop(1, '#6d7177');
  ctx.fillStyle = ng; ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(40, 40, 45, .5)'; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(NAIL_X, NAIL_Y, 13.5, 0, Math.PI * 2); ctx.stroke();

  ctx.restore();
}

/**
 * → { mesh, update(k), setDim(f), step(dt, bee), canvas, texture }
 * mesh: a Group placed at the card's visual centre; inside, the card swings about the nail.
 * update(k): pass kyiv() parts; repaints only when k.dateKey changes.
 * setDim(f): 0..1 darkening for the night (material colour only, no repaint).
 * step(dt, bee): bee = { x, y, vx, vy } in world units (his position and velocity): the air he pushes
 *   sways the card after him; the buzz of his wings makes it tremble when he hovers close.
 */
export function createWallCalendar(THREE) {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  if ('colorSpace' in texture && THREE.SRGBColorSpace) texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({
    map: texture, transparent: true, depthWrite: false, toneMapped: false,
  });
  const planeH = PLANE_W * H / W;
  const nx = (NAIL_X / W - 0.5) * PLANE_W, ny = (0.5 - NAIL_Y / H) * planeH;   // the nail, from the centre
  const geo = new THREE.PlaneGeometry(PLANE_W, planeH).translate(-nx, -ny, 0);
  const card = new THREE.Mesh(geo, material);
  card.renderOrder = -5;
  const pivot = new THREE.Group();
  pivot.position.set(nx, ny, 0);
  pivot.add(card);
  const mesh = new THREE.Group();
  mesh.name = 'wallCalendar';
  mesh.add(pivot);

  let key = '';
  function update(k) {
    const next = k && `${k.dateKey}|${dateLanguage()}`;
    if (!k || next === key) return;
    key = next;
    paintCalendar(ctx, W, H, k);
    texture.needsUpdate = true;
  }
  function setDim(f) {
    f = Math.max(0, Math.min(1, +f || 0));
    const v = 1 - f * 0.45;       // night: dimmer and a touch bluer
    material.color.setRGB(v * (1 - f * 0.06), v * (1 - f * 0.02), v);
  }

  // pendulum about the nail, pushed by the air he moves (ui/airsway.js)
  const sw = createAirSway({ hz: 0.85, zeta: 0.07, drag: 0.55, maxA: 0.45, sigma: 1.7,
    halfW: PLANE_W * 0.42, halfH: planeH * 0.4, twist: 0.25 });
  const centre = new THREE.Vector3();
  function step(dt, bee) {
    mesh.getWorldPosition(centre);
    sw.step(dt, bee, centre.x, centre.y);
    pivot.rotation.set(0, sw.tw, sw.a);
  }
  /** A kick by hand (tests, a door slam): positive swings the bottom to the right. */
  function nudge(v) { sw.kick(v); }
  return { mesh, update, setDim, step, nudge, canvas, texture };
}
