// A trial, not a feature: does YouTube's embedded player work inside Жужик's page on this very TV?
// Say «Жужику, музика» or «Жужику, ютюб» (browser: ?ytprobe). It plays a few tracks for STEP_MS each and measures how fast
// they start, which ones refuse to be embedded, his fps next to the video, and whether his name is heard over music.
// Every line goes to the TV log and, as a request for a file that does not exist, to the backend's access log:
//   docker logs zhuzhyk-backend | grep ytprobe
// Loaded only when asked for. Delete it once the real player exists.

const STEP_MS = Number(new URLSearchParams(location.search).get('ytstep')) || 30000;
const START_LIMIT_MS = 15000;   // no picture by then: the track counts as failed
const LOUD = 60, QUIET = 12;    // the player's own volume, normal and while someone talks
const TRACKS = [   // art tracks (YouTube Music) and clips, small labels and major ones
  { id: 'QCgeitX5xg0', kind: 'song', bpm: 98, name: 'Bill Withers — Lovely Day' },
  { id: '8wWrzr3_46Y', kind: 'song', name: 'Океан Ельзи — Обійми' },
  { id: 'OPf0YbXqDm0', kind: 'clip', bpm: 115, name: 'Mark Ronson — Uptown Funk' },
  { id: '5Fv19KVVya8', kind: 'clip', name: 'KAZKA — Плакала' },
  { id: 'wuJIqmha2Hk', kind: 'song', bpm: 89, name: 'ELO — Mr. Blue Sky' },
  { id: '--Wokwe4-i0', kind: 'clip', name: 'Океан Ельзи — Обійми' },
];
const ERRORS = { 2: 'хибний номер', 5: 'помилка плеєра', 100: 'видалено', 101: 'вбудовування заборонене',
                 150: 'вбудовування заборонене', 153: 'YouTube не впізнав сторінку' };
const PLAYING = 1, PAUSED = 2, BUFFERING = 3;
// the player page has to live under a name, not an IP: see docs/player.html (?ytplayer= for a local test)
const PLAYER_URL = new URLSearchParams(location.search).get('ytplayer') || 'https://adminpb.github.io/Zhuzhyk/player.html';

// Жужик's own TV set: one size for every video, whatever its resolution, and the picture fills it,
// and the same share of any screen. Nothing lies over the picture itself. No filters or animation: cheap on the TV.
const CSS = `
#ytprobe { --u: min(1vw, 1.78vh); position: absolute; left: calc(4 * var(--u)); top: 50%; z-index: 15;
  width: calc(40 * var(--u)); transform: translateY(-48%); color: #fff3dc; font-size: calc(1.45 * var(--u)); line-height: 1.3; }
#ytprobe .yt-ant { position: absolute; left: 50%; bottom: 100%; width: calc(.45 * var(--u)); height: calc(6 * var(--u));
  background: linear-gradient(90deg, #4a3a2a, #c9b08a, #4a3a2a); transform-origin: 50% 100%; border-radius: 9em; }
#ytprobe .yt-ant::before { content: ''; position: absolute; left: 50%; top: calc(-.9 * var(--u)); width: calc(1.7 * var(--u));
  height: calc(1.7 * var(--u)); margin-left: calc(-.85 * var(--u)); border-radius: 50%; background: radial-gradient(circle at 35% 30%, #fff6a8, #ffd21f 45%, #d99a00); }
#ytprobe .yt-ant.l { transform: rotate(-32deg); } #ytprobe .yt-ant.r { transform: rotate(32deg); }
#ytprobe .yt-case { position: relative; padding: calc(1.5 * var(--u)) calc(1.5 * var(--u)) calc(.9 * var(--u)); border-radius: calc(2.4 * var(--u));
  background: linear-gradient(160deg, #d8924c, #a9652b 45%, #7d4519); border: calc(.25 * var(--u)) solid #5a3012;
  box-shadow: inset 0 calc(.25 * var(--u)) 0 rgba(255, 226, 170, .55), 0 calc(.8 * var(--u)) calc(2 * var(--u)) rgba(30, 15, 0, .45); }
#ytprobe .yt-frame { position: relative; width: 100%; padding-top: 56.25%; background: #000; overflow: hidden;
  border-radius: calc(.8 * var(--u)); box-shadow: 0 0 0 calc(.5 * var(--u)) #1d1410; }
#ytprobe iframe { position: absolute; left: 0; top: 0; width: 100%; height: 100%; border: 0; pointer-events: none; }
/* a song's picture is a square cover: a little over 16/9 larger, it fills the screen edge to edge (its top and bottom go past it) */
#ytprobe.cover iframe { left: -40%; top: -40%; width: 180%; height: 180%; }
#ytprobe .yt-panel { display: flex; align-items: center; gap: calc(.8 * var(--u)); margin-top: calc(1.2 * var(--u)); }
#ytprobe .yt-panel b { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 1px 2px #3a1c05; }
#ytprobe .yt-panel i { flex: none; width: calc(1.9 * var(--u)); height: calc(1.9 * var(--u)); border-radius: 50%; border: calc(.2 * var(--u)) solid #5a3012;
  background: linear-gradient(115deg, #ffe07a 44%, #5a3012 44% 56%, #ffc928 56%); }
#ytprobe .yt-leg { position: absolute; top: 100%; width: calc(1 * var(--u)); height: calc(2.6 * var(--u)); background: #5a3012; border-radius: 0 0 1em 1em; }
#ytprobe .yt-leg.l { left: 14%; transform: rotate(12deg); } #ytprobe .yt-leg.r { right: 14%; transform: rotate(-12deg); }
#ytprobe small { display: block; margin-top: calc(.3 * var(--u)); font-size: calc(1.1 * var(--u)); color: #ffe3b0; }`;

/** env: log(level, msg), fps(), state(), quality(), info, awake() (no dozing off),
 *  dance(opts) (acts.js groove, when he is free), onClose() */
export function startProbe(env) {
  const style = document.createElement('style');
  style.textContent = CSS;
  const box = document.createElement('div');
  box.id = 'ytprobe';
  box.innerHTML = '<span class="yt-ant l"></span><span class="yt-ant r"></span><span class="yt-leg l"></span><span class="yt-leg r"></span>'
    + '<div class="yt-case"><div class="yt-frame"><iframe tabindex="-1" allow="autoplay; encrypted-media"></iframe></div>'
    + '<div class="yt-panel"><b></b><i></i><i></i></div><small></small></div>';
  document.head.appendChild(style);
  document.body.appendChild(box);
  const title = box.querySelector('b'), hint = box.querySelector('small');
  const frame = box.querySelector('iframe');
  const cmd = (yt, extra) => frame.contentWindow?.postMessage({ yt, ...extra }, '*');

  let ready = false, ytState = -1, closed = false, i = -1, askedAt = 0, startedAt = 0, stepTimer = 0, startTimer = 0;
  let ducked = false, fps = [], stalls = 0, voiceHits = 0;
  const results = [];
  const t0 = performance.now();

  function report(line) {
    env.log('info', `ytprobe ${line}`);
    fetch(`/ytprobe?${encodeURIComponent(line)}`).catch(() => {});
  }
  function show(text) {
    title.textContent = text;
    hint.textContent = 'OK пауза · → далі · ← закрити · «Жужику, стоп / далі / пауза»';
  }

  function finishStep(outcome) {
    clearTimeout(stepTimer); clearTimeout(startTimer);
    if (i < 0 || i >= TRACKS.length || results[i]) return;
    const mean = fps.length ? (fps.reduce((a, b) => a + b, 0) / fps.length).toFixed(1) : '-';
    const start = startedAt ? `${Math.round(startedAt - askedAt)}ms` : '-';
    results[i] = { ok: !!startedAt };
    report(`track=${i + 1} id=${TRACKS[i].id} kind=${TRACKS[i].kind} result=${outcome} start=${start} `
      + `fps=${mean} min=${fps.length ? Math.min(...fps) : '-'} stalls=${stalls} quality=${env.quality()}`);
  }

  function next(outcome = 'skipped') {
    if (closed || !ready) return;
    finishStep(outcome);
    i++;
    if (i >= TRACKS.length) { finish(); return; }
    const t = TRACKS[i];
    box.classList.toggle('cover', t.kind === 'song');
    askedAt = performance.now(); startedAt = 0; fps = []; stalls = 0;
    show(`${i + 1}/${TRACKS.length} · ${t.name}`);
    cmd('load', { id: t.id });
    startTimer = setTimeout(() => next('no-start'), START_LIMIT_MS);
  }

  function finish() {
    const ok = results.filter((r) => r.ok).length;
    report(`done ok=${ok}/${TRACKS.length} voice=${voiceHits}`);
    cmd('stop');
    title.textContent = `Проба завершена: зіграло ${ok} з ${TRACKS.length}`;
    hint.textContent = 'Закриється сама за 15 секунд';
    stepTimer = setTimeout(close, 15000);
  }

  function onState(data) {
    ytState = data;
    if (data === PLAYING && !startedAt && i >= 0 && i < TRACKS.length) {
      startedAt = performance.now();
      clearTimeout(startTimer);
      stepTimer = setTimeout(() => next('played'), STEP_MS);
    } else if (data === BUFFERING && startedAt) stalls++;
  }
  function onError(data) {
    if (i >= TRACKS.length) return;
    title.textContent = `Не грає: ${ERRORS[data] || `помилка ${data}`}`;
    next(`error-${data}`);
  }

  function togglePause(want) {
    if (!ready || !startedAt) return;
    const playing = ytState === PLAYING;
    const pause = want === undefined ? playing : want;
    clearTimeout(stepTimer);
    if (pause) cmd('pause');
    else { cmd('play'); stepTimer = setTimeout(() => next('played'), STEP_MS); }
    report(`pause=${pause}`);
  }

  // he keeps quiet company: the music steps back while someone talks to him or he answers
  const tick = setInterval(() => {
    if (!ready) return;
    const talking = ['listening', 'thinking', 'speaking'].includes(env.state());
    if (talking !== ducked) {
      ducked = talking;
      cmd('volume', { value: ducked ? QUIET : LOUD });
    }
    // he dances beside his TV
    if (ytState === PLAYING && !talking) {
      const track = i;
      env.dance({ x: 1.4, bpm: TRACKS[i]?.bpm || 105, on: () => !closed && ytState === PLAYING && i === track });
    }
  }, 200);
  const sample = setInterval(() => {
    env.awake();
    if (startedAt && performance.now() - startedAt > 3000 && ytState !== PAUSED) fps.push(env.fps());
  }, 2000);

  // Capture phase: the page's own keys (talk, wake) wait while the player is open. The iframe must never hold
  // the focus, or the remote would talk to YouTube instead of us.
  function onKey(e) {
    const act = { Enter: () => togglePause(), ' ': () => togglePause(), MediaPlayPause: () => togglePause(),
                  ArrowRight: () => next(), MediaTrackNext: () => next(),
                  ArrowLeft: close, Escape: close, MediaStop: close }[e.key];
    if (!act || e.target?.tagName === 'INPUT') return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (!e.repeat) { report(`key=${e.key}`); act(); }
  }
  const onBlur = () => setTimeout(() => {
    if (!closed && document.activeElement?.tagName === 'IFRAME') { document.activeElement.blur(); window.focus(); report('focus=taken-back'); }
  }, 0);
  addEventListener('keydown', onKey, true);
  addEventListener('blur', onBlur);

  /** A phrase from the mic. called: with his name, or after the voice button. Returns true when it was for the player. */
  function voice(text, called) {
    const playing = ytState === PLAYING;
    report(`heard called=${called} playing=${playing} chars=${text.length}`);   // the length only: talk at home stays home
    if (!called) return true;   // song lyrics and talk in the room
    voiceHits++;
    if (/стоп|вимкн|закрий|досить/i.test(text)) close();
    else if (/далі|наступн|інш/i.test(text)) next();
    else if (/пауз|зачекай/i.test(text)) togglePause(true);
    else if (/продовж|грай/i.test(text)) togglePause(false);
    else return false;          // something else: let him answer
    return true;
  }

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(stepTimer); clearTimeout(startTimer); clearInterval(tick); clearInterval(sample);
    removeEventListener('keydown', onKey, true);
    removeEventListener('blur', onBlur);
    removeEventListener('message', onMessage);
    box.remove(); style.remove();
    report('closed');
    env.onClose();
  }

  title.textContent = 'Музика: завантажую…';
  report(`start webview=${env.info.webview || '-'} model=${env.info.model || '-'}`);
  function onMessage(e) {
    if (e.source !== frame.contentWindow || !e.data?.yt) return;
    const { yt, data } = e.data;
    if (yt === 'ready' && !ready) {
      ready = true;
      cmd('volume', { value: LOUD });
      report(`ready=${Math.round(performance.now() - t0)}ms`);
      next();
    } else if (yt === 'state') onState(data);
    else if (yt === 'error') onError(data);
    else if (yt === 'blocked') report('autoplay=blocked');
    else if (yt === 'volume') report(`duck=${ducked} volume=${data}`);
  }
  addEventListener('message', onMessage);
  frame.src = PLAYER_URL;
  startTimer = setTimeout(() => {
    if (ready) return;
    report('failed player page silent for 20 s');
    title.textContent = 'Плеєр не завантажився';
    hint.textContent = '←: закрити';
    stepTimer = setTimeout(close, 8000);
  }, 20000);
  return { voice, close, next: () => { if (ready) next(); } };
}
