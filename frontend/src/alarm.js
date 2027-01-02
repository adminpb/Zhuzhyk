// The alarm clock: «Жужику, розбуди мене завтра о сьомій». The PC keeps the alarm (alarm.update, NTP time);
// the TV shows it on a little tag under the wall clock and, at the time, turns the TV volume to 15, wakes
// Жужик, plays a soft chime and wakes the person (the phrase Claude chose), repeating every minute up to five
// times until a deliberate acknowledgement. A snooze replaces the alarm on the PC before it stops here.
// Backup: the TV app's own AlarmManager alarm brings the app forward if the page is paused or in the background.

import { nowMs, kyiv, dayDiff, syncServerTime, isTimeSynced, clockOffset } from './time/kyiv.js';
import { createAlarmPlaque } from './ui/alarmplaque.js';
import { playChime, stopChime } from './audio/chime.js';

const STORE = 'zhuzhyk.alarm';            // the last alarm the PC told us about (rings even if the PC is down)
const DONE = 'zhuzhyk.alarm.done';        // alarms already dealt with: a reload must not ring them again
const ALARM_VOLUME = 15;                  // asked for explicitly: the TV volume before he wakes you
const RINGS = 5, EVERY_MS = 60e3, LAST_WAIT_MS = 45e3;
const LATE_MAX_MS = 30 * 60e3;            // more than this late (the TV was off): missed, not rung
const NATIVE_WAIT_MS = 4000;              // a native ring on a fresh page: wait this long for the PC's word

const HOURS = ['дванадцята', 'перша', 'друга', 'третя', 'четверта', 'п’ята', 'шоста', 'сьома', 'восьма',
  'дев’ята', 'десята', 'одинадцята'];
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const pad = (n) => (n < 10 ? '0' : '') + n;

// Follow-up rings: gentler or funnier each time (n = 1..4).
const AGAIN = [
  [(t) => `Агов, соню! Вставай, уже ${t}!`, () => 'Агов! Ти ще спиш? Час прокидатися!'],
  [() => 'Жужик не відчепиться! Прокидайся, бо проспиш усе найцікавіше!', () => 'Ну вставай уже… Я тобі навіть сонечко намалюю!'],
  [() => 'Ку-ку! Це знову я! Хоч одним оком глянь на мене!', () => 'Підйом-підйом! Ковдра не втече, а день — може!'],
  [() => 'Останній дзвоник! Вставай, мій хороший!', () => 'Я вже засмучуюсь… Ну прокинься, будь ласка!'],
];
const MOODS = [['sleepy', 'stretch'], ['happy', 'small_wave'], ['happy', 'wiggle'], ['playful', 'giggle'], ['excited', 'hop']];

const MINUTES = new Map(Object.entries({
  одну: 1, дві: 2, три: 3, чотири: 4, "п'ять": 5, десять: 10, "п'ятнадцять": 15, двадцять: 20, тридцять: 30,
}));

/** Match complete replies only. A microphone opening or a fragment of conversation is not an acknowledgement. */
export function wakeAction(text) {
  const words = text.toLowerCase().replace(/[’ʼ`]/g, "'").replace(/[^\p{L}\d']+/gu, ' ').trim()
    .replace(/^жужик[у]? /, '').replace(/ будь ласка$/, '');
  if (/^(?:я )?(?:(?:вже|уже) )?(?:встав|встала|встаю|прокинувся|прокинулася|прокинулась|не сплю)$/.test(words)) return 'awake';
  if (/^(?:стоп|досить|(?:вимкни|скасуй|зупини) будильник)$/.test(words)) return 'stop';
  const match = /^(?:ще|іще|відклади(?: будильник)? на) ([\p{L}\d']+)(?: хв(?:илин[иу]?)?)?$/u.exec(words);
  if (!match) return null;
  const minutes = MINUTES.get(match[1]) || Number(match[1]);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 60 ? minutes : null;
}

/** «07:00» -> words he can say: «сьома», «сьома тридцять». */
function spokenTime(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
  if (!m) return hhmm || '';
  const h = +m[1], mi = +m[2];
  return mi === 0 ? HOURS[h % 12] : `${HOURS[h % 12]} ${mi < 10 ? `нуль ${mi}` : mi}`;
}

function firstPhrase(a) {
  if (a.message) return a.message;
  const h = +((a.time || '').split(':')[0]);
  const hi = h >= 4 && h < 12 ? 'Доброго ранку!' : h >= 12 && h < 18 ? 'Добрий день!' : 'Агов!';
  return `${hi} Час вставати — вже ${spokenTime(a.time)}!`;
}

const hhmm = (at) => { const k = kyiv(at); return `${pad(k.h)}:${pad(k.mi)}`; };

function readJson(key, dflt) { try { const v = JSON.parse(localStorage.getItem(key)); return v ?? dflt; } catch { return dflt; } }

/**
 * env: { THREE, clockGroup, effects, native, send(type, payload), say(text, lang, emotion, gesture),
 *        wake() (wake him if asleep, close the sleeping mic), paused(), face, head, morning() (queue the
 *        morning weather word), log(level, msg) }
 * -> { onUpdate(p), onNativeRing(at), interaction(kind), frame(dt), ringNow(real), stop(), state(), plaque }
 */
export function createAlarm(env, plaque = createAlarmPlaque(env.THREE)) {
  const { native, face, head } = env;
  const log = env.log || (() => {});
  env.clockGroup.add(plaque.group);

  let alarm = null;            // { at, time, message, who }
  let known = false;           // the PC has told this page what the alarm is (since it loaded)
  let primary = native.isNative;  // a cached alarm is the TV's offline backup
  let ringing = null;          // { at, n, test, startedAt, next, sayT, a }
  let requested = null;        // a native ring waiting to start: { at, since }
  let done = readJson(DONE, []);
  if (!Array.isArray(done)) done = [];
  const isDone = (at) => done.includes(at);
  function markDone(at) {
    if (isDone(at)) return;
    done = [...done.slice(-5), at];
    try { localStorage.setItem(DONE, JSON.stringify(done)); } catch { /* full */ }
  }

  // what the TV knew before this page loaded: it still rings if the PC is asleep
  {
    const s = native.isNative ? readJson(STORE, null) : null;
    if (s && Number.isFinite(s.at) && !isDone(s.at) && Date.now() - s.at < LATE_MAX_MS) alarm = s;
  }

  function caption(at) {
    if (ringing) return 'підйом!';
    const d = dayDiff(kyiv().dateKey, kyiv(at).dateKey);
    if (d <= 0) return 'сьогодні';
    if (d === 1) return 'завтра';
    const k = kyiv(at);
    return `${pad(k.d)}.${pad(k.mo)}`;
  }

  function showPlaque() {
    if (!alarm) { if (!ringing) plaque.hide(); return; }
    plaque.show(alarm.time || hhmm(alarm.at), caption(alarm.at));
  }

  let schedOffset = null;      // clockOffset() the native alarm was scheduled with
  function scheduleNative() {
    schedOffset = clockOffset();
    if (primary && alarm && !ringing && !isDone(alarm.at)) native.scheduleAlarm(alarm.at - schedOffset, alarm.at);
    else native.cancelAlarm();
  }

  /** alarm.update from the PC: { at|null, time, message, who, server_time }. */
  function onUpdate(p) {
    if (!p) return;
    syncServerTime(p.server_time);
    known = true;
    const at = Number(p.at);
    if (!p.at || !Number.isFinite(at)) {
      if (ringing && !ringing.test) finish('cleared', false);   // switched off elsewhere: just stop
      alarm = null;
      try { localStorage.removeItem(STORE); } catch { /* ignore */ }
      plaque.hide();
      native.cancelAlarm();
      return;
    }
    if (ringing && !ringing.test && ringing.at !== at) {
      finish('replaced', false);
      env.hint(`Наступний сигнал о ${p.time || hhmm(at)}`);
    }
    alarm = { at, time: p.time || hhmm(at), message: p.message || '', who: p.who || '' };
    try { if (native.isNative) localStorage.setItem(STORE, JSON.stringify(alarm)); } catch { /* ignore */ }
    if (isDone(at) && !(ringing && ringing.at === at)) {
      env.send('alarm.done', { at });    // dealt with while the PC could not hear us: tell it again
      plaque.hide();
      native.cancelAlarm();
      return;
    }
    showPlaque();
    scheduleNative();
    log('info', `alarm ${alarm.time} (${caption(at)})`);
  }

  /** The TV app's own alarm fired (or the app was started by it). */
  function onNativeRing(at) {
    at = Number(at);
    native.takePendingAlarm();
    if (!Number.isFinite(at) || at <= 0 || isDone(at) || (ringing && ringing.at === at)) return;
    log('info', 'alarm: native ring');
    requested = { at, since: performance.now() };
    check();
  }

  function startRing(at, test = false) {
    if (ringing) return;
    if (!test && isDone(at)) return;
    requested = null;
    const a = alarm && alarm.at === at ? alarm : { at, time: hhmm(at), message: '', who: '' };
    ringing = { at, n: 0, test, startedAt: performance.now(), next: 0, sayT: 0, a };
    log('info', `alarm ringing ${a.time}${test ? ' (test)' : ''}`);
    if (!test) native.cancelAlarm();      // the JS side has it: no second ring from the TV app
    native.setVolume(ALARM_VOLUME);       // FIRST: the TV volume to 15, as asked
    plaque.show(a.time, 'підйом!');
    plaque.setRinging(true);
    ringOnce();
  }

  function ringOnce() {
    const r = ringing;
    if (!r) return;
    const n = r.n++;
    env.wake();                           // asleep? up he gets (and the sleeping mic closes)
    const [emotion, gesture] = MOODS[n % MOODS.length];
    face.setEmotion(emotion, 6);
    face.gesture(n === 0 ? 'stretch' : 'hop');
    head.sparkle(1);
    const len = playChime(n === 0 ? 0 : 1);
    const text = n === 0 ? firstPhrase(r.a) : pick(AGAIN[Math.min(n - 1, AGAIN.length - 1)])(spokenTime(r.a.time));
    r.sayT = setTimeout(() => {
      if (ringing === r) r.stopPhrase = env.say(text, 'uk', emotion, gesture);
    }, len + 250);
    r.next = r.n < RINGS ? setTimeout(ringOnce, EVERY_MS) : setTimeout(() => finish('unanswered'), LAST_WAIT_MS);
  }

  /** Ringing ends: someone reacted, nobody did after five rings, or the PC cleared the alarm. */
  function finish(reason, report = true) {
    const r = ringing;
    if (!r) return;
    ringing = null;
    clearTimeout(r.next); clearTimeout(r.sayT);
    stopChime();
    r.stopPhrase?.();
    plaque.setRinging(false);
    log('info', `alarm finished: ${reason}`);
    if (r.test || reason === 'handover') { showPlaque(); return; }
    markDone(r.at);
    if (report) env.send('alarm.done', { at: r.at });
    if (alarm && alarm.at === r.at) { alarm = null; try { localStorage.removeItem(STORE); } catch { /* ignore */ } }
    plaque.hide();
  }

  function hear(text) {
    if (!ringing) return false;
    const action = wakeAction(text);
    if (!action) return false;
    if (typeof action === 'number') {
      if (ringing.test) finish('test snooze', false);
      else if (!env.send('alarm.snooze', { at: ringing.at, minutes: action })) {
        env.hint('Немає зв’язку з ПК. Будильник досі активний.');
      }
    } else {
      finish(action);
      if (action === 'awake') env.morning();
    }
    return true;
  }

  /** A deliberate key or touch on the page. */
  function interaction(kind = 'touch') {
    if (!ringing || (kind === 'pointer' && performance.now() - ringing.startedAt < 800)) return;
    finish(`interaction (${kind})`);
    face.setEmotion('happy', 4);
    head.sparkle(0.8);
  }

  /** Once a second (timers run even when the TV app is in the background and nothing is drawn). */
  function check() {
    if (env.effects && env.effects.night !== undefined) plaque.setDim(env.effects.night);
    if (ringing || !primary) return;
    if (requested) {
      const r = requested;
      if (known && (!alarm || alarm.at !== r.at)) { requested = null; log('info', 'alarm: native ring for an alarm no longer set'); }
      else if (!env.paused() && (known || performance.now() - r.since > NATIVE_WAIT_MS)) { startRing(r.at); return; }
    }
    if (!alarm) return;
    if (!isTimeSynced() && performance.now() < 60e3) return;   // give the PC a moment to tell the real time
    const now = nowMs(), at = alarm.at;
    if (now < at) {
      plaque.setCaption(caption(at));
      if (schedOffset !== null && Math.abs(clockOffset() - schedOffset) > 2000) scheduleNative();   // re-synced: re-aim
      return;
    }
    if (isDone(at)) { plaque.hide(); return; }
    if (now - at > LATE_MAX_MS) {
      log('info', `alarm ${alarm.time} missed by ${Math.round((now - at) / 60e3)} min`);
      markDone(at);
      env.send('alarm.done', { at });
      alarm = null;
      plaque.hide();
      native.cancelAlarm();
      return;
    }
    if (env.paused()) return;             // the TV app's alarm brings it forward; or we ring when it comes back
    startRing(at);
  }
  setInterval(check, 1000);
  addEventListener('pointerdown', (e) => {
    if (!e.target?.closest?.('#chat, #disconnect')) interaction('pointer');
  }, { passive: true });
  native.on('alarm.ring', ({ at }) => onNativeRing(at));
  { const p = native.takePendingAlarm(); if (p) onNativeRing(p); }   // the app was started by its alarm
  showPlaque();

  return {
    get ringing() { return !!ringing; },
    setPrimary(active) {
      primary = active;
      if (!active && ringing) finish('handover', false);
      scheduleNative();
    },
    hear,
    onUpdate,
    onNativeRing,
    interaction,
    frame: (dt) => plaque.update(dt),
    /** Test: ring now. real=false never reports alarm.done nor marks anything done. */
    ringNow: (real = false) => { if (ringing) finish('restart', false); startRing(alarm ? alarm.at : nowMs(), !real || !alarm); return true; },
    stop: () => finish('stop', !!(ringing && !ringing.test)),
    /** Test: show the tag with any time («07:30»), no alarm behind it. */
    preview: (time = hhmm(nowMs() + 3600e3), cap = 'завтра') => plaque.show(time, cap),
    hide: () => showPlaque(),
    state: () => ({
      alarm, known, requested,
      ringing: ringing && { at: ringing.at, n: ringing.n, test: ringing.test },
      done: [...done], plaque: plaque.visible, now: nowMs(), synced: isTimeSynced(),
    }),
    plaque,
  };
}
