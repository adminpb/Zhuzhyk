// Real time in the home's time zone (TIMEZONE on the PC), independent of the TV's own (often wrong) clock
// and timezone.
// main.js feeds syncServerTime() with server_time from the server; nowMs() is then trusted time.

let offset = 0;        // trusted epoch ms − Date.now()
let synced = false;
let precise = false;   // a time.ping round trip has set the offset (to a few ms, not a message's travel time)
let preciseAt = -1e12; // performance.now() of that sample: monotonic, untouched by the TV adjusting its clock
const PRECISE_HOLD_MS = 30 * 60e3;

/** Call right on receipt of a server message carrying server_time (epoch ms, or seconds). Coarse: it includes
 *  however long the message travelled, so it never overrides a fresh precise sample unless it is clearly off. */
export function syncServerTime(epochMs) {
  let v = Number(epochMs);
  if (!Number.isFinite(v) || v <= 0) return;
  if (v < 1e11) v *= 1000;                          // tolerate epoch seconds
  const next = v - Date.now();
  if (precise && performance.now() - preciseAt < PRECISE_HOLD_MS && Math.abs(next - offset) < 2000) return;
  if (synced && Math.abs(next - offset) < 1000) return;   // ignore network jitter < 1 s
  offset = next;
  synced = true;
}

/** The best estimate of the server's NTP time right now (time.ping: server_time + rtt/2). Always applied. */
export function syncPrecise(serverNowMs) {
  const v = Number(serverNowMs);
  if (!Number.isFinite(v) || v < 1e11) return;
  offset = v - Date.now();
  synced = true;
  precise = true;
  preciseAt = performance.now();
}

export const isTimeSynced = () => synced;
export const isPreciseSynced = () => precise;
/** trusted − TV clock, ms: a trusted instant t happens at TV time t − clockOffset() (the native alarm). */
export const clockOffset = () => offset;
export const nowMs = () => Date.now() + offset;

// ---- the home's wall clock (TIMEZONE on the PC; Europe/Kyiv until the server says otherwise) ------------
// Cheap by design: Intl is asked only for the zone's UTC offset, once per 15-minute slice of time (DST changes
// fall on such boundaries), and the fields are plain UTC arithmetic on ms + offset. No per-frame Intl calls.
const DEFAULT_TZ = 'Europe/Kyiv';
const SLICE_MS = 15 * 60e3;
let zone = DEFAULT_TZ;
let fmt = null;
const offsets = new Map();          // slice index -> zone offset (ms) for that slice
const zoneListeners = new Set();

function makeFmt(tz) {
  for (const name of tz === 'Europe/Kyiv' ? ['Europe/Kyiv', 'Europe/Kiev'] : [tz]) {
    try {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: name, hourCycle: 'h23',
        year: 'numeric', month: 'numeric', day: 'numeric',
        hour: 'numeric', minute: 'numeric', second: 'numeric',
      });
    } catch { /* unknown zone or no ICU data */ }
  }
  return null;
}
fmt = makeFmt(zone);

// Fallback without ICU tz data: EET/EEST by the EU rule (last Sunday of March/October, 01:00 UTC) for Kyiv,
// the TV's own offset for any other zone.
function lastSundayUtc(y, m) {   // m: 0-based month; returns ms of that Sunday 01:00 UTC
  const d = new Date(Date.UTC(y, m + 1, 0, 1));
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d.getTime();
}
function manualOffset(ms) {
  if (zone !== DEFAULT_TZ) return -new Date(ms).getTimezoneOffset() * 60e3;
  const y = new Date(ms).getUTCFullYear();
  return (ms >= lastSundayUtc(y, 2) && ms < lastSundayUtc(y, 9) ? 3 : 2) * 3600e3;
}

/** The zone's offset from UTC (ms) at an instant. */
export function zoneOffset(ms = nowMs()) {
  const slice = Math.floor(ms / SLICE_MS);
  let off = offsets.get(slice);
  if (off !== undefined) return off;
  if (fmt) {
    const at = slice * SLICE_MS;                  // the slice's start: whole seconds, the offset holds through it
    const f = {};
    for (const p of fmt.formatToParts(at)) if (p.type !== 'literal') f[p.type] = +p.value;
    off = Date.UTC(f.year, f.month - 1, f.day, f.hour % 24, f.minute, f.second) - at;
    if (!Number.isFinite(off)) off = manualOffset(ms);
  } else off = manualOffset(ms);
  if (offsets.size > 256) offsets.clear();
  offsets.set(slice, off);
  return off;
}

/** The IANA zone the clocks show. */
export const timeZone = () => zone;

/** Switch every clock to another IANA zone (from the server's TIMEZONE). False for a zone the TV does not know. */
export function setTimeZone(tz) {
  const name = String(tz || '').trim();
  if (!name || name === zone) return false;
  const f = makeFmt(name);
  if (!f) return false;
  zone = name; fmt = f;
  offsets.clear();
  lastSec = NaN; lastK = null;
  for (const fn of zoneListeners) { try { fn(zone); } catch { /* a listener must not break the others */ } }
  return true;
}
/** fn(zone) after the zone changes (e.g. to repaint something that is drawn only once a day). */
export function onTimeZone(fn) { zoneListeners.add(fn); return () => zoneListeners.delete(fn); }

let lastSec = NaN, lastK = null;
const pad = (n) => (n < 10 ? '0' : '') + n;

/** The home's wall-clock fields for an epoch ms (default: trusted now). Cached per second. */
export function zoned(ms = nowMs()) {
  const sec = Math.floor(ms / 1000);
  if (sec === lastSec) return lastK;
  const t = new Date(ms + zoneOffset(ms));
  const f = {
    y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(),
    h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds(), dow: (t.getUTCDay() + 6) % 7,
  };
  f.hourFloat = f.h + f.mi / 60 + f.s / 3600;
  f.dateKey = `${f.y}-${pad(f.mo)}-${pad(f.d)}`;
  lastSec = sec; lastK = f;
  return f;
}
/** Kept for the existing callers: the home's time (it was always Kyiv before TIMEZONE). */
export const kyiv = zoned;

/** Whole calendar days from dateKey a to dateKey b ('YYYY-MM-DD'). */
export function dayDiff(a, b) {
  const pa = a.split('-'), pb = b.split('-');
  return Math.round((Date.UTC(+pb[0], pb[1] - 1, +pb[2]) - Date.UTC(+pa[0], pa[1] - 1, +pa[2])) / 864e5);
}

export const WEEKDAYS_UK = ['понеділок', 'вівторок', 'середа', 'четвер', 'п’ятниця', 'субота', 'неділя'];
export const WEEKDAYS_SHORT_UK = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'нд'];
export const MONTHS_GEN_UK = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня',
  'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
export const WEEKDAYS_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

// The language of dates on screen (the server's DEFAULT_LANGUAGE): Ukrainian, else English.
let dateLang = 'uk';
export const dateLanguage = () => dateLang;
/** 'uk' keeps Ukrainian dates; any other language shows English ones. True when it changed. */
export function setDateLanguage(lang) {
  if (!lang) return false;                       // an older server says nothing: keep what we have
  const next = String(lang || '').slice(0, 2).toLowerCase() === 'uk' ? 'uk' : 'en';
  if (next === dateLang) return false;
  dateLang = next;
  for (const fn of zoneListeners) { try { fn(zone); } catch { /* ignore */ } }   // same repaint hook
  return true;
}

/** «середа, 17 грудня» / «Wednesday, 17 December» */
export function fmtDate(k = zoned()) {
  return dateLang === 'uk'
    ? `${WEEKDAYS_UK[k.dow]}, ${k.d} ${MONTHS_GEN_UK[k.mo - 1]}`
    : `${WEEKDAYS_EN[k.dow]}, ${k.d} ${MONTHS_EN[k.mo - 1]}`;
}
/** Kept for the existing callers. */
export const fmtDateUk = fmtDate;
