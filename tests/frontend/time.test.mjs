import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAlarm, wakeAction } from '../../frontend/src/alarm.js';
import { countdown, createTimers, timerStop } from '../../frontend/src/timers.js';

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

/** A timer list on a clock the test moves: advance(ms) moves it and lets the page look once. */
function timerRoom(t) {
  const row = () => ({ append() {}, textContent: '' });
  globalThis.document = { createElement: row };
  t.after(() => { delete globalThis.document; });
  const interval = t.mock.method(globalThis, 'setInterval', () => 1);
  const room = { start: 1800000000000, ready: true, rings: [], acks: [], hush: t.mock.fn() };
  let now = room.start;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(performance, 'now', () => now - room.start);
  room.timers = createTimers(row(), {
    ready: () => room.ready,
    ring: (names, again) => { room.rings.push([names, again]); return room.hush; },
    done: (ids) => room.acks.push(ids),
  });
  const tick = interval.mock.calls[0].arguments[0];
  room.advance = (ms) => { now += ms; tick(); };
  room.update = (items) => room.timers.update({ server_time: now, items });
  return room;
}

test('a finished timer waits for speech, rings four times and is acknowledged again after reconnect', (t) => {
  const room = timerRoom(t);
  const at = room.start - 100;
  const items = [
    { id: '1', name: 'Чай', at }, { id: '2', name: 'Кава', at },
    { id: '3', name: 'Вчора', at: at - 600000 }, { id: '4', name: 'Паста', at: at + 3600000 },
  ];
  room.ready = false;
  room.update(items);
  assert.deepEqual(room.rings, []);
  room.ready = true;
  room.advance(500);
  assert.deepEqual(room.rings, [[['Чай', 'Кава'], false]]);
  assert.deepEqual(room.acks, [['3']]);   // too old to ring
  room.update(items.filter((i) => i.id !== '3'));   // a new list must not start the rings over
  room.advance(20000);
  assert.equal(room.rings.length, 1);
  for (let i = 0; i < 3; i++) room.advance(30000);
  assert.equal(room.rings.length, 4);
  assert.deepEqual(room.rings[3], [['Чай', 'Кава'], true]);
  assert.ok(room.timers.ringing);
  room.advance(30000);
  assert.equal(room.timers.ringing, false);
  assert.deepEqual(room.acks, [['3'], ['1', '2']]);
  room.update(items);
  room.advance(30000);
  assert.equal(room.rings.length, 4);
  assert.deepEqual(room.acks[2], ['1', '2', '3']);
});

test('a ringing timer stops when heard or cancelled elsewhere, and is left to the other device on handover', (t) => {
  const room = timerRoom(t);
  const tea = { id: 'a', name: 'Чай', at: room.start - 100 };
  room.timers.stop();   // nothing rings: a key or a touch means something else
  assert.deepEqual(room.acks, []);
  room.update([tea]);
  assert.ok(room.timers.ringing);
  room.timers.stop();
  assert.equal(room.hush.mock.callCount(), 1);
  assert.deepEqual(room.acks, [['a']]);
  room.advance(60000);
  assert.equal(room.rings.length, 1);

  room.update([{ ...tea, id: 'b' }]);
  room.update([]);   // «скасуй чай» on the phone
  assert.equal(room.timers.ringing, false);
  assert.equal(room.hush.mock.callCount(), 2);
  assert.equal(room.acks.length, 1);

  room.update([{ ...tea, id: 'c', at: room.start + 59000 }]);
  room.ready = false;   // the TV took over
  for (let i = 0; i < 4; i++) room.advance(30000);
  assert.equal(room.rings.length, 3);
  assert.equal(room.acks.length, 1);   // still on the PC, so the TV rings it
});

test('only whole replies stop a timer', () => {
  for (const phrase of ['Стоп', 'Жужику, стоп!', 'Досить.', 'Я вже йду', 'Чую', 'Вимкни таймер, будь ласка']) {
    assert.ok(timerStop(phrase), phrase);
  }
  for (const phrase of ['', 'Дякую.', 'Вимкни світло', 'Стоп-кадр', 'Чуєш мене?', 'Зупини музику', 'Постав ще на п’ять хвилин']) {
    assert.equal(timerStop(phrase), false, phrase);
  }
});
