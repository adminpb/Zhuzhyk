import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAlarm, wakeAction } from '../../frontend/src/alarm.js';
import { countdown, createTimers } from '../../frontend/src/timers.js';

test('only explicit wake, stop and bounded snooze requests count', () => {
  assert.equal(wakeAction('Жужику, ще п’ять хвилин!'), 5);
  assert.equal(wakeAction("Ще п'ятнадцять хвилин, будь ласка."), 15);
  assert.equal(wakeAction('Відклади будильник на 10 хв.'), 10);
  assert.equal(wakeAction('Я вже встала.'), 'awake');
  assert.equal(wakeAction('Прокинувся!'), 'awake');
  assert.equal(wakeAction('Вимкни будильник'), 'stop');
  for (const phrase of ['', 'Дякую.', 'Він уже встав?', 'Ще 0 хвилин', 'Ще 61 хвилину', 'Ще п’ять ложок']) {
    assert.equal(wakeAction(phrase), null);
  }
});

test('countdown rounds up and stops at zero', () => {
  assert.equal(countdown(3661000), '1:01:01');
  assert.equal(countdown(1), '00:01');
  assert.equal(countdown(-1), '00:00');
});

test('output handover pauses ringing without clearing the alarm or marking it done', (t) => {
  const noop = () => {};
  const sent = [];
  globalThis.window = {};
  globalThis.addEventListener = noop;
  t.after(() => { delete globalThis.window; delete globalThis.addEventListener; });
  const interval = t.mock.method(globalThis, 'setInterval', noop);
  const scheduled = t.mock.method(globalThis, 'setTimeout', noop);
  const stopPhrase = t.mock.fn();
  const alarm = createAlarm({
    native: { isNative: false, takePendingAlarm: noop, cancelAlarm: noop, scheduleAlarm: noop, setVolume: noop, on: noop },
    face: { setEmotion: noop, gesture: noop }, head: { sparkle: noop }, clockGroup: { add: noop },
    wake: noop, say: () => stopPhrase, paused: () => false, send: (...args) => sent.push(args), hint: noop,
  }, { show: noop, hide: noop, setRinging: noop });
  const at = Date.now() - 100;
  const check = interval.mock.calls[0].arguments[0];
  alarm.onUpdate({ at, server_time: at + 100 });
  alarm.setPrimary(true);
  check();
  assert.ok(alarm.ringing);
  scheduled.mock.calls[0].arguments[0]();  // the chime ended and the spoken phrase started
  alarm.setPrimary(false);
  assert.equal(stopPhrase.mock.callCount(), 1);
  check();
  assert.equal(alarm.ringing, false);
  assert.equal(alarm.state().alarm.at, at);
  assert.deepEqual(alarm.state().done, []);
  assert.deepEqual(sent, []);
  alarm.setPrimary(true);
  check();
  assert.ok(alarm.ringing);
  alarm.hear('Ще п’ять хвилин');
  assert.ok(alarm.ringing);
  assert.deepEqual(sent, [['alarm.snooze', { at, minutes: 5 }]]);
  alarm.onUpdate({ at: at + 300000, server_time: at + 100 });
  assert.equal(alarm.ringing, false);
  assert.equal(alarm.state().alarm.at, at + 300000);
});

test('simultaneous timers wait for speech and are acknowledged again after reconnect without repeating', (t) => {
  const now = 1800000000000;
  let ready = false;
  const announcements = [], acks = [];
  const interval = t.mock.method(globalThis, 'setInterval', () => 1);
  const row = () => ({ append() {}, textContent: '' });
  globalThis.document = { createElement: row };
  t.after(() => { delete globalThis.document; });
  const timers = createTimers(row(), {
    ready: () => ready,
    ring: (names) => announcements.push(names),
    done: (ids) => acks.push(ids),
  });
  const snapshot = { server_time: now, items: [
    { id: '1', name: 'Чай', at: now - 100 },
    { id: '2', name: 'Кава', at: now - 100 },
    { id: '3', name: 'Вчора', at: now - 600000 },
    { id: '4', name: 'Паста', at: now + 120000 },
  ] };
  timers.update(snapshot);
  assert.deepEqual(announcements, []);
  ready = true;
  interval.mock.calls[0].arguments[0]();
  timers.update(snapshot);
  assert.deepEqual(announcements, [['Чай', 'Кава']]);
  assert.deepEqual(acks, [['1', '2', '3'], ['1', '2', '3']]);
});
