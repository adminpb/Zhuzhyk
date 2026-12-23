// ZHUZHYK's repertoire: ways to arrive and leave, things he does when bored, sleep, and movie flashbacks.
// Every act is a generator over the stage (see stage.js); `c` is the context built in main.js:
//   { st, face, head, fx, think(text, ms), aspect(), setState(s) }
// Entrances end at home; exits end off screen; everything else starts and ends at home.

import { festive } from '../season.js';
import { EASE } from './stage.js';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const side = () => (Math.random() < 0.5 ? -1 : 1);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const HALF_H = 8.2 * Math.tan((17 * Math.PI) / 180);   // visible half height at the head's depth

// ------------------------------------------------------------------ entrances
export function* flyIn(c, s = side()) {
  const { st, face, head } = c;
  st.set({ x: s * 7.5, y: 1.4, z: 0, scale: 1, spin: 0 }); head.resetTrail();
  face.setEmotion('excited', 3);
  yield st.to({ x: 0, y: 0 }, 1.4, 'outBack');
  face.impulse('squash', 2); face.gesture('small_wave');
}

export function* dropIn(c) {
  const { st, face, head } = c;
  st.set({ x: rand(-0.5, 0.5), y: 6.5, z: 0, scale: 1, spin: 0 }); head.resetTrail();
  face.setEmotion('surprised', 1.5);
  yield st.to({ x: 0, y: 0 }, 0.75, 'in');
  face.impulse('squash', -4.5); head.sparkle(0.6);           // splat!
  yield st.to({ y: 0.5 }, 0.22, 'out');
  yield st.to({ y: 0 }, 0.25, 'in');
  face.impulse('squash', -1.5);
  face.setEmotion('happy', 3);
}

/** Crawls in from under the bottom edge: peeks, looks around, hops up. */
export function* crawlUp(c) {
  const { st, face, head } = c;
  const x0 = rand(-2, 2);
  st.set({ x: x0, y: -5.6, z: 0, scale: 1, spin: 0 }); head.resetTrail();
  face.setEmotion('curious', 6);
  yield st.to({ y: -2.6 }, 1.6, 'out');                          // eyes and tuft above the edge
  st.look = { x: -0.9, y: 0.1 }; yield st.wait(0.9);
  st.look = { x: 0.9, y: 0.1 }; yield st.wait(0.9);
  st.look = { x: 0, y: 0.2 }; face.setEmotion('playful', 4); yield st.wait(0.6);
  st.look = null;
  for (let i = 1; i <= 3; i++) {
    face.impulse('squash', 1.6);
    yield st.to({ y: -2.6 + i * 0.867, x: x0 * (1 - i / 3) }, 0.38, 'out');
    yield st.wait(0.12);
  }
  face.gesture('giggle');
}

/** Peeks in from the side, hides, then flies in for real. */
export function* peekIn(c, s = side()) {
  const { st, face, head } = c;
  st.set({ x: s * 7.2, y: 0.3, z: 0, scale: 1, spin: 0 }); head.resetTrail();
  face.setEmotion('curious', 5);
  yield st.to({ x: s * 4.7 }, 1.0, 'out');
  face.gesture('head_tilt'); st.look = { x: -s * 0.5, y: 0 };
  yield st.wait(1.3);
  face.setEmotion('shy', 2);
  yield st.to({ x: s * 7.2 }, 0.35, 'in');
  st.look = null;
  yield st.wait(0.9);
  face.setEmotion('playful', 4);
  yield st.to({ x: 0, y: 0 }, 1.1, 'outBack');
  face.impulse('squash', 2); face.gesture('giggle');
}

/** Teleports in with a pop of sparkles. */
export function* popIn(c) {
  const { st, face, head } = c;
  st.set({ x: 0, y: 0, z: 0, scale: 0, spin: 0 }); head.resetTrail();
  head.sparkle(1.4); head.sweep();
  yield st.to({ scale: 1.18 }, 0.28, 'out');
  face.impulse('squash', 2.5);
  yield st.to({ scale: 1 }, 0.3, 'inOut');
  face.setEmotion('happy', 3);
}

/** Spirals in from far away. */
export function* zoomIn(c) {
  const { st, face, head } = c;
  st.set({ x: 0, y: 0, z: -45, scale: 1, spin: 0 }); head.resetTrail();
  face.setEmotion('excited', 4);
  yield st.path((e) => ({ z: -45 * (1 - e), x: Math.sin(e * Math.PI * 3) * 3.2 * (1 - e), y: Math.cos(e * Math.PI * 3) * 1.4 * (1 - e), spin: (1 - e) * Math.PI * 4 }), 2.4, 'out');
  st.set({ spin: 0 });
  face.impulse('squash', 2); head.sparkle(0.8);
}

export const ENTRANCES = { flyIn, dropIn, crawlUp, peekIn, popIn, zoomIn };
export function* randomEntrance(c) { yield* pick(Object.values(ENTRANCES))(c); }

// ------------------------------------------------------------------ exits
export function* flyOut(c, s = side()) {
  const { st, face } = c;
  face.setEmotion('excited', 3);
  yield st.to({ x: -s * 0.7 }, 0.45, 'inOut');                 // wind-up
  face.impulse('squash', -1.4);
  yield st.to({ x: s * 7.5, y: 1.2 }, 0.9, 'in');
}

export function* rocketUp(c) {
  const { st, face } = c;
  face.setEmotion('excited', 3); face.impulse('squash', -2.2);
  yield st.wait(0.35);
  face.impulse('squash', 3);
  yield st.to({ y: 6.5 }, 0.8, 'in');
}

export function* sinkDown(c) {
  const { st, face } = c;
  face.setEmotion('playful', 4); face.gesture('small_wave');
  yield st.to({ y: -5.8 }, 2.4, 'inOut');
}

export function* shrinkAway(c) {
  const { st, face } = c;
  face.setEmotion('excited', 3);
  yield st.path((e) => ({ z: -50 * e, spin: e * Math.PI * 4, x: Math.sin(e * Math.PI * 2) * 1.5 }), 1.8, 'in');
  st.set({ spin: 0 });
}

export function* poofOut(c) {
  const { st, head } = c;
  yield st.to({ scale: 1.2 }, 0.15, 'out');
  head.sparkle(1.4); head.sweep();
  yield st.to({ scale: 0 }, 0.25, 'in');
}

const EXITS = [flyOut, rocketUp, sinkDown, shrinkAway, poofOut];

/** Back home fast (the user wants ZHUZHYK): from off screen by a pop or a drop, else a quick glide. */
export function* recall(c) {
  const { st, fx, face, head } = c;
  fx.allOff();
  st.timeScale = 1; st.look = null;
  head.resetTuft();
  if (st.away) {
    yield* (Math.random() < 0.6 ? popIn : dropIn)(c);
  } else {
    const turn = Math.round(st.spin / (Math.PI * 2)) * Math.PI * 2;
    yield st.to({ x: 0, y: 0, z: 0, scale: 1, spin: turn }, 0.5, 'out');
    st.set({ spin: 0 });
  }
  // eye contact with whoever called him: «м?»
  st.look = { x: 0, y: 0.04 };
  face.setEmotion('curious', 2.5); face.gesture('head_tilt');
  yield st.wait(1.3);
  st.look = null;
}

// ------------------------------------------------------------------ calm quirks (short, stay home)
function* yawn(c) { c.face.gesture('yawn'); yield c.st.wait(2.6); }
function* hiccup(c) { c.face.gesture('hiccup'); c.head.sparkle(0.25); yield c.st.wait(0.8); }
function* doze(c) { c.face.gesture('doze'); yield c.st.wait(3.2); }
function* sneeze(c) { c.face.gesture('sneeze'); yield c.st.wait(1.05); c.head.sparkle(0.5); yield c.st.wait(0.8); c.face.gesture('giggle'); yield c.st.wait(1); }
function* lookAround(c) { c.face.gesture('look_around'); yield c.st.wait(2.6); }
function* tuftPlay(c) {
  const { st, face, head } = c;
  head.flopTuft(); yield st.wait(0.45);
  face.gesture('look_tuft'); yield st.wait(1.05);
  face.gesture('blow'); yield st.wait(0.25);
  head.blowTuft(); face.impulse('squash', 1); yield st.wait(1);
}
function* stretchYawn(c) { c.face.gesture('stretch'); yield c.st.wait(2.4); c.face.gesture('yawn'); yield c.st.wait(2.6); }

// ------------------------------------------------------------------ bored: bigger antics
/** A house spirit's duty: goes to check the house, comes back with a report. */
function* trip(c) {
  c.face.setEmotion('curious', 4); c.face.gesture('look_around');
  c.think(pick(['Піду гляну, чи все гаразд у хаті…', 'Перевірю кухню — чи ніхто не забув вимкнути плиту…',
    'Злітаю подивлюся у вікно, що там надворі…', 'Щось шарудить у коридорі… Піду гляну!']), 2800);
  yield c.st.wait(2.8);
  yield* pick(EXITS)(c);
  yield c.st.wait(rand(4, 9));
  yield* randomEntrance(c);
  c.think(pick(['Все гаразд, я перевірив!', 'У хаті порядок!', 'Нічого страшного — то був кіт… здається.',
    'Повернувся! Надворі темно і тихо.']), 2800);
}

function* wander(c) {
  const { st, face } = c;
  const s = side();
  face.setEmotion('curious', 9);
  c.think('Обійду кімнату, гляну, що де лежить…', 2600);
  yield st.to({ x: s * 2.9, y: 0.3 }, 2.0, 'inOut');
  face.gesture('look_around'); yield st.wait(2.6);
  yield st.to({ x: -s * 2.6, y: -0.2 }, 3.0, 'inOut');
  st.look = { x: -s * 0.9, y: 0.3 }; yield st.wait(1.4); st.look = null;
  yield st.to({ x: 0, y: 0 }, 1.8, 'inOut');
}

export function* spinTrick(c, talk = true) {
  const { st, face, head } = c;
  if (talk) { c.think('Потренуюся, поки ніхто не бачить…', 2400); yield st.wait(2.4); }
  face.setEmotion('playful', 3); face.impulse('squash', -1.5);
  yield st.wait(0.3);
  face.impulse('squash', 2.5); head.sparkle(0.9);
  yield st.path((e) => ({ spin: e * Math.PI * 4, y: Math.sin(e * Math.PI) * 0.6 }), 1.3, 'inOut');
  st.set({ spin: 0 });
  c.think('Та-дам!', 1800);
  face.setEmotion('dizzy', 2.6);
  yield st.wait(2.8);
  face.setEmotion('proud', 3);
}

export function* dance(c) {
  const { st, face, head } = c;
  face.setEmotion('happy', 8);
  c.think('♪ Заспіваю собі, щоб не нудьгувати… ля-ля-ля ♪', 4000);
  for (let i = 0; i < 2; i++) {
    face.gesture('wiggle');
    yield st.path((e) => ({ x: Math.sin(e * Math.PI * 2) * 0.9, y: Math.abs(Math.sin(e * Math.PI * 4)) * 0.35 }), 1.6);
  }
  face.gesture('hop'); head.sparkle(0.6);
  yield st.path((e) => ({ spin: e * Math.PI * 2 }), 0.8, 'inOut');
  st.set({ spin: 0 });
}

/** Dances to real music beside the player until on() says stop, then flies home. The sound itself is out of reach
 *  (YouTube's frame), so the beat comes from the track's bpm. Every move takes 8 beats and ends where it began. */
export function* groove(c, { x = 1.5, y = 0, scale = 1, bpm = 105, on }) {
  const { st, face, head } = c;
  const beat = 60 / bpm;
  const hop = (b, h) => Math.abs(Math.sin(b * Math.PI)) * h * scale;
  const moves = [
    (b) => ({ x: x + Math.sin(b * Math.PI / 2) * 0.35 * scale, y: y + hop(b, 0.16) }),            // sway
    (b) => ({ x, y: y + hop(b, 0.34) }),                                                           // jump
    (b) => ({ x: x + Math.sin(b * Math.PI) * 0.16 * scale, y: y + hop(b * 2, 0.08) }),             // shimmy
    (b) => ({ x, y: y + hop(b, 0.12), spin: EASE.inOut(clamp((b - 4) / 4, 0, 1)) * Math.PI * 2 }), // a turn at the end
  ];
  yield st.to({ x, y, z: 0, scale, spin: 0 }, 0.7, 'inOut');
  st.look = { x: 0, y: 0.03 };
  for (let n = 0; on(); n++) {
    if (n % 4 === 0) face.setEmotion(n % 8 ? 'playful' : 'happy', beat * 32);
    const move = n % 4 === 3 ? moves[3] : pick(moves.slice(0, 3));
    let last = -1;
    face.gesture('wiggle');
    for (let half = 0; half < 2 && on(); half++) {   // looks twice a move whether the music still plays
      yield st.path((e) => {
        const b = (half + e) * 4, now = Math.floor(b);
        if (now !== last) { last = now; face.impulse('squash', -0.9); }   // down on the beat
        return move(b);
      }, beat * 4);
    }
    st.set({ spin: 0 });
    if (n % 4 === 3) head.sparkle(0.5);
  }
  st.look = null;
  yield st.to({ x: 0, y: 0, z: 0, scale: 1, spin: 0 }, 0.6, 'inOut');
}

export function* flyAround(c, talk = true) {
  const { st, face } = c;
  if (talk) c.think('Розімну крильця!', 2400);
  face.setEmotion('excited', 6);
  yield st.path((e) => ({ x: Math.sin(e * Math.PI * 2) * 3.3, y: Math.sin(e * Math.PI * 4) * 1.1, scale: 1 - 0.2 * Math.sin(e * Math.PI) }), 5.0, 'inOut');
  face.impulse('squash', 2);
}

export function* peekaboo(c, talk = true) {
  if (talk) { c.think('Пограймося в хованки! Раз, два, три…', 2600); yield c.st.wait(2.4); }
  yield* flyOut(c);
  yield c.st.wait(rand(2, 4));
  yield* peekIn(c);
}

function* sigh(c) {
  c.face.setEmotion('bored', 8);
  c.think(pick(['Нудно мені…', 'Ех… хоч би хтось заговорив.', 'Що б його таке утнути…', 'Ну і тиша…']), 3000);
  yield c.st.wait(3.2);
}

/** A firefly drifts in, ZHUZHYK follows it with his eyes, it lands on his nose — achoo! */
export function* firefly(c) {
  const { st, face, head, fx } = c;
  const ff = fx.firefly;
  const s = side();
  let fp = { x: s * 6.5, y: 1.2, z: 1.0 };
  ff.position.set(fp.x, fp.y, fp.z); ff.visible = true;
  const track = () => { st.look = { x: clamp((fp.x - st.x) / 3.5, -1, 1), y: clamp((fp.y - st.y - 0.25) / 2.2, -0.9, 0.9) }; };
  face.setEmotion('curious', 12);
  yield st.path((e, t) => {
    const a = t * Math.PI * 4;
    const k = Math.min(1, t / 0.18);
    const lx = 2.8 * Math.sin(a + (s > 0 ? 1.57 : -1.57)), ly = 0.7 + 1.2 * Math.sin(a * 1.7);
    fp = { x: s * 6.5 + (lx - s * 6.5) * k, y: 1.2 + (ly - 1.2) * k, z: 1.0 };
    ff.position.set(fp.x, fp.y, fp.z); track();
    return { x: fp.x * 0.25 * k };
  }, 7.5);
  // lands on the nose
  const from = { ...fp };
  face.setEmotion('surprised', 2);
  yield st.path((e) => {
    fp = { x: from.x + (0 - from.x) * e, y: from.y + (0.18 - from.y) * e, z: from.z + (1.3 - from.z) * e };
    ff.position.set(fp.x, fp.y + Math.sin(e * Math.PI) * 0.5, fp.z); track();
    return { x: from.x * 0.25 * (1 - e) };
  }, 1.4, 'inOut');
  st.look = null;
  face.gesture('nose_look');
  yield st.wait(1.8);
  face.gesture('sneeze');
  yield st.wait(0.98);                                     // ...CHOO
  const away = { x: side() * 8, y: rand(2, 4) };
  head.sparkle(0.5);
  yield st.path((e) => { ff.position.set(away.x * e, 0.18 + (away.y - 0.18) * e, 1.3); }, 0.8, 'in');
  ff.visible = false;
  face.setEmotion('playful', 3); face.gesture('giggle');
  c.think('Апчхи! Ой… світлячок утік.', 2600);
  yield st.wait(1.5);
}

// ------------------------------------------------------------------ the unruly antennae
/** Tidying up by magic (no props: he is a spirit). His antennae are tangled; blowing at them curls them into springs,
 *  two glowing waves of thought lay them neatly back, he shows off — and a draught ruins it all. */
export function* hairSalon(c, talk = true) {
  const { st, face, head } = c;
  const T = (text, ms) => { if (talk) c.think(text, ms); };
  face.setEmotion('confused', 3); face.gesture('look_tuft'); head.styleTuft(-0.4);
  T('Щось у мене антенки сьогодні поплуталися… Час для укладки!', 3000);
  yield st.wait(3);
  // he blows up at his own antennae: they flutter and curl up
  st.look = { x: 0, y: 0.9 };
  face.gesture('blow');
  yield st.path((e) => { head.setWind(Math.sin(e * 24) * 0.9, 1); }, 2.4);
  head.setWind(0, 0); head.styleTuft(-1); face.impulse('squash', 1.5);
  st.look = null;
  face.setEmotion('surprised', 2);
  T('Ой… тепер вони як пружинки!', 2400);
  yield st.wait(2.4);
  // concentration: two glowing waves run over him and the antennae lie neatly back
  face.setEmotion('curious', 3); face.gesture('look_tuft');
  T('Зараз… силою думки!', 2000);
  yield st.wait(1.5);
  head.sweep(); head.sparkle(1.0); head.styleTuft(0.3); face.impulse('squash', 1);
  yield st.wait(1.0);
  head.sweep(); head.sparkle(1.3); head.styleTuft(1); face.impulse('squash', 1.3);
  yield st.wait(1.0);
  // showing off: a slow half-turn
  st.look = { x: 0.6, y: 0.1 };
  yield st.to({ spin: 0.55 }, 0.8, 'inOut');
  face.setEmotion('proud', 6); face.gesture('head_tilt'); head.sparkle(0.7);
  T('Ну красень! Справжній модний джмелик.', 3000);
  yield st.wait(2.2);
  yield st.to({ spin: 0 }, 0.8, 'inOut');
  st.look = null;
  yield st.wait(1.0);
  // the punchline: a draught
  head.setWind(1, 1); face.setEmotion('surprised', 1.5);
  yield st.wait(0.7);
  head.styleTuft(0); head.setWind(0, 0);
  face.setEmotion('grumpy', 2.5);
  T('Ну от… знову стирчать.', 2600);
  yield st.wait(2.6);
  face.setEmotion('playful', 3); face.gesture('giggle');
  yield st.wait(1.2);
}

/** Bumblebees "shouldn't be able to fly" with such tiny wings: full power, and he takes off anyway. */
export function* propeller(c, talk = true) {
  const { st, face, head } = c;
  face.setEmotion('playful', 3); face.gesture('look_tuft');
  if (talk) c.think('Кажуть, з такими крихітними крильцями джмелі літати не можуть… А ну дивись!', 3200);
  yield st.wait(talk ? 3.0 : 1.2);
  head.spinTuft(5); yield st.wait(0.6);
  head.spinTuft(16); face.setEmotion('excited', 6);
  yield st.to({ y: 1.0 }, 1.4, 'inOut');
  yield st.path((e) => ({ x: Math.sin(e * Math.PI * 2) * 1.3, y: 1.0 + Math.sin(e * Math.PI * 4) * 0.15 }), 2.4);
  head.spinTuft(7);
  yield st.to({ x: 0, y: 0 }, 1.2, 'inOut');
  head.spinTuft(0); face.impulse('squash', -2.5);
  face.setEmotion('proud', 3); head.sparkle(0.6);
  if (talk) c.think('Ух… а я ж казав, що зможу!', 2400);
  yield st.wait(2.6);
}

// ------------------------------------------------------------------ movie flashbacks
/** The Matrix: green glyph rain, "wake up, Neo", bullet time. */
export function* matrix(c, talk = true) {
  const { st, face, head, fx } = c;
  // the trigger: the screen glitches green twice, ZHUZHYK notices
  fx.on('matrix'); yield st.wait(0.22); fx.off('matrix'); yield st.wait(0.7);
  face.setEmotion('surprised', 2); st.look = { x: 0.7, y: 0.4 };
  fx.on('matrix'); yield st.wait(0.18); fx.off('matrix'); yield st.wait(0.9);
  st.look = null;
  if (talk) c.think('Ой… що це з екраном?', 2000);
  yield st.wait(1.6);
  fx.on('matrix');
  yield st.wait(1.4);
  face.setEmotion('curious', 6); face.gesture('look_around');
  if (talk) c.think('Прокинься, Нео… Матриця тебе має.', 3500);
  yield st.wait(3.6);
  if (talk) c.think('Слідуй за білим кроликом…', 3000);
  yield st.wait(2.4);
  yield* matrixDodge(c, talk);
}

export function* matrixDodge(c, talk = false) {
  const { st, face, head, fx } = c;
  fx.on('matrix');
  st.timeScale = 0.4; face.gesture('matrix_dodge'); face.setEmotion('surprised', 4); head.sparkle(0.4);
  yield st.path((e) => ({ x: -Math.sin(e * Math.PI) * 0.5 }), 6.2);
  st.timeScale = 1;
  face.setEmotion('proud', 4);
  if (talk) c.think('Ложки не існує.', 2600);
  yield st.wait(2.6);
  fx.off('matrix');
  yield st.wait(1.2);
}

/** E.T.: a full moon, ZHUZHYK flies across it as a silhouette. */
export function* moon(c, talk = true) {
  const { st, face, head, fx } = c;
  fx.on('moon');                                   // the trigger: the moon rises behind him
  yield st.wait(1.8);
  face.setEmotion('surprised', 2); face.gesture('look_up');
  st.look = { x: 0.6, y: 0.8 };
  yield st.wait(1.6);
  face.setEmotion('love', 2);
  yield st.wait(1.2);
  st.look = null;
  if (talk) c.think('Ох, який місяць… Полетіли!', 2600);
  yield* rocketUp(c);
  yield st.wait(0.6);
  const halfW = HALF_H * c.aspect(), m = fx.moonPos, sc = 0.4;
  const yM = m.y * HALF_H + 0.1 - 0.25 * sc, xM = m.x * halfW;
  const x0 = -halfW - 1.5, x1 = halfW + 1.5, eM = (xM - x0) / (x1 - x0);
  st.set({ x: x0, y: yM, z: 0, scale: sc, spin: 0 }); head.resetTrail();
  face.setEmotion('happy', 8);
  yield st.path((e) => ({ x: x0 + (x1 - x0) * e, y: yM + (e - eM) * 0.9 }), 6.5);
  if (talk) c.think('Додому…', 2000);
  fx.off('moon');
  yield st.wait(1.2);
  st.set({ scale: 1 });
  yield* dropIn(c);
}

/** Terminator: red HUD, "I'll be back", sinks into the molten steel, comes back. */
export function* terminator(c, talk = true) {
  const { st, face, fx } = c;
  if (talk) { c.think('Увімкну режим охорони дому!', 2200); face.setEmotion('proud', 3); yield st.wait(2.2); }
  fx.on('terminator'); face.setEmotion('grumpy', 3);
  yield st.wait(1.6);
  face.gesture('look_around');
  yield st.wait(2.7);
  face.setEmotion('proud', 7);
  if (talk) c.think('Я ще повернусь.', 2600);
  yield st.wait(2.4);
  yield st.to({ y: -5.8 }, 3.4, 'inOut');
  fx.off('terminator');
  yield st.wait(rand(2.5, 4));
  yield* dropIn(c);
  if (talk) c.think('Я повернувся!', 2200);
}

/** Star Wars: hyperspace jump away and back. */
export function* hyperspace(c, talk = true) {
  const { st, face, head, fx } = c;
  face.setEmotion('excited', 4);
  if (talk) c.think('Нудно… Злітаю до зірок! Стрибок у гіперпростір!', 2600);
  fx.on('warp'); fx.setWarp(0);
  yield st.wait(1.6);
  fx.setWarp(1); face.impulse('squash', -1.8);
  yield st.wait(0.5);
  yield st.to({ z: -60 }, 0.7, 'in');
  yield st.wait(2.2);
  st.set({ x: 0, y: 0, z: -60, scale: 1 }); head.resetTrail();
  yield st.to({ z: 0 }, 1.0, 'outBack');
  fx.setWarp(0); face.impulse('squash', 2.5); head.sparkle(1);
  fx.off('warp'); face.setEmotion('proud', 3);
  yield st.wait(1);
}

/** Rain! The flowers on his meadow get a drink: a happy dance. */
export function* rain(c, talk = true) {
  const { st, face, fx } = c;
  fx.on('rain');                                   // the trigger: it starts raining
  yield st.wait(1.6);
  face.setEmotion('surprised', 2); face.gesture('look_up');
  yield st.wait(1.8);
  face.setEmotion('excited', 6);
  if (talk) c.think('Дощик! Квіточки нап\'ються — буде більше нектару!', 3000);
  face.gesture('hop');
  yield st.wait(0.9);
  yield* rainDance(c);
}

export function* rainDance(c) {
  const { st, face, fx } = c;
  fx.on('rain');
  for (let i = 0; i < 2; i++) {
    face.gesture('wiggle');
    yield st.path((e) => ({ x: Math.sin(e * Math.PI * 2) * 1.2, y: Math.abs(Math.sin(e * Math.PI * 4)) * 0.3 }), 1.6);
  }
  st.look = { x: 0, y: 0.9 }; face.gesture('look_up');
  yield st.wait(2.2);
  st.look = null;
  fx.off('rain'); face.setEmotion('happy', 3);
  yield st.wait(1);
}

// ------------------------------------------------------------------ mischief
/** A prank: ZHUZHYK sneaks to the switch, turns the light off (only his eyes glow), giggles, turns it back on. */
export function* lightsOff(c, talk = true) {
  const { st, face, fx, head } = c;
  face.setEmotion('playful', 5); face.gesture('look_around');
  if (talk) c.think('Тсс… зараз буде капость!', 2400);
  yield st.wait(1.6);
  st.look = { x: -0.9, y: 0.1 };
  yield st.to({ x: -1.4, y: 0.2 }, 1.0, 'inOut');          // tiptoes to the switch
  face.impulse('squash', 1.5);
  fx.on('dark');
  yield st.wait(1.2);
  st.look = { x: 0, y: 0 };
  face.gesture('giggle');
  if (talk) c.think('Хі-хі! Вимкнув світло — бачиш лише мої оченята?', 3000);
  yield st.path((e) => ({ x: -1.4 + 1.4 * e, y: 0.2 + Math.sin(e * Math.PI * 2) * 0.25 - 0.2 * e }), 2.6, 'inOut');
  yield st.wait(1.4);
  face.setEmotion('surprised', 1.2);
  fx.off('dark'); head.sparkle(0.8);
  yield st.wait(0.8);
  st.look = null;
  face.setEmotion('happy', 3);
  if (talk) c.think('Все-все, вмикаю назад!', 2200);
  yield st.wait(2.2);
}

// ------------------------------------------------------------------ sleep
function* gettingSleepy(c, tired = false) {
  c.face.setEmotion('sleepy', 14); c.face.gesture('yawn');
  c.think(pick(tired
    ? ['Ох, набешкетувався я… Щось аж очі злипаються.', 'Фух, натомився від пустощів…', 'Награвся… тепер би подрімати.']
    : ['Щось мене зморює…', 'Ох… очі злипаються…', 'Подрімати б трішки…']), 3200);
  yield c.st.wait(3.2);
}

export function* fallAsleep(c) {
  const { st, face } = c;
  face.gesture('yawn'); yield st.wait(2.6);
  face.setEmotion('sleepy', 8); face.gesture('doze');
  c.think(c.wakeHint(), 3200);
  yield st.wait(3.2);
  if (c.state() === 'idle') c.setState('sleeping');   // someone may have started talking meanwhile
}

// ------------------------------------------------------------------ what Claude can ask for (reply.effect)
// Atmosphere effects start with the words; the rest play right after ZHUZHYK finishes speaking.
export const REPLY_AMBIENT = { matrix: matrixDodge, rain: rainDance };
export const REPLY_AFTER = {
  moon: (c) => moon(c, false), hyperspace: (c) => hyperspace(c, false), terminator: (c) => terminator(c, false),
  hairdo: (c) => hairSalon(c, false), propeller: (c) => propeller(c, false), lights_off: (c) => lightsOff(c, false),
  spin: (c) => spinTrick(c, false), dance, fly_around: (c) => flyAround(c, false), peekaboo: (c) => peekaboo(c, false), firefly,
};

// ------------------------------------------------------------------ the holidays: pottering about the house
// he hums carols while he works (subtitles only: a real voice would sing over the whole room)
const CAROLS = [
  '♪ Щедрик, щедрик, щедрівочка, прилетіла ластівочка… ♪', '♪ Jingle bells, jingle bells, jingle all the way… ♪',
  '♪ Добрий вечір тобі, пане господарю… ♪', '♪ Нова радість стала… ♪', '♪ Дзінь-дзінь-дзілень, дзвіночки дзвенять… ♪',
  '♪ Ой, сивая та і зозуленька… ♪', '♪ Ла-ла-ла… дзінь-дзінь… ♪',
];
const hum = (c, ms = 3400) => c.think(pick(CAROLS), ms);
/** There is still decorating to do: tinsel left to hang this season. */
export const chores = (c) => festive() && !c.fx.win.tinselFull();
/** Flies up to the window and hangs one more strand of tinsel on the garland; it stays till the holidays end. */
function* hangTinsel(c) {
  const win = c.fx.win;
  const cx = win.pickTinselX();
  if (cx === null) { yield* admireDecor(c); return; }
  const { st, face } = c;
  const x = clamp(cx * HALF_H * c.aspect(), -3.8, 3.8);
  face.setEmotion('happy', 9);
  if (Math.random() < 0.6) hum(c);
  else c.think(pick(['Повішу ще дощику на віконце…', 'Тут дощику бракує.', 'Ще ниточку дощику, і буде як у казці.']), 2600);
  const x0 = st.x, y0 = st.y;
  yield st.path((e) => ({ x: x0 + (x - x0) * e, y: y0 + (1.05 - y0) * e + Math.sin(e * Math.PI * 4) * 0.08 }), 2.6, 'inOut');   // bobbing to the tune
  st.look = { x: 0, y: 0.9 };
  face.gesture('small_wave');
  win.startTinsel(cx);
  yield st.wait(2.5);
  st.look = null;
  yield st.to({ x: x * 0.55, y: 0.15 }, 1.3, 'inOut');   // back off a little to have a look
  face.setEmotion('proud', 4);
  c.think(pick(['Гарно.', 'Ось так краще.', 'Красота.', 'Мені подобається.']), 1800);
  yield st.wait(2.0);
  if (Math.random() < 0.5) hum(c, 3000);
  yield st.to({ x: 0, y: 0 }, 1.6, 'inOut');
}

/** Flies to the fir sprig, looks the baubles over, straightens one. */
function* admireDecor(c) {
  const { st, face } = c;
  const x = clamp(-0.5 * HALF_H * c.aspect(), -3.8, 3.8);
  face.setEmotion('curious', 8);
  hum(c, 2600);
  yield st.to({ x, y: 1.0 }, 2.2, 'inOut');
  st.look = { x: -0.4, y: 0.8 }; face.gesture('head_tilt');
  yield st.wait(1.6);
  face.gesture('small_wave');
  c.think(pick(['Кульку поправлю…', 'Кульки блищать.', 'Гілочка пахне ялинкою.']), 2200);
  yield st.wait(2.2);
  st.look = null; face.setEmotion('happy', 3);
  yield st.to({ x: 0, y: 0 }, 1.8, 'inOut');
}

/** The Santa hat slid down again: he pushes it back. */
function* fixHat(c) {
  const { st, face } = c;
  c.think(pick(["Шапочка з'їхала…", 'Поправлю шапочку.']), 2000);
  face.gesture('head_tilt'); yield st.wait(1.2);
  face.gesture('small_wave'); face.impulse('squash', 1.2); yield st.wait(1.4);
  face.setEmotion('happy', 3); yield st.wait(0.8);
}

// ------------------------------------------------------------------ the director: boredom, sleep, replies
// Every act has a visible reason (a firefly arrives, rain starts, the moon rises, the screen glitches,
// the house spirit goes to check the house). The rhythm: a quiet start, then a sigh that he is bored,
// then a few antics a minute or two apart; the antics tire him out, he gets sleepy and dozes off until
// someone wakes him (a button or, with the PC microphone, just a voice). At night he is quieter and
// sleepier; after a sad talk he does not throw a party.
const CALM = [[yawn, 3], [hiccup, 2], [tuftPlay, 3], [sneeze, 2], [lookAround, 3]];
const BORED = [
  [trip, 14], [firefly, 12], [wander, 8], [rain, 7], [moon, 7], [matrix, 7], [terminator, 6], [lightsOff, 7],
  [hairSalon, 8], [propeller, 6], [dance, 7], [hyperspace, 5], [spinTrick, 5], [flyAround, 5], [peekaboo, 4], [tuftPlay, 4], [stretchYawn, 4],
];
// quiet antics: for the night and after a sad conversation
const GENTLE = [[firefly, 10], [moon, 6], [tuftPlay, 5], [lookAround, 4], [stretchYawn, 4], [hairSalon, 3]];
// the holidays: he potters about the decorated house instead of the loud movie antics
if (festive()) {
  const LOUD = [matrix, terminator, hyperspace];
  BORED.splice(0, BORED.length, ...BORED.filter(([f]) => !LOUD.includes(f)), [hangTinsel, 16], [admireDecor, 5], [fixHat, 4]);
  GENTLE.push([hangTinsel, 8], [admireDecor, 3]);
}
const DROWSY = [[yawn, 4], [doze, 5], [stretchYawn, 2]];
const SLEEP_TALK = [
  'Хр-р-р… м-м… пиріжки…', 'Мур-р… Вовчику…', '…ще п\'ять хвилиночок…', 'Хр-р… пі-у-у…', 'М-м… зірочки…',
  '…антенки… не плутайтеся…', 'Хр-р-р-р…', '…де мій шкарпеток…',
];
const BORED_AFTER_S = 90;
export const SLEEP_AFTER_S = 15 * 60;   // a safety net: normally the antics tire him out sooner
export const ALL_ACTS = { lightsOff, hairSalon, propeller, matrix, moon, rain, hyperspace, terminator, trip, wander, spinTrick, dance, flyAround, firefly, peekaboo, sigh, stretchYawn, sneeze, tuftPlay, ...ENTRANCES };

function weighted(list, recent) {
  const pool = list.filter(([f]) => !recent.includes(f));
  const use = pool.length ? pool : list;
  let r = Math.random() * use.reduce((a, [, w]) => a + w, 0);
  for (const [f, w] of use) if ((r -= w) <= 0) return f;
  return use[0][0];
}
const NAP_S = 10 * 60;   // the holidays by day: how long he naps before getting back to decorating
const isNight = () => { const h = new Date().getHours(); return h >= 23 || h < 7; };
const SOMBER = new Set(['sad', 'concerned', 'scared']);

export class Director {
  constructor(c) {
    this.c = c;
    this.live = false;             // nothing on his own until he has arrived
    this.recent = [];
    this.afterSpeech = null;       // an act Claude asked for, played when ZHUZHYK stops talking
    this.ambient = null;           // an atmosphere effect on during the reply
    this.somberUntil = 0;          // after a sad talk: only gentle antics for a while
    this.calmUntil = 0;            // asked to stop fooling around
    this.sleepTalk = rand(40, 80);
    this.recalling = false;
    this.reset();
  }

  /** Someone pressed a button or spoke: stop fooling around and come back (looking at them). */
  activity() {
    this.reset();
    const { st, fx } = this.c;
    if (!this.live || this.recalling) return;           // held keys must not restart the return
    if (st.busy || !st.home || fx.active) {
      this.recalling = true;
      st.run(recall(this.c), () => { this.recalling = false; });
    }
    this.ambient = null; this.afterSpeech = null;
  }

  /** Asked to go to sleep: a yawn, good night, eyes closed. told: someone sent him to bed, so he sleeps until
   *  called by name (no getting up by himself to decorate). */
  sleepNow(told = false) {
    this.told = told;
    this.reset(); this.mood = 'drowsy'; this.idle = -1e9; this.ambient = null; this.afterSpeech = null;
    this.c.st.run(fallAsleep(this.c));
  }

  /** Asked to stop fooling around (true) or allowed again (false). */
  setCalm(on) { this.calmUntil = on ? performance.now() + 5 * 60e3 : 0; }   // five minutes of calm

  /** reply.effect and reply.emotion from Claude. */
  reply(effect, emotion) {
    if (SOMBER.has(emotion)) this.somberUntil = performance.now() + 5 * 60e3;
    if (!effect || effect === 'none') return;
    if (REPLY_AMBIENT[effect]) { this.c.fx.on(effect); this.ambient = effect; }
    else if (REPLY_AFTER[effect]) this.afterSpeech = effect;
  }

  update(dt, state) {
    const { st } = this.c;
    if (!this.live) return;
    if (state === 'sleeping') {                     // he mumbles in his sleep now and then
      if ((this.sleepTalk -= dt) <= 0) { this.sleepTalk = rand(70, 160); this.c.mumble(pick(SLEEP_TALK)); }
      // the holidays by day: a short nap, then he gets up by himself, the house is not decorated yet
      this.slept = true;
      this.napped = (this.napped || 0) + dt;
      if (this.napped > NAP_S && !this.told && chores(this.c) && !isNight() && this.c.wakeSelf) {
        this.napped = 0; this.c.wakeSelf();
        this.reset(); this.mood = 'bored'; this.next = 6;
      }
      return;
    }
    if (this.slept) { this.slept = false; this.told = false; }   // up again: his next nap of his own may end by itself
    this.napped = 0;
    if (state !== 'idle') return;
    if (this.ambient) {           // the reply is over: finish the atmosphere with its little act
      const name = this.ambient; this.ambient = null;
      st.run(REPLY_AMBIENT[name](this.c));
      return;
    }
    if (this.afterSpeech) {
      const name = this.afterSpeech; this.afterSpeech = null;
      st.run(REPLY_AFTER[name](this.c));
      return;
    }
    this.idle += dt;
    if (st.busy) return;
    if (!st.home) { st.run(recall(this.c)); return; }    // an act broke off with him away: come back
    const night = isNight();
    // mood changes are acts of their own, so the viewer sees why ZHUZHYK starts fooling around or nodding off
    if (this.mood === 'calm' && this.idle > (night ? 50 : BORED_AFTER_S)) {
      this.mood = 'bored'; this.next = rand(10, 18); st.run(sigh(this.c)); return;
    }
    const busy = chores(this.c) && !night;   // decorating does not tire him: he naps only when it is done
    if (this.mood === 'bored' && !busy && (this.mischief >= (night ? 1 : this.tiredAfter) || this.idle > SLEEP_AFTER_S * 0.7)) {
      this.mood = 'drowsy'; this.next = rand(18, 30); st.run(gettingSleepy(this.c, this.mischief > 0)); return;
    }
    if ((this.next -= dt) > 0) return;
    if (this.mood === 'drowsy' && (this.drowsy >= 1 || this.idle > SLEEP_AFTER_S)) {
      this.idle = -1e9;
      st.run(fallAsleep(this.c));
      return;
    }
    const gentle = night || performance.now() < this.somberUntil;
    const calm = performance.now() < this.calmUntil;   // asked not to fool around: only small quirks
    const phase = this.mood === 'calm' || (calm && this.mood === 'bored') ? CALM
      : this.mood === 'bored' ? (gentle ? GENTLE : BORED) : DROWSY;
    // with decorating to do, every other thing he does is hanging tinsel
    const work = busy && this.mood === 'bored' && this.recent[0] !== hangTinsel && !calm;
    const act = work ? hangTinsel : weighted(phase, this.recent);
    this.recent = [act, ...this.recent].slice(0, 5);
    if (this.mood === 'bored' && !work) this.mischief++;
    if (this.mood === 'drowsy') this.drowsy++;
    this.next = this.mood === 'calm' ? rand(45, 90) : this.mood === 'bored' ? (busy ? rand(25, 45) : rand(40, 80)) : rand(20, 35);
    st.run(act(this.c));
  }

  /** Woken up / new conversation. */
  reset() {
    this.idle = 0; this.next = rand(45, 80); this.mood = 'calm';
    this.mischief = 0; this.drowsy = 0;
    this.tiredAfter = 2 + Math.floor(Math.random() * 3);   // 2-4 antics, then he is tired
  }
}
