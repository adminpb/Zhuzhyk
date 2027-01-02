import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recoverUpdate, updateIntent, updateMaySpeak, updateMessage } from '../../frontend/src/updates.js';

test('recognizes complete update commands only', () => {
  for (const phrase of ['Жужику, оновись!', 'Перевір оновлення.', 'Жужік, оновися, будь ласка', 'Чи є оновлення?']) {
    assert.equal(updateIntent(phrase), 'check');
  }
  assert.equal(updateIntent('Яка в тебе версія?'), 'version');
  for (const phrase of ['онови список', 'не оновись', 'оновись з https://example.com', 'скажи, що є оновлення']) {
    assert.equal(updateIntent(phrase), null);
  }
});

test('the passive room mic allows updates but no interrupting speech, alarms or sleep', () => {
  const free = { state: 'idle', listenMode: 'wake' };
  assert.equal(updateMaySpeak(free), true);
  for (const patch of [{ paused: true }, { state: 'sleeping' }, { busy: true }, { listenMode: 'push' }, { listenMode: 'follow' }]) {
    assert.equal(updateMaySpeak({ ...free, ...patch }), false);
  }
});

test('spoken status distinguishes download, installed version and errors', () => {
  assert.match(updateMessage({ code: 'current', version: '2.4.1' }), /2\.4\.1/);
  assert.match(updateMessage({ code: 'downloading', version: '2.4.2' }), /2\.4\.2/);
  for (const code of ['disabled', 'network', 'unauthorized', 'invalid', 'unavailable', 'download', 'rate_limited']) {
    assert.doesNotMatch(updateMessage({ code }), /Новішої немає|undefined/);
  }
});

test('keep verified downloads on temporary errors, never after denial or failed verification', () => {
  const apk = { version: '2.4.2' };
  for (const code of ['network', 'unavailable', 'rate_limited', 'download']) {
    assert.equal(recoverUpdate(code, () => apk), apk);
    assert.equal(recoverUpdate(code, () => null), null);
  }
  for (const code of ['disabled', 'unauthorized', 'invalid', 'configuration', 'current']) {
    assert.equal(recoverUpdate(code, () => apk), null);
  }
});
