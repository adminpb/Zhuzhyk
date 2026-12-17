// Sky widget (top-right): the home's clock, date and weather line.
// main.js drives it: tick() at most once a second. The DOM is touched only when a shown string changes;
// the weather icon canvas is redrawn only when the weather or day/night changes.

import { nowMs, kyiv, fmtDateUk } from '../time/kyiv.js';
import { drawMoon } from '../time/moon.js';

const MINUS = '\u2212';
const fmtTemp = (t) => {
  const n = Math.round(Number(t));
  return Number.isFinite(n) ? (n < 0 ? MINUS + -n : n > 0 ? '+' + n : '0') + '°' : '';
};
const pad = (n) => (n < 10 ? '0' : '') + n;

function sizeCanvas(cv) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(cv.clientWidth * dpr));
  const h = Math.max(1, Math.round(cv.clientHeight * dpr));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const ctx = cv.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

// ---- weather icon (canvas, no emoji: the TV font may lack them) ------------------------------
function weatherClass(kind = '', text = '') {
  const s = (kind + ' ' + text).toLowerCase();
  if (/thunder|storm|гроз/.test(s)) return 'storm';
  if (/sleet|мокр/.test(s)) return 'sleet';
  if (/snow|сніг|хуртов|завір/.test(s)) return 'snow';
  if (/drizzle|мряк|морос/.test(s)) return 'drizzle';
  if (/rain|shower|дощ|злив/.test(s)) return 'rain';
  if (/fog|mist|haze|туман|імл/.test(s)) return 'fog';
  if (/partly|few|scattered|мінлив|невелик/.test(s)) return 'partly';
  if (/cloud|overcast|хмар/.test(s)) return 'cloudy';
  if (/clear|sun|ясн|сонц/.test(s)) return 'clear';
  return 'cloudy';
}

function cloud(ctx, x, y, s, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x - s * 0.35, y + s * 0.05, s * 0.32, 0, Math.PI * 2);
  ctx.arc(x + s * 0.05, y - s * 0.12, s * 0.42, 0, Math.PI * 2);
  ctx.arc(x + s * 0.45, y + s * 0.08, s * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(x - s * 0.35, y + s * 0.05, s * 0.8, s * 0.33);
}
function sun(ctx, x, y, r) {
  ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = r * 0.28; ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    ctx.moveTo(x + Math.cos(a) * r * 1.45, y + Math.sin(a) * r * 1.45);
    ctx.lineTo(x + Math.cos(a) * r * 1.9, y + Math.sin(a) * r * 1.9);
  }
  ctx.stroke();
  ctx.fillStyle = '#ffd23f';
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
}
function drawWeatherIcon(cv, cls, night) {
  const { ctx, w, h } = sizeCanvas(cv);
  const s = Math.min(w, h), cx = w / 2, cy = h / 2;
  const light = '#eef3f8', grey = '#b9c4d0';
  if (cls === 'clear') {
    if (night) drawMoon(ctx, cx, cy, s * 0.36, { phase: 0.2, illum: 0.35 }, { craters: false, earthshine: 0 });
    else sun(ctx, cx, cy, s * 0.22);
    return;
  }
  if (cls === 'partly') {
    if (night) drawMoon(ctx, cx - s * 0.14, cy - s * 0.14, s * 0.24, { phase: 0.2, illum: 0.35 }, { craters: false, earthshine: 0 });
    else sun(ctx, cx - s * 0.14, cy - s * 0.16, s * 0.16);
    cloud(ctx, cx + s * 0.06, cy + s * 0.1, s * 0.5, light);
    return;
  }
  if (cls === 'fog') {
    ctx.strokeStyle = light; ctx.lineCap = 'round'; ctx.lineWidth = s * 0.09;
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const y = cy - s * 0.24 + i * s * 0.24, o = (i % 2) * s * 0.1;
      ctx.moveTo(cx - s * 0.36 + o, y); ctx.lineTo(cx + s * 0.36 - o * 0.5, y);
    }
    ctx.stroke();
    return;
  }
  const cy0 = cls === 'cloudy' ? cy + s * 0.04 : cy - s * 0.12;
  cloud(ctx, cx, cy0, s * 0.62, cls === 'storm' ? grey : light);
  if (cls === 'cloudy') return;
  const top = cy0 + s * 0.3;
  if (cls === 'storm') {
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath();
    ctx.moveTo(cx + s * 0.04, top); ctx.lineTo(cx - s * 0.12, top + s * 0.2); ctx.lineTo(cx, top + s * 0.2);
    ctx.lineTo(cx - s * 0.08, top + s * 0.38); ctx.lineTo(cx + s * 0.14, top + s * 0.14); ctx.lineTo(cx + s * 0.02, top + s * 0.14);
    ctx.closePath(); ctx.fill();
    return;
  }
  for (let i = 0; i < 3; i++) {
    const x = cx - s * 0.22 + i * s * 0.22, y = top + s * 0.1 + (i % 2) * s * 0.08;
    const snowy = cls === 'snow' || (cls === 'sleet' && i === 1);
    if (snowy) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(x, y, s * 0.065, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.strokeStyle = '#8fd0ff'; ctx.lineCap = 'round';
      ctx.lineWidth = cls === 'drizzle' ? s * 0.06 : s * 0.08;
      const len = cls === 'drizzle' ? s * 0.07 : s * 0.15;
      ctx.beginPath(); ctx.moveTo(x + len * 0.3, y - len / 2); ctx.lineTo(x - len * 0.3, y + len / 2); ctx.stroke();
    }
  }
}

// ---- widget ------------------------------------------------------------------------------
const TEMPLATE = `
  <div class="sky-clock"><span class="sky-hh">--</span><span class="sky-colon">:</span><span class="sky-mm">--</span></div>
  <div class="sky-date">&nbsp;</div>
  <div class="sky-weather" hidden><canvas class="sky-wicon"></canvas><span class="sky-wtext"></span><small class="sky-wrange"></small></div>
`;

export function mountSkyWidget(rootEl) {
  if (!rootEl) return { tick() {}, setWeather() {} };
  rootEl.classList.add('sky');
  rootEl.setAttribute('aria-hidden', 'true');
  rootEl.innerHTML = TEMPLATE;
  const q = (s) => rootEl.querySelector(s);
  const el = {
    hh: q('.sky-hh'), mm: q('.sky-mm'), date: q('.sky-date'),
    weather: q('.sky-weather'), wicon: q('.sky-wicon'), wtext: q('.sky-wtext'), wrange: q('.sky-wrange'),
  };
  const shown = new Map();           // element → last text, so we write the DOM only on change
  const put = (node, text) => {
    if (shown.get(node) === text) return;
    shown.set(node, text);
    node.textContent = text;
  };

  let weather = null, wIconKey = '', hourKey = '';

  function updateWeatherIcon(k) {
    if (!weather) return;
    const night = k.h < 6 || k.h >= 20;
    const key = weatherClass(weather.current?.kind, weather.current?.text) + (night ? 'n' : 'd');
    if (key === wIconKey) return;
    wIconKey = key;
    drawWeatherIcon(el.wicon, key.slice(0, -1), night);
  }

  function tick() {
    const now = nowMs();
    const k = kyiv(now);
    put(el.hh, pad(k.h));
    put(el.mm, pad(k.mi));
    put(el.date, fmtDateUk(k));
    const hk = k.dateKey + 'T' + k.h;
    if (hk !== hourKey) { hourKey = hk; updateWeatherIcon(k); }   // day/night icon swap
  }

  function setWeather(w) {
    if (!w || !w.current) return;
    weather = w;
    const cur = w.current;
    const parts = [w.city || '', fmtTemp(cur.temp), (cur.text || '').toLowerCase()].filter(Boolean);
    put(el.wtext, parts.join(' · '));
    const t = w.today;
    put(el.wrange, t && Number.isFinite(+t.min) && Number.isFinite(+t.max)
      ? `${fmtTemp(t.min)}…${fmtTemp(t.max)}` : '');
    if (el.weather.hidden) el.weather.hidden = false;
    wIconKey = '';
    updateWeatherIcon(kyiv(nowMs()));
  }

  tick();
  return { tick, setWeather };
}
