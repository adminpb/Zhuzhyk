// One interface for the page whether it runs inside the TV app (window.ZhuzhykNative, Kotlin)
// or in a desktop browser preview (Web Speech API fallbacks).

const listeners = new Map();
function emit(type, payload) {
  for (const fn of listeners.get(type) || []) fn(payload || {});
  for (const fn of listeners.get('*') || []) fn(type, payload || {});
}

// Kotlin calls window.zhuzhykNative(type, payloadObject)
window.zhuzhykNative = (type, payload) => {
  if (typeof payload === 'string') { try { payload = JSON.parse(payload); } catch { payload = {}; } }
  emit(type, payload);
};
window.shushykNative = window.zhuzhykNative;   // TV apps from the time it was called Shushyk (com.shushyk.tv)

const N = window.ZhuzhykNative || window.ShushykNative;   // ShushykNative: TV apps from the time it was called Shushyk
export const isNative = !!N;

// ---------- the PC microphone (ears/ears.py): when it runs, it listens instead of the TV's own mic.
// The server relays its stt.* events as mic.event; inject() puts them on this same bus.
let pcMic = null;   // { send(type, payload) } while the PC mic is connected
export function setPcMic(sender) { pcMic = sender || null; }
export function hasPcMic() { return !!pcMic; }
export function inject(type, payload) { emit(type, payload); }
/** Drop a PC-mic recording without sending it (the TV went to standby). */
export function cancelPcListening() { if (pcMic) pcMic.send('mic.cancel'); }

export function on(type, fn) {
  if (!listeners.has(type)) listeners.set(type, []);
  listeners.get(type).push(fn);
}

const LANG_TAG = { uk: 'uk-UA', en: 'en-US', de: 'de-DE', pl: 'pl-PL' };

export function getConfig() {
  if (N) {
    try { return JSON.parse(N.getConfig()); } catch { /* fall through */ }
  }
  // Legacy preview links: clear the token from the address bar and history immediately.
  const q = new URLSearchParams(location.search);
  const invitation = new URLSearchParams(location.hash.slice(1)).get('pair');
  if (invitation) history.replaceState(null, '', location.pathname + location.search);
  if (q.get('token')) {
    sessionStorage.setItem('zhuzhyk.token', q.get('token'));
    q.delete('token');
    history.replaceState(null, '', location.pathname + (q.size ? '?' + q : '') + location.hash);
  }
  const wsProto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const origin = location.protocol.startsWith('http') ? location.host : '127.0.0.1:8000';
  return {
    httpUrl: `${location.protocol.startsWith('http') ? location.protocol : 'http:'}//${origin}`,
    wsUrl: `${wsProto}//${origin}/ws`,
    token: invitation ? '' : sessionStorage.getItem('zhuzhyk.token') || localStorage.getItem('zhuzhyk.token') || localStorage.getItem('shushyk.token') || '',
    invitation,
    room: q.get('room') === '1' && !sessionStorage.getItem('zhuzhyk.token')?.startsWith('zd_'),
    language: q.get('lang') || 'uk',
    quality: q.get('quality') || 'auto',
    subtitles: q.get('subtitles') !== '0',
    debug: q.has('debug'),
    micMode: 'android_stt',
    demo: q.has('demo'),   // preview without a server connection
  };
}

export function deviceInfo() {
  if (N) { try { return JSON.parse(N.getDeviceInfo()); } catch { /* ignore */ } }
  return { model: navigator.userAgent.split(') ')[0].split('(')[1] || 'browser', sdk: 0, webview: '' };
}

export function log(level, msg) {
  if (N) N.log(level, String(msg));
  else console[level === 'error' ? 'error' : 'log']('[ZHUZHYK]', msg);
}

// ---------- speech out
let webUtter = null;
export function speak(text, lang, id) {
  if (pcMic) pcMic.send('mic.handsfree_off');   // he must not hear himself (no echo cancelling)
  if (N) { N.speak(text, lang || 'uk', id); return; }
  if (!('speechSynthesis' in window)) { emit('tts.error', { id, code: 'unsupported' }); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/\[[^\]]{0,40}\]/g, ' '));
  u.lang = LANG_TAG[lang] || lang;
  const voice = speechSynthesis.getVoices().find((v) => v.lang.startsWith(lang));
  if (voice) u.voice = voice;
  u.onstart = () => emit('tts.start', { id });
  u.onboundary = (e) => { if (e.name === 'word' || e.charLength) emit('tts.word', { id, start: e.charIndex, end: e.charIndex + (e.charLength || 1) }); };
  u.onend = () => emit('tts.done', { id });
  u.onerror = (e) => emit('tts.error', { id, code: e.error });
  webUtter = u;
  speechSynthesis.speak(u);
}

/** His voice begins / ends on the TV: the PC mic listens for somebody interrupting him (stt.barge).
 *  strict: he was cut short by a noise a moment ago, so it takes a clearer voice now. */
export function voiceStarted(strict) { if (pcMic) pcMic.send('mic.speaking', { strict: !!strict }); }
export function voiceEnded() { if (pcMic) pcMic.send('mic.spoken'); }

export function stopSpeaking() {
  if (N) N.stopSpeaking();
  else if ('speechSynthesis' in window) speechSynthesis.cancel();
}

// ---------- speech in
let rec = null;
export function canListen() {
  return !!pcMic || !!N || !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/** The TV app can keep the PC mic open without a button press (answer window, wake by voice). */
export function canListenHandsFree() {
  return !!pcMic || !!(N && typeof N.listenMode === 'function');
}

/** mode: 'push' (button), 'follow' (answer window after a question), 'wake' (asleep, waits for a voice). */
export function listen(lang, mode = 'push') {
  if (pcMic) { pcMic.send('mic.listen', { lang: lang || 'uk', mode }); return; }
  if (N) {
    if (mode === 'push') N.listen(lang || 'uk');
    else if (canListenHandsFree()) N.listenMode(lang || 'uk', mode);
    return;
  }
  if (mode !== 'push') return;   // the browser preview only listens on request
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { emit('stt.error', { code: -1, message: 'no recognizer in this browser' }); emit('stt.end'); return; }
  rec = new SR();
  rec.lang = LANG_TAG[lang] || lang;
  rec.interimResults = true;
  rec.onstart = () => emit('stt.ready');
  rec.onspeechstart = () => emit('stt.begin');
  rec.onresult = (e) => {
    const r = e.results[e.results.length - 1];
    emit(r.isFinal ? 'stt.result' : 'stt.partial', { text: r[0].transcript });
  };
  rec.onerror = (e) => emit('stt.error', { code: -1, message: e.error });
  rec.onend = () => emit('stt.end');
  rec.start();
}

export function stopListening() {
  if (pcMic) { pcMic.send('mic.stop'); return; }
  if (N) N.stopListening();
  else if (rec) rec.stop();
}

/** Commands ZHUZHYK carries out himself (asked by voice). */
export function adjustVolume(direction) { if (N && N.adjustVolume) N.adjustVolume(direction > 0 ? 1 : -1); }
export function changeSpeechRate(delta) { if (N && N.changeSpeechRate) N.changeSpeechRate(delta); }
/** The TV's media volume, absolute (0..max, the TV's own scale: 100 on this one), with the system volume bar. */
export function setVolume(level) {
  if (N && N.setVolume) N.setVolume(Math.max(0, Math.round(+level || 0)));
  else log('info', `setVolume(${level}) (no TV app)`);
}

// ---------- songs in the TV's own YouTube app (MusicRemote.kt, app 2.3.0+)
export function canPlayMusic() { return !!(N && typeof N.playMusic === 'function'); }
export function playMusic(id) { if (canPlayMusic()) N.playMusic(id); }
export function musicKey(name) { if (canPlayMusic()) N.musicKey(name); }
export function musicActive() { try { return canPlayMusic() && !!N.musicActive(); } catch { return false; } }
// ---------- he dances over YouTube (DanceOverlay.kt). mode: 'dance' | 'listen'; it goes away with the music by itself
export function dance(mode, festive) { if (N && typeof N.dance === 'function') N.dance(mode, !!festive); }
export function danceBeat(b) { if (N && typeof N.danceBeat === 'function') N.danceBeat(b.bpm, Math.round(b.age * 1000), !!b.calm); }
export function endMusic(front) { if (canPlayMusic()) N.endMusic(!!front); }

// ---------- the alarm clock's backup in the TV app (AlarmManager): brings the app forward at the time
/** tvEpochMs: the alarm instant on the TV's own clock (trusted time − clockOffset()); trustedAt: the alarm's
 *  own `at`, handed back with alarm.ring so the page knows which alarm it was. */
export function scheduleAlarm(tvEpochMs, trustedAt) {
  const v = Math.round(+tvEpochMs || 0), at = Math.round(+trustedAt || 0);
  if (v > 0 && at > 0 && N && N.scheduleAlarm) N.scheduleAlarm(v, at);   // JS numbers reach Kotlin as Double
}
export function cancelAlarm() { if (N && N.cancelAlarm) N.cancelAlarm(); }
/** The alarm that started the app (epoch ms, trusted time), once; 0 when none. */
export function takePendingAlarm() {
  if (!N || !N.takePendingAlarm) return 0;
  try { return Number(N.takePendingAlarm()) || 0; } catch { return 0; }
}

export function openSettings() {
  if (N) N.openSettings();
}

// ---------- version & self-update (TV app: UpdateChecker.kt)
/** The TV app's version ("1.0.0"), or '' outside the app / in an old app without it. */
export function appVersion() {
  if (!N) return '';
  try {
    if (typeof N.appVersion === 'function') return String(N.appVersion() || '');
    return String(JSON.parse(N.getDeviceInfo()).appVersion || '');
  } catch { return ''; }
}
/** The version this start is the first run of after an update, once; '' otherwise. */
export function takeJustUpdated() {
  if (!N || typeof N.takeJustUpdated !== 'function') return '';
  try { return String(N.takeJustUpdated() || ''); } catch { return ''; }
}
/** A downloaded, verified update waiting to be installed ({version, notes}), or null. */
export function pendingUpdate() {
  if (!N || typeof N.pendingUpdate !== 'function') return null;
  try { const s = N.pendingUpdate(); return s ? JSON.parse(s) : null; } catch { return null; }
}
export function ackUpdate() { if (N && N.ackUpdate) N.ackUpdate(); }
export function installUpdate() { if (N && N.installUpdate) N.installUpdate(); }
/** May the app install updates (the TV's «Невідомі джерела» switch)? null when the app is older than 2.1.1. */
export function canInstallUpdates() {
  if (!N || typeof N.canInstallUpdates !== 'function') return null;
  try { return !!N.canInstallUpdates(); } catch { return null; }
}
export function checkAfterWake() { if (N && N.checkAfterWake) N.checkAfterWake(); }
export function checkUpdate() { if (N && N.checkUpdate) N.checkUpdate(); }
