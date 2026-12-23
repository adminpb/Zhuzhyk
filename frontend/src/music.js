// Songs in the TV's own YouTube app. The queue lives on the PC (backend/app/music.py): it says which song to open and
// when, this page passes that to the TV app (MusicRemote.kt) and pauses the song while somebody talks with him.
// Meanwhile he dances in the corner over YouTube, to the beat the PC microphone hears.
// Behind YouTube the page is hidden: no animation frames, only timers and events.

import { festive } from './season.js';

const CONTROL = [
  ['next', /^(?:далі|дальше|наступ[нл][а-яіїєґ]*|пропусти|перемкни)(?: (?:пісн[а-яіїєґ]*|трек|композиці[а-яіїєґ]*))?$/],
  ['next', /^(?:(?:давай|включи|включай|увімкни|вмикай|постав|грай) )?(?:інш|наступ[нл])[а-яіїєґ]* (?:пісн[а-яіїєґ]*|трек|композиці[а-яіїєґ]*)$/],
  ['next', /^(?:давай |включи |включай )?п?інш(?:у|а|ий|е)$/],   // «піншу»: so Whisper hears it over a song
  ['pause', /^(?:(?:постав |зроби )?(?:на )?пауз[ауи])$/],
  ['play', /^(?:грай|продовжуй|продовж|грай далі)$/],
  ['stop', /^(?:стоп|досить|вистачить|(?:вимкни|зупини) (?:музику|ютуб|ютюб))$/],
];

/** env: native, send(type, payload), say(text), log(level, msg), called (regex of his name),
 *  ask() = «yes?» and listen, free() = nothing is said, thought or listened to now; watch() = the page's watchdog (its frames sleep). */
export function createMusic(env) {
  const { native } = env;
  const name = new RegExp(`(?:${env.called.source})[а-яіїєґa-z]*`, 'gi');   // with its ending, wherever it is said
  let on = false;
  let paused = false;     // the song stands still now, for whatever reason
  let held = false;       // paused only for a conversation: goes on by itself after it
  let hearing = 0;        // his name was heard and the rest of the phrase is on its way (since when)
  let freeSince = 0;
  let timer = 0;
  const cmd = (name) => env.send('music.cmd', { name });

  function tick() {
    const now = performance.now();
    env.watch(now);
    if (hearing && now - hearing > 40000) hearing = 0;   // the end got lost
    if (!held || hearing || !env.free()) { freeSince = 0; return; }
    freeSince = freeSince || now;
    if (now - freeSince > 900) { held = false; freeSince = 0; cmd('play'); }
  }

  function over() {
    on = held = false; hearing = 0;
    clearInterval(timer);
  }

  native.on('music.called', () => { if (on) { hearing = performance.now(); music.hold(); } });
  for (const type of ['stt.result', 'stt.error', 'stt.end']) native.on(type, () => { hearing = 0; });
  native.on('music.beat', (b) => { if (on && !paused) native.danceBeat(b); });
  native.on('music.returned', () => { if (on) { over(); cmd('returned'); } });
  native.on('music.failed', () => { cmd('stop'); env.say('Ой, не знайшов ютюба на цьому телевізорі.'); });

  const music = {
    get on() { return on; },
    /** The song waits while they talk; a pause somebody asked for stays a pause. */
    hold() {
      if (!on || held || paused) return;
      held = true; freeSince = 0;
      cmd('pause');
    },
    /** A command of his (contract.py) without the _music. */
    command(name) {
      if (name === 'play' && !native.canPlayMusic()) {
        env.say('Пісні вмикатиму, щойно оновиш мене на телевізорі.');
        return;
      }
      if (name === 'pause') { held = false; paused = true; }
      if (name === 'resume') held = false;
      cmd({ play: 'start', resume: 'play' }[name] || name);
    },
    /** A phrase while music plays. True when it was a simple word for the music, done without Claude. */
    words(text) {
      if (!on) return false;
      const w = text.toLowerCase().replace(/[^\p{L}'’]+/gu, ' ').trim().replace(name, ' ').replace(/\s+/g, ' ').trim();
      if (!w) { env.ask(); return true; }   // only his name: nothing to guess from
      const hit = CONTROL.find(([, re]) => re.test(w));
      if (hit) music.command(hit[0] === 'play' ? 'resume' : hit[0]);
      return !!hit;
    },
    /** From the server. */
    play(p) {
      if (!on) { on = true; timer = setInterval(tick, 500); }
      held = paused = false; freeSince = 0;
      env.log('info', `music: ${p.artist} — ${p.title}`);
      native.playMusic(p.id);
      native.dance('dance', festive());
    },
    key(p) { paused = p.key === 'pause'; native.musicKey(p.key); native.dance(paused ? 'listen' : 'dance', festive()); },
    check() { env.send('music.state', { active: native.musicActive() }); },
    end(front) {
      over();
      native.endMusic(front);
    },
  };
  return music;
}
