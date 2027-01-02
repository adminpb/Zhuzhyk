import { nowMs, syncServerTime } from './time/kyiv.js';

const DONE = 'zhuzhyk.timers.done';
const GRACE_MS = 5 * 60000;

export function countdown(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const pad = (n) => String(n).padStart(2, '0');
  return (hours ? hours + ':' : '') + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60);
}

/** The PC owns the deadlines. Keep counting through a lost connection and acknowledge on reconnect. */
export function createTimers(element, env) {
  let items = [];
  let done = [];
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

  function tick() {
    if (!items.length) return;
    const now = nowMs();
    const due = items.filter((t) => t.at <= now);
    if (due.length && env.ready()) {
      const names = due.filter((t) => now - t.at <= GRACE_MS).map((t) => t.name);
      if (names.length) env.ring(names);
      const ids = due.map((t) => t.id);
      done = done.concat(ids).slice(-24);
      try { localStorage.setItem(DONE, JSON.stringify(done)); } catch { /* keep in memory */ }
      items = items.filter((t) => t.at > now);
      render();
      env.done(ids);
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
    render();
    tick();
  }

  setInterval(tick, 500);
  return { update };
}
