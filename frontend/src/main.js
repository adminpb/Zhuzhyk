import * as THREE from '../vendor/three.module.min.js';
import { ZhuzhykHead } from './avatar/head.js';
import { FaceController, GESTURE_NAMES } from './animation/controller.js';
import { LipSync } from './animation/lipsync.js';
import { Stage } from './animation/stage.js';
import { Director, ALL_ACTS, randomEntrance } from './animation/acts.js';
import { Effects } from './avatar/effects.js';
import { EMOTION_NAMES } from './expressions/presets.js';
import { ZhuzhykClient } from './network/client.js';
import { World } from './world.js';
import { createAlarm } from './alarm.js';
import { recoverUpdate, updateIntent, updateMessage, updateMaySpeak } from './updates.js';
import { createTimers, timerStop } from './timers.js';
import { playChime, stopChime } from './audio/chime.js';
import { createTimeSync } from './time/sync.js';
import { setTimeZone, setDateLanguage } from './time/kyiv.js';
import { createMusic } from './music.js';
import * as native from './native/bridge.js';

// ---------------------------------------------------------------- config & quality
let cfg = native.getConfig();
const $ = (s) => document.querySelector(s);
document.body.classList.toggle('debug', !!cfg.debug);
document.body.classList.toggle('no-subs', cfg.subtitles === false);

// Quality never lowers sharpness first: particles go before pixels.
const PROFILES = {
  low:    { name: 'low',    pixelRatio: 1.0,  segments: 32, particles: 50,  antialias: false },
  medium: { name: 'medium', pixelRatio: 1.0,  segments: 40, particles: 120, antialias: false },
  high:   { name: 'high',   pixelRatio: Math.min(devicePixelRatio, 1.5), segments: 56, particles: 200, antialias: true },
};
const auto = cfg.quality === 'auto' || !PROFILES[cfg.quality];
let quality = PROFILES[auto ? (native.isNative ? 'medium' : 'high') : cfg.quality];

// ---------------------------------------------------------------- scene
const canvas = $('#scene');
// Opaque canvas: cheaper to composite on the TV and additive glows stay clean.
const renderer = new THREE.WebGLRenderer({ canvas, antialias: quality.antialias, alpha: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(quality.pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(0x141228, 1);
const scene = new THREE.Scene();
const aspectNow = () => Math.max(0.5, innerWidth / Math.max(1, innerHeight));   // a 0-height WebView at boot must not give NaN
const camera = new THREE.PerspectiveCamera(34, aspectNow(), 0.1, 100);
camera.position.set(0, 0.1, 8.2);

const head = new ZhuzhykHead(quality);
head.addTo(scene);
const face = new FaceController();
const lips = new LipSync();
face.onEmotionPop = (e) => {
  if (e === 'happy' || e === 'surprised' || e === 'playful' || e === 'excited' || e === 'love') head.sparkle(e === 'surprised' || e === 'excited' ? 1.2 : 0.8);
};
const effects = new Effects(quality);
effects.win.bee = head.root.position;   // flying past, he sets the holiday bough and its baubles swinging
effects.addTo(scene);
const stage = new Stage();
// an act cut short (someone spoke) lets the tuft go back to its messy self
stage.onInterrupt = () => head.resetTuft();

addEventListener('resize', () => {
  camera.aspect = aspectNow();
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------------------------------------------------------------- UI helpers
const UK = {
  hello: 'Я домовичок Жужик, привіт!',
  offline: 'Ой, я не бачу свого ПК. Чекаю на зв\'язок…',
  unauthorized: 'ПК мене не впізнає: перевір токен у налаштуваннях.',
  noMic: 'Не чую мікрофона. Спробуй ще раз або перевір налаштування.',
  notHeard: 'Я нічого не розчув. Натисни OK і говори трохи голосніше.',
  pcDown: 'Мій ПК не відповідає… Спробую ще раз за хвилинку.',
  tooLong: 'Щось я задумався надовго… Спитаєш ще раз?',
  listening: 'Слухаю…',
  recognizing: 'Розбираю твої слова…',
  thinking: 'Хм, думаю…',
};
// Names are names: «Жужик», «Вовчик» always with a capital letter, whatever the recognizer or the model wrote.
const NAME_RE = /(^|[^\p{L}'’])(жуж(?:ик|ика|ику|иком|ичок|ичка|ичку|ичком)|zhuzhyk|shushyk|zhuzhik|вовч(?:ик|ика|ику|иком|иче|ичок|ичка|ичку))(?=$|[^\p{L}])/giu;
const names = (t) => t.replace(NAME_RE, (m, pre, w) => pre + w[0].toUpperCase() + w.slice(1).toLowerCase());

let subTimer = 0;
// [laughs] [whispers]…: acted out by his voice, never shown
const TAGS_RE = /\[[a-z ]{1,24}\]\s*/gi;

function subtitle(text, kind = 'zhuzhyk', holdMs = 0) {
  const el = $('#subtitle');
  el.textContent = names(text.replace(TAGS_RE, '').replace(/\s{2,}/g, ' ').trim());
  el.className = `subtitle show ${kind}`;
  clearTimeout(subTimer);
  if (holdMs) subTimer = setTimeout(() => el.classList.remove('show'), holdMs);
}
function hideSubtitle(afterMs = 1500) {
  clearTimeout(subTimer);
  subTimer = setTimeout(() => $('#subtitle').classList.remove('show'), afterMs);
}
function status(text, kind) {
  const el = $('#status');
  el.querySelector('span').textContent = text;
  el.dataset.kind = kind;
}

// ---------------------------------------------------------------- conversation flow
let state = 'idle';
let stateAt = performance.now();
let speakingId = null;
let spokenText = '';
let speakFallback = 0;
let lang = cfg.language || 'uk';
let listenStartedAt = 0;
let greeted = false;
let asked = false;          // ZHUZHYK's last reply asked something: he waits for the answer with the mic open
let command = null;         // what he was asked to do himself, done when he finishes speaking
let pendingReply = null;    // a reply that arrived while the mic was open
let sleptAt = 0;
let wokeAfterMin = 0;       // told to the server with the next words: "you were dozing, this voice woke you"
let paused = false;
let primary = native.isNative;
let pcAvailable = false;
let alarm = null;            // the alarm clock (alarm.js), made once the wall clock exists

// Listening modes: 'push' (OK / the remote's voice key), 'follow' (a short window right after ZHUZHYK asked a
// question), 'wake' (asleep: the PC mic waits for any voice). follow/wake need the PC speech recognizer.
// asleep he wakes up only when called by name: the family may go on talking in the room
// his name wakes him: Жужик, and the ways Whisper mishears it from across the room
// (Жужік, Жучик, Жужжик, Шушик, «ужику», «з ножику»)
const CALLED = /(^|[^а-яіїєґ])(жу+[жчш]+[иіеєы]+к|в?ужик|ж?ножику|шу[шж]ик|жуджик)|zhuzh|zhuzhyk/i;
let listenMode = null;
let wakeTimer = 0, wakeFails = 0;
const handsFree = () => (cfg.micMode === 'pc_stt' || native.hasPcMic()) && native.canListenHandsFree() && !cfg.demo;
// With the PC microphone he listens all the time, awake too, and answers when called by name: «Жужику, …».
// Right after he spoke the name is not needed for a while: a conversation goes on without it.
const TALK_WINDOW_MS = 30000;
let talkUntil = 0;           // until when a phrase without his name is still meant for him
let earRestUntil = 0;        // the room ear failed: wait before opening it again
const roomEar = () => native.hasPcMic() && handsFree();

function setState(s) {
  if (s !== state) stateAt = performance.now();
  state = s;
  face.setState(s);
  document.body.dataset.state = s;
  if (cfg.debug) $('#dbg-state').textContent = `${s} / ${face.emotion}`;
  if (s === 'sleeping') { sleptAt = performance.now(); scheduleWake(800); }
}

/** Asleep: keep an ear open (PC mic, voice only) so a voice can wake him. */
function scheduleWake(ms) {
  clearTimeout(wakeTimer);
  wakeTimer = setTimeout(() => {
    if (state !== 'sleeping' || paused || !handsFree() || listenMode) return;
    listenMode = 'wake';
    native.listen(lang, 'wake');
  }, ms);
}

function wakeUp(quiet = false) {
  native.checkAfterWake();
  wokeAfterMin = sleptAt ? (performance.now() - sleptAt) / 60000 : 0;
  setState('idle');
  face.setEmotion('surprised', 1.5); face.impulse('squash', 2.5); face.gesture('stretch'); head.sweep();
  setTimeout(() => { if (state === 'idle' || state === 'listening') face.setEmotion('sleepy', 2.5); }, 1600);
  // a winter morning? a caring word about the weather (once a day, only when today is notable)
  if (!quiet && world.checkMorning()) setTimeout(() => world.offerMorning(), 2800);
}

/** The alarm rings: up he gets (no greeting, no weather yet: his wake-up phrase comes first). */
function alarmWake() {
  if (listenMode === 'wake') { listenMode = null; native.stopListening(); }
  clearTimeout(wakeTimer);
  if (state === 'sleeping') wakeUp(true);
  director.activity();
}

/** Someone pressed a button: wake up / come back. fromMic: the mic is being opened right now (keep it). */
function touch(fromMic = false) {
  if (listenMode === 'wake' && !fromMic) { listenMode = null; native.stopListening(); }
  if (state === 'sleeping') wakeUp();
  if (!greeted && greetPending) greet();
  director.activity();
}

// What ZHUZHYK does on his own: arrivals, antics when bored, flashbacks, falling asleep (see acts.js).
const director = new Director({
  st: stage, face, head, fx: effects,
  aspect: () => camera.aspect,
  setState,
  think: (text, ms = 3000) => { if (state === 'idle') subtitle(text, 'hint', ms); },
  mumble: (text) => { if (state === 'sleeping') subtitle(text, 'hint', 2800); },
  state: () => state,
  wakeSelf: () => {   // gets up by himself (the holidays: back to decorating); the room ear goes back to normal
    if (listenMode === 'wake') { listenMode = null; native.stopListening(); }
    clearTimeout(wakeTimer);
    if (state === 'sleeping') wakeUp(true);
  },
  wakeHint: () => (handsFree() ? 'Добраніч… Поклич мене на ім\'я — і я прокинусь.' : 'Добраніч… Натисни OK, щоб розбудити.'),
});

// The world outside: real Kyiv time, the Uzhhorod weather and season in the scene, the clock and the calendar.
const world = new World({
  scene, effects, head, face, stage,
  think: (text, ms = 3000) => { if (state === 'idle') subtitle(text, 'hint', ms); },
  say: (text, language, emotion, gesture) => say(text, language, emotion, gesture),
  canTalk: () => state === 'idle' && director.live && !paused && !listenMode,
  sleepNow: () => director.sleepNow(),
});

/** say(), and a function that cuts exactly this phrase short. */
function sayUntilStopped(text, language, emotion, gesture) {
  say(text, language, emotion, gesture);
  const id = speakingId;
  return () => {
    // A handover, touch or remote snooze can arrive during the phrase.
    if (speakingId !== id || !voiceBusy()) return;
    speakingId = null;
    native.stopSpeaking();
    finishSpeaking(true);
  };
}

// The alarm clock: a tag under the wall clock, the chime, the TV volume to 15 and his wake-up phrase.
alarm = createAlarm({
  THREE, clockGroup: world.clock.group, effects, native, face, head,
  send: (type, payload) => client.send?.(type, payload),
  say: sayUntilStopped,
  wake: alarmWake,
  paused: () => paused,
  morning: () => { if (world.checkMorning()) world.offerMorning(); },
  hint: (text) => subtitle(text, 'hint', 4500),
  log: (level, msg) => native.log(level, msg),
});
// Songs in the TV's YouTube app: his page is hidden then, and works on by timers and events (music.js).
const music = createMusic({
  native, called: CALLED,
  send: (type, payload) => client.send?.(type, payload),
  say: (text) => say(text, 'uk', 'concerned', 'none'),
  ask: () => { say('Га?', 'uk', 'curious', 'none'); asked = true; },
  log: (level, msg) => native.log(level, msg),
  watch: (now) => watchdog(now),
  // a question he asked waits for its answer window a moment (startFollow), not forever
  free: () => state === 'idle' && !voiceBusy() && !listenMode && !command && !cut
    && !(asked && performance.now() - stateAt < 3000),
});
const timers = createTimers($('#timers'), {
  ready: () => primary && greeted && (!paused || music.on) && (state === 'idle' || state === 'sleeping')
    && !voiceBusy() && !command && !cut && !alarm.ringing && (!listenMode || listenMode === 'wake'),
  ring: (names, again) => {
    alarmWake();
    const title = names.map((name) => `«${name}»`).join(', ');
    const text = again ? `Нагадую, час вийшов! ${title}.`
      : names.length === 1 ? `Таймер ${title} завершився!` : `Час вийшов! ${title}.`;
    let hush = null;
    const speak = () => { hush = sayUntilStopped(text, 'uk', 'happy', 'nod'); };
    const len = music.on ? 0 : playChime(again ? 1 : 0);   // over a song his voice, which pauses it, is enough
    if (!len) { speak(); return () => hush?.(); }
    earRestUntil = Math.max(earRestUntil, performance.now() + len + 600);   // the room ear must not hear the chime
    const t = setTimeout(() => {   // somebody began to talk during the chime: the next ring will say it
      if (primary && !paused && state === 'idle' && !voiceBusy() && !listenMode && !alarm.ringing) speak();
    }, len + 150);
    return () => { clearTimeout(t); if (!hush) stopChime(); hush?.(); };
  },
  done: (ids) => client.send?.('timers.done', { ids }),
});
// NTP time from the PC, to a few ms: a time.ping burst on connect and every 10 minutes (time/sync.js).
const timeSync = createTimeSync(() => client, (level, msg) => native.log(level, msg));

function startListening() {
  if (!native.isNative && !cfg.demo && !cfg.token) return;
  touch(true);
  if ((cfg.micMode === 'off' && !native.hasPcMic()) || !native.canListen()) { subtitle(UK.noMic, 'hint', 4000); return; }
  clearTimeout(speakFallback); speakingId = null; cut = null;   // a late TTS start must not flip him to "speaking"
  talkingSince = 0;
  native.stopSpeaking();
  lips.stop();
  setState('listening');
  subtitle(UK.listening, 'hint');
  listenStartedAt = performance.now();
  native.log('info', `listen requested (${listenMode || 'new'})`);
  listenMode = 'push';
  native.listen(lang);   // takes over a hands-free mic that is already open
}

/** Awake and idle with the PC mic: keep listening for his name (a phrase without it is dropped quietly). */
setInterval(() => {
  if (music.on) return;   // the ears wait for his name themselves (ears.py, listen_over_music)
  if (state !== 'idle' || voiceBusy() || listenMode || paused || !greeted || !roomEar() || performance.now() < earRestUntil) return;
  listenMode = 'wake';
  native.listen(lang, 'room');   // the PC mic's room mode: a phrase may pause for a second, as in conversation
}, 1000);

/** ZHUZHYK asked something: keep the mic open a few seconds so the answer needs no button. */
function startFollow() {
  if (!asked || state !== 'idle' || listenMode || !handsFree() || paused) return;
  asked = false;
  listenMode = 'follow';
  native.listen(lang, 'follow');
}

/** Words while a timer rings. True when they only stop it; any other words to him stop it too, and are then answered. */
function timerHeard(text) {
  if (!timers.ringing) return false;
  timers.stop();
  if (!timerStop(text)) return false;
  asked = false;
  if (state === 'listening') setState('idle');
  hideSubtitle(0);
  face.gesture('nod');
  return true;
}

function sendText(text, utteranceId = null, speaker = null, heardOfMe = '') {
  if (!text) return;
  if (alarm.ringing && alarm.hear(text)) return;
  if (timerHeard(text)) return;
  touch(true);
  pendingReply = null;   // the new words replace an answer nobody heard
  subtitle(speaker ? `${speaker}: ${text}` : text, 'user');
  const update = native.isNative && updateIntent(text);
  if (update) {
    setState('idle');
    asked = false;
    wokeAfterMin = 0;
    if (update === 'version') {
      say(`На телевізорі в мене версія ${native.appVersion()}.`, 'uk', 'happy', 'nod');
    } else {
      say('Перевіряю оновлення.', 'uk', 'curious', 'nod');
      native.checkUpdate();
    }
    return;
  }
  if (!client.connected) { setState('idle'); face.setEmotion('concerned', 3); subtitle(UK.offline, 'hint', 5000); return; }
  client.sendText(text, { utterance_id: utteranceId, woke_after_min: wokeAfterMin > 0.5 ? Math.round(wokeAfterMin) : 0,
    interrupted: heardOfMe.slice(-200) });
  wokeAfterMin = 0;
  setState('thinking');
  face.gesture('look_up');
}

/** What the voice reads (subtitles keep the original): the name as one soft word, not spelled out. */
function speakable(text, language) {
  const uk = language === 'uk';
  return text
    .replace(/\bZ\s*H\s*U\s*Z\s*H\s*[YI]\s*K\b/gi, uk ? 'Жужик' : 'Zhuzhyk')
    .replace(/ЖУЖИК/g, 'Жужик')
    .replace(/\bOK\b/g, uk ? 'окей' : 'okay');
}

// From say() until his voice has finished (and its echo died away) no mic may open: his own voice is
// generated on the PC first, and for those seconds he is still 'idle', but the room ear must not hear him.
let talkingSince = 0;
const voiceBusy = () => talkingSince && performance.now() - talkingSince < 60000;
// and what he said last: a phrase that comes back through the mic is his own echo, not someone talking to him
let lastSaid = { words: new Set(), at: 0 };
const wordsOf = (t) => (t || '').toLowerCase().match(/[\p{L}']+/gu) || [];
function ownEcho(text) {
  if (performance.now() - lastSaid.at > 20000) return false;
  const w = wordsOf(text);
  return w.length > 0 && w.filter((x) => lastSaid.words.has(x)).length / w.length >= 0.6;
}

// Interrupted (the PC mic hears a voice over his own, ears/barge.py): he goes quiet at once and listens. What was
// said and what is left, until the phrase is recognized: a noise instead of words, and he finishes his thought.
let cut = null;              // { said, rest, language, command, asked, tries }
let resumes = 0;             // how many times this answer was picked up again
const HUSH = /^(?:(?:стоп|досить|тихо|тихіше|цить|годі|замовкни|помовч|мовчи|зачекай|чекай|хвилинку|все|усе|ша) ?)+$/;
const plainWords = (t) => t.toLowerCase().replace(/[^\p{L}'’]+/gu, ' ').trim();

native.on('stt.barge', () => {
  if (state === 'idle' && performance.now() - lastSaid.at < 1500) {   // just as he finished: simply listen
    listenMode = 'barge'; asked = false;
    setState('listening'); subtitle(UK.listening, 'hint');
    return;
  }
  if (state !== 'speaking') { native.cancelPcListening(); return; }
  const i = Math.floor(lips.progress() * spokenText.length);
  let from = 0;   // the start of the sentence he was in
  for (const m of spokenText.matchAll(/[.!?…]+[\s»"')]+/g)) if (m.index + m[0].length <= i) from = m.index + m[0].length;
  cut = { said: spokenText.slice(0, i), rest: spokenText.slice(from), language: lang, command, asked };
  native.log('info', `interrupted at ${i}/${spokenText.length}`);
  clearTimeout(speakFallback); speakingId = null; talkingSince = 0; command = null; asked = false;
  lastSaid.at = performance.now();
  native.stopSpeaking();
  lips.stop(); face.mouth = null;
  listenMode = 'barge';
  setState('listening');
  face.gesture('look_up');
  subtitle(UK.listening, 'hint');
  touch();
});

/** The words of an interrupting phrase, without the ones of his own that the mic caught before he went quiet. */
function withoutEcho(text) {
  const parts = text.split(/\s+/);
  let n = 0;
  while (n < parts.length && n < 5 && !CALLED.test(parts[n]) && wordsOf(parts[n]).every((w) => lastSaid.words.has(w))) n++;
  return parts.slice(n).join(' ');
}

/** It was a noise or his own echo: he goes on from the sentence he was in. */
function resumeSpeech() {
  const c = cut;
  cut = null;
  listenMode = null;
  setState('idle');
  if (!c || resumes >= 2 || !c.rest.trim()) {   // a noisy moment: enough of trying
    hideSubtitle(1500);
    if (c && c.command) obey(c.command);
    return;
  }
  command = c.command; asked = c.asked;
  const n = resumes + 1;
  say(c.rest, c.language, null, null);
  resumes = n;
}

/** What the person said when they interrupted him. */
function interrupted(text, utteranceId, speaker) {
  const c = cut, words = withoutEcho(text);
  if (!words) { native.log('info', 'interrupted by nothing: he goes on'); resumeSpeech(); return; }
  cut = null;
  talkUntil = performance.now() + TALK_WINDOW_MS;
  if (c && c.command && c.command !== 'sleep') obey(c.command);   // asked for earlier, and he had already agreed
  setState('idle');
  if (alarm.ringing && alarm.hear(words)) return;   // «Стоп» ends the alarm even mid-sentence
  if (timerStop(words) && timerHeard(words)) return;
  if (music.words(words)) return;
  if (HUSH.test(plainWords(words).replace(CALLED, ' ').replace(/\s+/g, ' ').trim())) {
    timers.stop();   // «тихо» right after a timer: heard
    subtitle(words, 'user'); hideSubtitle(2500); face.gesture('nod');
    return;
  }
  sendText(words, utteranceId, speaker, c ? c.said : '');
}

function say(text, language, emotion, gesture) {
  music.hold();
  resumes = 0;
  speakingId = `u${Date.now()}`;
  talkingSince = performance.now();
  lastSaid = { words: new Set(wordsOf(text)), at: performance.now() };
  if (listenMode && listenMode !== 'push') listenMode = null;   // the TV app closes a hands-free mic while he talks
  if (emotion) face.setEmotion(emotion, 2 + text.length * 0.065);   // the feeling lasts the whole answer
  if (gesture && gesture !== 'none') face.gesture(gesture);
  subtitle(text, 'zhuzhyk');
  spokenText = speakable(text, language || lang);
  lips.stop();   // letter timings of the new phrase may come before it starts
  // If the engine never reports a start (no voice at all), animate from an estimate.
  // His own voice is generated on the PC first: give it a little longer than the TV's built-in one.
  clearTimeout(speakFallback);
  speakFallback = setTimeout(speakSilently, native.isNative ? 4500 : 1500);
  native.speak(spokenText, language || lang, speakingId);   // last: a refusal may come back at once
}

/** No voice reported: subtitles and an estimated mouth, so he still "talks". */
function speakSilently() {
  clearTimeout(speakFallback);
  if (state === 'speaking' || !speakingId) return;
  setState('speaking');
  lips.start(spokenText);
  const ms = Math.max(1500, spokenText.length * 65);
  speakFallback = setTimeout(() => finishSpeaking(), ms);
}

function finishSpeaking(interruptedAlarm = false) {
  clearTimeout(speakFallback);
  native.voiceEnded();
  talkingSince = 0;
  lastSaid.at = performance.now();
  earRestUntil = Math.max(earRestUntil, performance.now() + 900);   // the speaker's tail and the room's echo
  lips.stop();
  face.mouth = null;
  if (state === 'speaking') setState('idle');
  if (interruptedAlarm) { asked = false; talkUntil = 0; hideSubtitle(0); return; }
  hideSubtitle(2500);
  // a friend keeps looking at you for a moment after speaking (and waits for the answer if he asked)
  if (!stage.busy) { stage.look = { x: 0, y: 0.03 }; setTimeout(() => { if (!stage.busy) stage.look = null; }, 3000); }
  talkUntil = performance.now() + TALK_WINDOW_MS;   // answer him without saying his name again
  if (command) { const cmd = command; command = null; obey(cmd); return; }
  if (alarm.ringing) {
    asked = true;
    subtitle('«Я вже встав»  ·  «Ще п’ять хвилин»  ·  OK — вимкнути', 'hint', 12000);
  } else if (timers.ringing) subtitle('«Стоп»  ·  OK — більше не нагадувати', 'hint', 8000);
  else if (!asked && world.offerMorning()) return;
  setTimeout(startFollow, 700);   // a short pause: the TV speaker's echo must not open the window
}

/** Commands are carried out, not just promised (Вовчик's wishes are law). */
function obey(cmd) {
  native.log('info', `command ${cmd}`);
  if (cmd === 'sleep') { talkUntil = 0; director.sleepNow(true); }   // sent to bed: up only when called
  else if (cmd === 'volume_up' || cmd === 'volume_down') { native.adjustVolume(cmd === 'volume_up' ? 1 : -1); face.gesture('nod'); }
  else if (cmd === 'speak_slower' || cmd === 'speak_faster') { native.changeSpeechRate(cmd === 'speak_slower' ? -0.1 : 0.1); face.gesture('nod'); }
  else if (cmd === 'calm' || cmd === 'play') { director.setCalm(cmd === 'calm'); face.gesture('nod'); }
  // the alarm itself comes as alarm.update (the tag under the clock): here just a happy nod
  else if (cmd === 'set_alarm') { face.gesture('nod'); head.sparkle(0.6); }
  else if (cmd === 'cancel_alarm') face.gesture('nod');
  else if (/_music$/.test(cmd)) music.command(cmd.slice(0, -6));
}

// native / browser speech events
native.on('tts.start', ({ id, cloud }) => {
  if (id !== speakingId || state === 'listening') return;
  clearTimeout(speakFallback);
  if (cloud) native.voiceStarted(resumes > 0);   // the PC has a copy of this voice: he can be interrupted
  setState('speaking');
  lips.start(spokenText);
});
native.on('tts.align', ({ id, c, s, e }) => {
  if (id === speakingId && c) lips.timed([...c], s || [], e || []);
});
native.on('tts.word', ({ id, start, end }) => {
  if (id !== speakingId) return;
  lips.word(start, end);
  face.wordAccent(1);
});
native.on('tts.done', ({ id }) => { if (id === speakingId) finishSpeaking(); });
native.on('tts.error', ({ id, code }) => {
  native.log('warn', `tts error ${code}`);
  if (id === speakingId && state !== 'speaking') speakSilently();   // no voice: talk with subtitles right away
});
native.on('stt.ready', () => { if (listenMode === 'push' || listenMode === 'follow') setState('listening'); });
native.on('stt.level', ({ rms }) => { face.voice = Math.min(1, rms || 0); });
native.on('stt.partial', ({ text }) => { if (text) subtitle(text, 'user'); });
native.on('stt.begin', () => {
  face.hearing = state !== 'sleeping' && earLevel(performance.now()) > 0;   // a hand to the antenna: "I hear you"
  if (listenMode === 'wake' && state === 'sleeping') { wakeFails = 0; face.impulse('squash', 0.8); }   // stirs in his sleep
  else if (listenMode === 'follow') subtitle(UK.listening, 'hint');
});
native.on('stt.processing', () => {
  face.voice = 0; face.hearing = false;
  if (listenMode === 'wake') return;   // asleep: nothing on screen until he knows he was called
  subtitle(UK.recognizing, 'hint'); face.gesture('look_up');
});
// a bare «Дякую.» needs no answer, and Whisper makes it up out of silence: without his name it is not for him
const THANKS = /^\s*(дякую|дякуємо|спасибі|спасибо|дяка)[\s.,!…]*$/i;
native.on('stt.result', ({ text, utterance_id, speaker, doa, from_tv: fromTv }) => {
  face.voice = 0; face.hearing = false;
  const mode = listenMode;
  listenMode = null;
  text = (text || '').trim();
  if (mode === 'barge') { interrupted(text, utterance_id || null, (speaker && speaker.name) || null); return; }
  const from = Number.isInteger(doa) ? ` [${doa}°${fromTv ? ', TV side' : ''}]` : '';   // the PC mic's direction
  if (text && ownEcho(text)) {   // his own voice came back through the mic
    native.log('info', 'heard my own voice');
    if (mode === 'wake' && state === 'sleeping') scheduleWake(500);
    return;
  }
  if (alarm.ringing && text) {
    if (state === 'listening') setState('idle');
    if (fromTv && !CALLED.test(text)) return;
    if (alarm.hear(text)) return;
    if (mode !== 'push' && !CALLED.test(text)) return;
  }
  if (text && !(fromTv && !CALLED.test(text)) && timerStop(text) && timerHeard(text)) return;
  if (text && music.words(text)) { if (state === 'listening') setState('idle'); return; }
  if (mode === 'wake' && state === 'sleeping') {
    if (!CALLED.test(text)) { native.log('info', `asleep: ignoring room speech${from}`); scheduleWake(500); return; }
    wakeUp();
    director.activity();
  } else if (mode === 'wake') {   // awake, the room ear: only what is meant for him
    wakeFails = 0;
    // from the TV's side (ears, EARS_TV_FILTER) without his name: the TV talking, even in the answer window
    if (!CALLED.test(text) && (fromTv || performance.now() > talkUntil || THANKS.test(text))) {
      native.log('info', `ignoring room speech${from}`);
      return;
    }
  }
  if (text && from) native.log('info', `heard${from}: ${text.length} chars`);
  if (text) sendText(text, utterance_id || null, (speaker && speaker.name) || null);
});
native.on('stt.error', ({ code, message }) => {
  face.voice = 0; face.hearing = false;
  native.log('warn', `stt error ${code} ${message} (${listenMode})`);
  const mode = listenMode;
  listenMode = null;
  if (mode === 'barge' && (code === 6 || code === 7)) { resumeSpeech(); return; }
  if (mode === 'wake') {
    if (state === 'sleeping') scheduleWake(code === 7 ? 500 : Math.min(60000, 3000 * 2 ** wakeFails++));
    else if (code !== 7) earRestUntil = performance.now() + Math.min(60000, 3000 * 2 ** wakeFails++);
    return;
  }
  if (state !== 'listening') return;
  setState('idle');
  if (mode === 'follow' && code === 6) { hideSubtitle(0); return; }   // nobody answered: that is fine
  face.setEmotion('confused', 3);
  // 6 = no speech heard, 7 = nothing recognized: the mic works, the user was just not heard.
  const text = code === 6 || code === 7 ? UK.notHeard
    : code === -401 ? UK.unauthorized : code === -503 || code === -500 ? UK.pcDown : UK.noMic;
  subtitle(text, 'hint', 4500);
});
native.on('remote.voice', () => { if (state !== 'listening' || listenMode !== 'push') startListening(); });
native.on('stt.end', (p) => {
  face.voice = 0; face.hearing = false;
  const mode = listenMode;
  if (p && p.unsupported) { listenMode = null; return; }   // no hands-free mic (Google recognizer)
  if (p && p.closed) { if (listenMode !== 'push') listenMode = null; if (state === 'sleeping') scheduleWake(2000); return; }   // closed because he spoke
  listenMode = null;
  if (mode === 'wake' && state === 'sleeping') scheduleWake(Math.min(60000, 3000 * 2 ** wakeFails++));
  if (state === 'listening') { setState('idle'); hideSubtitle(1200); }
  if (pendingReply && state === 'idle') { const r = pendingReply; pendingReply = null; deliver(r); }
});
native.on('lifecycle', ({ state: s }) => {
  const wasPaused = paused;
  paused = s === 'pause';
  if (paused) {
    afterInstallPause();
    if (listenMode) native.cancelPcListening();
    listenMode = null; clearTimeout(wakeTimer); return;
  }
  afterInstallResume();
  if (wasPaused) { last = performance.now(); requestAnimationFrame(frame); }   // one loop only
  client.wake?.();                     // reconnect right away after the TV wakes up
  if (state === 'sleeping') scheduleWake(1500);
});
native.on('config.changed', () => {
  cfg = native.getConfig();
  lang = cfg.language || lang;
  document.body.classList.toggle('debug', !!cfg.debug);
  document.body.classList.toggle('no-subs', cfg.subtitles === false);
  client.close();
  client = makeClient();
});

// ---------------------------------------------------------------- version & self-update
// The corner label: the TV app's own version (bridge); in a browser, the PC's (/api/version). Set once.
function showVersion(v) { if (v) $('#version').textContent = `v.${v}`; }
showVersion(native.appVersion());
if (!native.isNative && !cfg.demo) {
  fetch(`${cfg.httpUrl}/api/version`).then((r) => r.json()).then((j) => showVersion(j.version)).catch(() => {});
}
const justUpdated = native.takeJustUpdated();   // the first start after an update: greet() says so
let updateWaiting = native.pendingUpdate();     // {version}: downloaded and verified (UpdateChecker.kt)
let updateTimer = 0;
let updateNotice = '';
let updateChecking = false;
// The update dialog: «Оновити» opens the system installer, «Деталі» shows what is new, «Пізніше» waits for the
// next start of the app. Driven by the remote (see the keydown handler).
const dlg = {
  box: $('#update-dlg'), title: $('#update-title'), text: $('#update-text'), notes: $('#update-notes'),
  yes: $('#update-yes'), details: $('#update-details'), later: $('#update-later'),
};
let dlgOpen = false;
// The update the dialog is about, and what «Оновити» does now: 'offer' (the first question), 'permit' (explains
// the TV's «Невідомі джерела» screen before opening it), 'retry' (after coming back without an update).
let dlgUpdate = null;
let dlgStep = 'offer';
// An install the page started: 'permission' (the TV's settings screen is open) or 'installer' (the system
// installer is). Coming back to the app with it still set means the update did not happen: the app is
// replaced and restarted when it does.
let installing = '';
let installCheck = 0;
const INSTALL_OK_KEY = 'zhuzhyk.installAllowed';
/** Жужик may install apps (the TV's «Невідомі джерела» switch): the app says so since 2.1.1; before, the page
 *  remembers seeing the system installer open. */
function installAllowed() {
  const known = native.canInstallUpdates();
  if (known !== null) return known;
  try { return localStorage.getItem(INSTALL_OK_KEY) === '1'; } catch { return false; }
}
function rememberInstallAllowed() { try { localStorage.setItem(INSTALL_OK_KEY, '1'); } catch {} }

/** The release notes (CHANGELOG markdown, Ukrainian and English) as plain Ukrainian lines for the TV. */
function notesText(md) {
  const out = [];
  for (const raw of String(md || '').split(/\r?\n/)) {
    let l = raw.replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trimEnd();
    const english = (l.match(/\b(the|and|is|are|a|an|of|to|in|on|by|for|with|without|his|he|him|it|its|no|not|or|so|can|now|then|again|only|when|still)\b/gi) || []).length;
    if (!/[а-яіїєґ]/i.test(l) || english >= 2 || /\badb\b/.test(l)) continue;   // English lines, install hints
    const cont = /^\s{2,}\S/.test(l) && !/^\s*[-*]\s/.test(l);
    l = l.trim();
    if (/^#+\s/.test(l)) l = l.replace(/^#+\s*/, '').replace(/^[A-Za-z][A-Za-z ]*\/\s*/, '');   // «Fixed / Виправлено»
    l = l.replace(/^[-*]\s+/, '• ');
    if (cont && out.length) out[out.length - 1] += ` ${l}`; else out.push(l);
  }
  return out.join('\n').trim();
}

const PERMIT_HOW = 'Знайди в списку «Жужик» і натисни на ньому OK один раз, щоб перемикач увімкнувся '
  + '(вдруге не натискай: він вимкнеться). Потім натисни «Назад» - і почнеться встановлення.';

/** step: 'offer' (a new version), 'permit' (before the TV's permission screen), 'retry' (it did not install). */
function showUpdateDialog(u, step = 'offer', why = '') {
  dlgUpdate = u;
  dlgStep = step;
  if (step === 'offer') {
    dlg.title.textContent = 'Доступна нова версія';
    dlg.text.textContent = `Жужик ${u.version} уже завантажений. Оновитись зараз?`;
    dlg.yes.textContent = 'Оновити';
  } else if (step === 'permit') {
    dlg.title.textContent = 'Потрібен дозвіл';
    dlg.text.textContent = `Щоб встановити оновлення, телевізор відкриє «Невідомі джерела». ${PERMIT_HOW}`;
    dlg.yes.textContent = 'Відкрити налаштування';
  } else {
    dlg.title.textContent = 'Оновлення не встановилось';
    dlg.text.textContent = why === 'permission'
      ? `Дозвіл для Жужика так і не ввімкнувся. ${PERMIT_HOW}`
      : `Встановлення ${u.version} не завершилось. Спробувати ще раз?`;
    dlg.yes.textContent = 'Спробувати ще раз';
  }
  dlg.notes.textContent = notesText(u.notes) || 'Опису змін немає.';
  dlg.notes.hidden = true;
  dlg.details.textContent = 'Деталі';
  dlg.details.hidden = step !== 'offer';
  dlg.box.hidden = false;
  dlgOpen = true;
  dlg.yes.focus();
}
function closeUpdateDialog() {
  dlg.box.hidden = true;
  dlgOpen = false;
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}
dlg.yes.addEventListener('click', () => {
  const u = dlgUpdate;
  // the permission screen is a plain list of apps on the TV and hides this page: explain it before it opens
  if (dlgStep === 'offer' && !installAllowed()) { showUpdateDialog(u, 'permit'); return; }
  closeUpdateDialog();
  installing = installAllowed() ? 'installer' : 'permission';
  native.installUpdate();   // the system installer asks too
});
dlg.details.addEventListener('click', () => {
  const show = dlg.notes.hidden;
  dlg.notes.hidden = !show;
  dlg.details.textContent = show ? 'Сховати' : 'Деталі';
  dlg.notes.scrollTop = 0;
});
dlg.later.addEventListener('click', () => { closeUpdateDialog(); subtitle('Добре, спитаю наступного разу.', 'hint', 3500); });

/** A new version is ready: at a quiet moment he says so and the dialog asks whether to update. */
function offerUpdate() {
  clearTimeout(updateTimer);
  if (!updateNotice && (!updateWaiting || updateChecking)) return;
  if (!paused && (updateNotice || updateWaiting?.manual)) {
    if (state === 'sleeping') touch();
    if (state === 'error') setState('idle');
  }
  if (!updateMaySpeak({ state, listenMode, paused,
    busy: !director.live || !greeted || command || stage.busy || voiceBusy() || cut || alarm.ringing || installing })) {
    updateTimer = setTimeout(offerUpdate, 1200);
    return;
  }
  if (listenMode === 'wake') { listenMode = null; native.stopListening(); }
  if (updateNotice) {
    const text = updateNotice;
    updateNotice = '';
    say(text, 'uk', 'neutral', 'nod');
    if (updateWaiting && !updateChecking) updateTimer = setTimeout(offerUpdate, 1200);
    return;
  }
  const u = updateWaiting;
  updateWaiting = null;
  say(`У мене є оновлення ${u.version}! Глянь віконце.`, 'uk', 'excited', 'small_wave');
  showUpdateDialog(u);
}
native.on('update.ready', (u) => {
  updateChecking = false;
  native.ackUpdate();
  updateNotice = '';
  updateWaiting = u;
  offerUpdate();
});
native.on('update.status', (p) => {
  updateChecking = ['checking', 'busy', 'downloading'].includes(p.code);
  if (p.code === 'checking') {
    clearTimeout(updateTimer);
    updateNotice = '';
    if (dlgOpen) closeUpdateDialog();
    if (!voiceBusy()) subtitle(updateMessage(p), 'hint', 5000);
    return;
  }
  if (!updateChecking) {
    updateWaiting = recoverUpdate(p.code, native.pendingUpdate);
    if (updateWaiting) native.ackUpdate();
  }
  updateNotice = updateMessage(p);
  offerUpdate();
});
native.on('update.error', () => {
  installing = '';
  clearTimeout(installCheck);
  updateNotice = updateMessage({ code: 'installer' });
  offerUpdate();
});
native.on('update.permission', () => { installing = 'permission'; });
native.on('update.denied', (u) => {   // the app (2.1.1+) says the permission is still off
  clearTimeout(installCheck);
  installing = '';
  showUpdateDialog(u && u.version ? { ...dlgUpdate, ...u } : dlgUpdate, 'retry', 'permission');
});
/** Back in the app after an install began: once the system installer opens, the permission is there; still
 *  here a few seconds later means no update happened (the TV kills and restarts the app when it does). */
function afterInstallResume() {
  if (!installing || !dlgUpdate) return;
  clearTimeout(installCheck);
  installCheck = setTimeout(() => {
    if (paused || !installing) return;   // the installer took over
    const why = installing;
    installing = '';
    showUpdateDialog(dlgUpdate, 'retry', why);
  }, 4000);
}
function afterInstallPause() {
  if (installing === 'permission' && installCheck) {   // back from the settings and straight on to the installer
    installing = 'installer';
    rememberInstallAllowed();
  } else if (installing === 'installer') {
    rememberInstallAllowed();
  }
  clearTimeout(installCheck);
  installCheck = 0;
}
if (updateWaiting) { native.ackUpdate(); offerUpdate(); }

// ---------------------------------------------------------------- server
function makeClient() {
  if (cfg.demo || (!cfg.token && !native.isNative)) {
    status(cfg.demo ? 'демо' : 'очікую токен', 'wait');
    return { connected: false, close() {}, sendText() {} };
  }
  const c = new ZhuzhykClient(cfg.wsUrl, cfg.token, native.isNative);
  c.on('status', ({ state: s }) => {
    if (s === 'online') {
      status('онлайн', 'ok');
      timeSync.online();
      if (state === 'error') { setState('idle'); face.setEmotion('happy', 3); }
    } else if (s === 'unauthorized') {
      setOutput(false);
      if (!native.isNative && cfg.token.startsWith('zd_')) {
        sessionStorage.removeItem('zhuzhyk.token');
        sessionStorage.removeItem('zhuzhyk.session');
        location.reload();
        return;
      }
      status('токен?', 'bad'); setState('error'); subtitle(UK.unauthorized, 'hint');
    } else if (s === 'offline') {
      status('офлайн', 'bad');
      if (!native.isNative) setOutput(false);
      // the PC mic speaks through this server: without it no stt.end will come, so stop waiting for one
      // (the server says mic.status again once both are back)
      pcMicStatus({ pc: false });
      if (music.on) music.end(true);   // the queue was there
      // the status pill says it; ZHUZHYK himself just looks worried for a moment and lives on
      if (state === 'thinking') { setState('idle'); subtitle(UK.offline, 'hint', 6000); }
      if (state === 'idle') face.setEmotion('concerned', 3);
    } else status('…', 'wait');
  });
  c.on('avatar.state', ({ state: s, emotion }) => { if (s === 'thinking') { setState('thinking'); subtitle(UK.thinking, 'hint'); } if (emotion) face.setEmotion(emotion, 3); });
  c.on('assistant.response', (r) => {
    if (state === 'listening') { pendingReply = r; return; }   // never speak into an open mic
    deliver(r);
  });
  c.on('page.version', (p) => pageVersion(p.page));
  c.on('session.ready', (p) => { pageVersion(p.page); setTimeZone(p.tz); setDateLanguage(p.default_language); });   // home zone & date language
  c.on('session.ready', (p) => {
    if (typeof p.primary === 'boolean') setOutput(p.primary);
    else setOutput(true);   // older backend
    timers.update(p.timers);
    if (!native.isNative) c.send('client.visibility', { hidden: document.hidden });
  });
  c.on('timers.update', timers.update);
  c.on('weather.update', (w) => world.onWeather(w));
  c.on('alarm.update', (a) => alarm.onUpdate(a));
  c.on('announce', (a) => { if (primary) announce(a, performance.now()); });
  c.on('time.pong', (p) => timeSync.pong(p));
  // the PC microphone (ears/ears.py): while it runs it listens instead of the TV's own mic
  const pcMicStatus = ({ pc }) => {
    pcAvailable = pc;
    pc = pc && primary && (native.isNative || cfg.room);
    if (!!pc === native.hasPcMic()) return;
    const was = listenMode;
    if (was) { native.stopListening(); listenMode = null; }   // close the mic that is open now
    native.setPcMic(pc ? { send: (type, payload) => c.send(type, payload || {}) } : null);
    native.log('info', `PC microphone ${pc ? 'on' : 'off'}`);
    if (was === 'wake' && state === 'sleeping') scheduleWake(500);
  };
  c.on('mic.status', pcMicStatus);
  function setOutput(active) {
    if (!native.isNative && document.hidden) active = false;
    primary = active;
    alarm.setPrimary(active);
    pcMicStatus({ pc: pcAvailable });
  }
  c.on('output.primary', ({ active }) => setOutput(active));
  if (!native.isNative) {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) setOutput(false);
      c.send('client.visibility', { hidden: document.hidden });
      if (!document.hidden) c.wake();
    });
  }
  c.on('music.play', (p) => { if (listenMode === 'wake') listenMode = null; music.play(p); });
  c.on('music.key', (p) => music.key(p));
  c.on('music.check', () => music.check());
  c.on('music.end', (p) => music.end(p.front));
  c.on('mic.event', ({ type, payload }) => native.inject(type, payload));
  c.on('error', (p) => {
    native.log('warn', `server error ${p.code}`);
    if (state === 'thinking') { setState('idle'); face.setEmotion('confused', 3); hideSubtitle(3000); }
  });
  c.connect();
  return c;
}
let client = makeClient();
if (!native.isNative) {
  if (!cfg.demo && !cfg.debug) {
    document.body.classList.add('browser');
    const form = $('#chat'), field = $('#chat-text'), mic = $('#chat-mic');
    form.hidden = false;
    const pairing = !cfg.token;
    const disconnect = $('#disconnect');
    disconnect.hidden = pairing;
    disconnect.onclick = async () => {
      client.close();
      native.stopListening();
      native.stopSpeaking();
      for (const storage of [sessionStorage, localStorage]) {
        for (const key of ['zhuzhyk.token', 'shushyk.token', 'zhuzhyk.session', 'shushyk.session', 'zhuzhyk.alarm']) {
          storage.removeItem(key);
        }
      }
      if (cfg.token.startsWith('zd_') && window.isSecureContext) {
        const abort = new AbortController();
        const timeout = setTimeout(() => abort.abort(), 2500);
        try {
          await fetch('/api/pair', { method: 'DELETE', redirect: 'error', signal: abort.signal,
            headers: { Authorization: 'Bearer ' + cfg.token } });
        } catch { /* offline: access can still be revoked on the host */ }
        finally { clearTimeout(timeout); }
      }
      location.reload();
    };
    if (pairing) {
      field.type = 'password';
      field.placeholder = 'Код або токен із ПК';
      if (cfg.invitation) field.value = cfg.invitation;
      field.setAttribute('aria-label', field.placeholder);
      $('#chat-send').textContent = 'Підключити';
    }
    mic.hidden = pairing || !(cfg.room || (window.isSecureContext && native.canListen()));
    mic.onclick = () => { if (state === 'listening') native.stopListening(); else startListening(); };
    form.onsubmit = async (event) => {
      event.preventDefault();
      const value = field.value.trim();
      if (!value) return;
      if (pairing) {
        if (field.disabled) return;
        field.disabled = true;
        try {
          const invitation = /^zp_[A-Za-z0-9_-]{43}$/.test(value);
          if ((invitation || value.startsWith('zd_')) && !window.isSecureContext) {
            subtitle('Відкрийте захищену адресу HTTPS', 'hint', 5000);
            return;
          }
          const options = { redirect: 'error', cache: 'no-store' };
          const response = invitation
            ? await fetch('/api/pair', { ...options, method: 'POST', body: value })
            : await fetch('/api/config', { ...options, headers: { Authorization: 'Bearer ' + value } });
          if (!response.ok) { subtitle(response.status === 401 ? UK.unauthorized : UK.offline, 'hint', 5000); return; }
          sessionStorage.removeItem('zhuzhyk.session');
          if (invitation) {
            localStorage.removeItem('zhuzhyk.token');
            localStorage.removeItem('shushyk.token');
          }
          sessionStorage.setItem('zhuzhyk.token', invitation ? (await response.json()).token : value);
          location.reload();
        } catch { subtitle(UK.offline, 'hint', 5000); }
        finally { field.disabled = false; }
      } else {
        if (!client.connected) { subtitle(UK.offline, 'hint', 5000); return; }
        sendText(value);
        field.value = '';
      }
    };
  }
}

// The PC has a newer page (backend/app/page.py): reload it at a quiet moment, without greeting again.
let myPage = '';
let reloadTimer = 0;
const QUIET_KEY = 'zhuzhyk.quietReload';
function pageVersion(v) {
  if (!v || (native.isNative && location.host === 'appassets.androidplatform.net')) return;   // the app's own copy
  clearTimeout(reloadTimer);
  if (!myPage) myPage = v;
  if (v !== myPage) reloadWhenQuiet();
}
let reloadWaits = '';
/** What a reload would spoil right now; '' = nothing. */
function notQuiet() {
  if (state !== 'idle') return state;
  if (!greeted) return 'not greeted yet';
  if (paused) return 'paused';
  if (voiceBusy() || command || cut) return 'talking';
  if (listenMode && listenMode !== 'wake') return 'listening';
  if (performance.now() < talkUntil) return 'a conversation';
  if (dlgOpen || installing) return 'the update dialog';
  if (music.on) return 'music';
  if (alarm.state().ringing) return 'the alarm';
  if (stage.busy) return 'an act';
  return '';
}
function reloadWhenQuiet() {
  const why = notQuiet();
  if (why) {
    if (why !== reloadWaits) native.log('info', `a new page waits: ${why}`);
    reloadWaits = why;
    reloadTimer = setTimeout(reloadWhenQuiet, 5000);
    return;
  }
  native.log('info', 'a new page: reloading');
  fetch('index.html', { cache: 'no-store' }).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (listenMode) native.cancelPcListening();
    try { sessionStorage.setItem(QUIET_KEY, '1'); } catch {}
    location.reload();
  }).catch(() => { reloadTimer = setTimeout(reloadWhenQuiet, 30000); });
}

/** A word from the house (POST /api/announce): wakes him quietly; waits while he listens, thinks or talks (up to a minute). */
function announce(a, since) {
  if (!primary || !a || !a.text) return;
  if (state === 'sleeping') alarmWake();
  if (state !== 'idle' || voiceBusy() || alarm.ringing || (paused && !music.on)) {
    if (performance.now() - since < 60000) setTimeout(() => announce(a, since), 1500);
    return;
  }
  director.activity();
  deliver({ text: a.text, language: a.language || lang, emotion: a.emotion || 'neutral', gesture: 'none',
            effect: 'none', command: 'none' });
}

function deliver(r) {
  lang = r.language || lang;
  const promised = command && command !== 'sleep' ? command : null;   // a second phrase cut his answer: what he promised in it still counts
  command = r.command && r.command !== 'none' ? r.command : promised;
  asked = !command && /\?[\s»"')]*$/.test(r.text || '');
  say(r.text, r.language, r.emotion, r.gesture);
  director.reply(r.effect, r.emotion);
}

// ---------------------------------------------------------------- remote control & keyboard
addEventListener('pointerdown', (e) => {
  if (!e.target?.closest?.('#chat, #disconnect')) timers.stop();
}, { passive: true });
addEventListener('keydown', (e) => {
  if (dlgOpen) {   // the update dialog has the remote: ←/→ between buttons, ↑/↓ scroll the notes, OK presses
    const btns = [dlg.yes, dlg.details, dlg.later].filter((b) => !b.hidden);
    const i = btns.indexOf(document.activeElement);
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      btns[(Math.max(0, i) + (e.key === 'ArrowRight' ? 1 : btns.length - 1)) % btns.length].focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      dlg.notes.scrollTop += e.key === 'ArrowDown' ? 80 : -80;
    } else if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack') {
      e.preventDefault();
      dlg.later.click();
    } else if (i < 0) {
      e.preventDefault();
      dlg.yes.focus();
    }
    return;   // OK on a focused button clicks it (the browser's own behaviour)
  }
  if (e.target?.closest?.('#chat')) return;
  const inField = e.target && e.target.tagName === 'INPUT';
  if (inField) { if (e.key === 'Enter') { sendText(e.target.value.trim()); e.target.value = ''; } return; }
  if (e.target && e.target.tagName === 'BUTTON') return;  // let buttons handle OK
  if (e.key === 'Enter' || e.key === ' ' || e.key === 'MediaPlayPause') {
    e.preventDefault();
    if (e.repeat) return;  // a held OK button must not toggle listening on and off
    if (alarm.ringing) {
      alarm.interaction('key');
      asked = false;
      if (listenMode) { native.stopListening(); listenMode = null; }
      if (voiceBusy()) { native.stopSpeaking(); finishSpeaking(); }
      if (state === 'listening') setState('idle');
      hideSubtitle(0);
      return;
    }
    if (timers.ringing && state !== 'listening') {
      timers.stop();
      asked = false;
      hideSubtitle(0);
      return;
    }
    if (state === 'listening' && listenMode === 'push') {
      // Ignore a second press in the first second: the recognizer is still starting.
      if (performance.now() - listenStartedAt > 1200) native.stopListening();
    }
    else if (state === 'speaking') { asked = false; native.stopSpeaking(); finishSpeaking(); touch(); }
    else startListening();
  } else if (cfg.debug && /^[1-9]$/.test(e.key)) {
    const all = [...EMOTION_NAMES];
    face.setEmotion(all[(+e.key - 1) % all.length]);
  } else touch();
});

// ---------------------------------------------------------------- frame loop + adaptive quality
let last = performance.now();
let fpsFrames = 0, fpsTime = 0, slowWindows = 0, fpsLogTick = 0;
let lastFps = 0;

// The TV renders a steady 30 fps (every other 60 Hz vsync): even motion beats a jittery 26-45.
const FRAME_MS = native.isNative ? 1000 / 30 : 0;
// ripples only while he really listens to someone: called by name (push / follow) or within 30 s of his
// last reply; not while the room ear just waits for his name
function earLevel(now) {
  if (!listenMode) return 0;
  return listenMode === 'wake' && now > talkUntil ? 0 : 1;
}

function frame(now) {
  if (paused) return;
  requestAnimationFrame(frame);
  if (FRAME_MS && now - last < FRAME_MS - 4) return;
  const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
  last = now;

  if (state === 'speaking') face.mouth = lips.sample(now);
  watchdog(now);
  director.update(dt, state);
  stage.update(dt);
  face.gazeOverride = stage.gaze();
  const ts = stage.timeScale;               // bullet time slows ZHUZHYK, not the stage
  face.ear = earLevel(now);
  const v = face.update(dt * ts);
  head.apply(v, face.fx, dt * ts, stage);
  effects.update(dt, head, state === 'sleeping', camera.aspect);
  world.tick(dt);
  alarm.frame(dt);
  renderer.setClearColor(effects.bg, 1);
  renderer.render(scene, camera);

  // FPS meter; in auto mode step down when the TV can't keep up
  fpsFrames++; fpsTime += dt;
  if (fpsTime >= 2) {
    const fps = fpsFrames / fpsTime;
    lastFps = Math.round(fps * 10) / 10;
    if (cfg.debug) {
      $('#dbg-fps').textContent = `${fps.toFixed(0)} fps · ${quality.name} · ${renderer.domElement.width}×${renderer.domElement.height}`;
    }
    // FPS goes to logcat even without the debug panel (every 2 s in debug, every 10 s otherwise)
    if (native.isNative && (cfg.debug || ++fpsLogTick % 5 === 0)) native.log('info', `fps ${fps.toFixed(1)} quality ${quality.name}`);
    if (auto && fps < (FRAME_MS ? 26 : 50) && quality.name !== 'low') {
      if (++slowWindows >= 2) {
        quality = quality.name === 'high' ? PROFILES.medium : PROFILES.low;
        renderer.setPixelRatio(quality.pixelRatio);
        renderer.setSize(innerWidth, innerHeight);
        head.particles.geometry.setDrawRange(0, quality.particles);
        native.log('info', `quality -> ${quality.name} (fps ${fps.toFixed(1)})`);
        slowWindows = 0;
      }
    } else slowWindows = 0;
    fpsFrames = 0; fpsTime = 0;
  }
}

/** Nothing may hang: a lost reply or a lost end of recording brings him back to idle. */
function watchdog(now) {
  const age = now - stateAt;
  if (state === 'thinking' && age > 60000) {
    setState('idle'); face.setEmotion('confused', 3); subtitle(UK.tooLong, 'hint', 4500);
  } else if (state === 'listening' && age > 30000) {
    listenMode = null; native.stopListening(); setState('idle'); hideSubtitle(0);
  } else if (state === 'error' && age > 20000 && client.connected) setState('idle');
}

// ---------------------------------------------------------------- boot: ZHUZHYK arrives (a different way each time)
setState('idle');
stage.set({ scale: 0 });
// compile every shader now (the screen is still empty) instead of freezing the first time an effect shows
try { renderer.compile(scene, camera); } catch (e) { native.log('warn', `precompile: ${e.message}`); }
requestAnimationFrame(frame);
let greetPending = true;
function greet() {
  if (greeted) return;
  greeted = true; greetPending = false;
  face.setEmotion('happy', 4);
  face.gesture('small_wave');
  head.sparkle(1);
  if (cfg.token) say(justUpdated ? `Ура! Я оновився до версії ${justUpdated}!` : UK.hello, 'uk', 'happy', 'none');
  else if (!native.isNative && !cfg.demo) subtitle(cfg.invitation ? 'Підтвердьте підключення до цього дому' : 'Введіть код або токен із ПК', 'hint');
}
let quietStart = false;   // the page reloaded itself: he comes back without a word
try { quietStart = sessionStorage.getItem(QUIET_KEY) === '1' && !justUpdated; sessionStorage.removeItem(QUIET_KEY); } catch {}
setTimeout(() => {
  director.live = true;
  if (greeted) return;
  stage.run(randomEntrance(director.c), quietStart ? () => { greeted = true; greetPending = false; } : greet);
  setTimeout(() => effects.prepare(), 9000);   // the Matrix glyphs, built in a quiet moment
}, 500);

// ---------------------------------------------------------------- debug panel (expression lab)
if (cfg.debug) {
  const info = native.deviceInfo();
  $('#dbg-dev').textContent = `${info.model || ''} · API ${info.sdk || '-'} · WebView ${info.webview || '-'}`;
  const row = (title, items, fn) => {
    const wrap = document.createElement('div');
    wrap.className = 'dbg-row';
    wrap.innerHTML = `<b>${title}</b>`;
    for (const it of items) {
      const b = document.createElement('button');
      b.textContent = it;
      b.onclick = () => fn(it);
      wrap.appendChild(b);
    }
    $('#dbg-lab').appendChild(wrap);
  };
  row('емоції', EMOTION_NAMES, (e) => face.setEmotion(e));
  row('жести', GESTURE_NAMES, (g) => face.gesture(g));
  row('стани', ['idle', 'listening', 'thinking', 'speaking', 'sleeping', 'error'], (s) => {
    setState(s);
    if (s === 'speaking') say('Ой, а я тут! Жужик на зв\'язку, привіт усім!', 'uk', null, null);
  });
  row('витівки', Object.keys(ALL_ACTS), (a) => { director.reset(); stage.run(ALL_ACTS[a](director.c)); });
  row('сон', ['заснути', 'прокинутись'], (q) => (q === 'заснути' ? setState('sleeping') : touch()));
  row('система', ['говорити', 'налаштування'], (q) => (q === 'говорити' ? startListening() : native.openSettings()));
}

// test hook (adb/CDP or the browser console): zhuzhyk.act('matrix'), zhuzhyk.fps()
window.zhuzhyk = {
  notQuiet,
  act: (name) => { director.reset(); stage.run(ALL_ACTS[name](director.c)); return Object.keys(ALL_ACTS); },
  fps: () => lastFps,
  sleep: () => { director.reset(); stage.cancel(); setState('sleeping'); },
  state: () => ({ state, listenMode, asked }),
  world,
  alarm,                       // zhuzhyk.alarm.ringNow(), .state(), .preview('07:30'), .stop()
  timeSync,                    // zhuzhyk.timeSync.burst(), .last()
  update: { check: native.checkUpdate, install: native.installUpdate, pending: native.pendingUpdate,
             dialog: (u, step, why) => showUpdateDialog(u || { version: '9.9.9', notes: '' }, step, why) },   // preview
};
window.zhuzhykStarted = true;   // see the watchdog in index.html
