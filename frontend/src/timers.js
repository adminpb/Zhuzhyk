import { nowMs, syncServerTime } from './time/kyiv.js';

const DONE = 'zhuzhyk.timers.done';
const GRACE_MS = 5 * 60000;
const RINGS = 4;               // the cook may be in another room
const EVERY_MS = 30000;

export function countdown(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const pad = (n) => String(n).padStart(2, '0');
  return (hours ? hours + ':' : '') + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60);
}

/** Whole replies that only mean "I heard it". Anything else said to him is a request of its own. */
export function timerStop(text) {
  const words = text.toLowerCase().replace(/[’ʼ`]/g, "'").replace(/[^\p{L}\d']+/gu, ' ').trim()
    .replace(/^(?:жу+[жчш]+[иі]ку?|шушику?|жужика?|zhuzhyk) /, '').replace(/ будь ласка$/, '');
  return /^(?:стоп|досить|годі|(?:я )?(?:вже )?(?:чую|почув|почула|йду|іду)|(?:вимкни|зупини) (?:таймер|сигнал))$/.test(words);
}

/** The PC owns the deadlines. Keep counting through a lost connection and acknowledge on reconnect.
 *  A finished timer rings up to four times, every 30 s, until stop(). Only then the PC is told (timers.done), so after
 *  a handover the other device goes on ringing.
 *  env: ready() = he may speak now, ring(names, again) -> a function that cuts it short, done(ids) */
export function createTimers(element, env) {
  let items = [];
  let done = [];
  let hush = null;             // cuts the chime and the phrase of the last ring short
  const rings = new Map();     // id of a ringing timer -> { n: rings so far, next: when it rings again }
  try {
    const saved = JSON.parse(localStorage.getItem(DONE));
    if (Array.isArray(saved)) done = saved;
  } catch { /* storage unavailable */ }

  function render() {
    element.textContent = '';
    for (const timer of items) {
      const row = document.createElement('div');
      const label = document.createElement('span');
      label.textContent = timer.name;
      const time = document.createElement('time');
      row.append(label, time);
      element.append(row);
      timer.display = time;
    }
  }

  function finish(ids) {
    done = done.concat(ids).slice(-24);
    try { localStorage.setItem(DONE, JSON.stringify(done)); } catch { /* keep in memory */ }
    for (const id of ids) rings.delete(id);
    items = items.filter((t) => !ids.includes(t.id));
    render();
    env.done(ids);
  }

  function silence() {
    const cut = hush;
    hush = null;
    cut?.();
  }

  /** Somebody heard it: a word, a key or a touch. */
  function stop() {
    if (!rings.size) return;
    silence();
    finish([...rings.keys()]);
  }

  function tick() {
    if (!items.length) return;
    const now = nowMs();
    const due = items.filter((t) => t.at <= now);
    if (due.length && env.ready()) {
      const over = due.filter((t) => {
        const r = rings.get(t.id);
        return now - t.at > GRACE_MS || (r && r.n >= RINGS && now >= r.next);
      });
      if (over.length) finish(over.map((t) => t.id));
      const left = due.filter((t) => !over.includes(t));
      if (left.some((t) => !rings.has(t.id) || (rings.get(t.id).n < RINGS && now >= rings.get(t.id).next))) {
        const again = left.every((t) => rings.has(t.id));
        for (const t of left) rings.set(t.id, { n: (rings.get(t.id)?.n || 0) + 1, next: now + EVERY_MS });
        hush = env.ring(left.map((t) => t.name), again);
      }
    }
    for (const t of items) {
      const value = countdown(t.at - now);
      if (t.display.textContent !== value) t.display.textContent = value;
    }
  }

  function update(snapshot) {
    syncServerTime(snapshot?.server_time);
    const all = snapshot?.items || [];
    const missed = all.filter((t) => done.includes(t.id)).map((t) => t.id);
    if (missed.length) env.done(missed);
    items = all.filter((t) => !done.includes(t.id));
    const rang = rings.size;
    for (const id of [...rings.keys()]) if (!items.some((t) => t.id === id)) rings.delete(id);
    if (rang && !rings.size) silence();   // stopped or cancelled on another device
    render();
    tick();
  }

  setInterval(tick, 500);
  return { get ringing() { return rings.size > 0; }, stop, update };
}
