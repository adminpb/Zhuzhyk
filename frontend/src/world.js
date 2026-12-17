// Жужик's world outside the window: real time in the home's zone, the real home weather (pushed by the PC hourly),
// the season, the clock in the corner and the wall calendar behind him. The weather is felt, not reported:
// the scene shows it, and now and then he reacts to a real change (rain started, snow, a thunderclap) or,
// on waking up in the morning, gives one caring remark when today differs noticeably from yesterday.

import * as THREE from '../vendor/three.module.min.js';
import { kyiv, nowMs, syncServerTime, setTimeZone } from './time/kyiv.js';
import { setSunPlace } from './avatar/sky.js';
import { moonInfo, drawMoon } from './time/moon.js';
import { mountSkyWidget } from './ui/skywidget.js';
import { createWallCalendar } from './ui/wallcalendar.js';
import { createWallClock } from './ui/wallclock.js';
import { createAirSway } from './ui/airsway.js';

const WET = new Set(['drizzle', 'rain', 'sleet', 'storm']);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const rand = (a, b) => a + Math.random() * (b - a);
const MORNING_KEY = 'zhuzhyk.morning';
const NIGHT_KEY = 'zhuzhyk.nightNap';

// a thought bubble when the weather outside really changes (no voice: no cost, no interruption)
const CHANGE = {
  rain: { lines: ['Ой, за вікном дощик почався…', 'Чуєш? Дощ тарабанить по шибці.', 'Дивись, як краплі по склу біжать!'], emotion: 'curious', arms: 'shelter' },
  drizzle: { lines: ['Мрячить надворі…', 'Почалася мряка. Сиро там, мабуть.'], emotion: 'concerned', arms: 'hug' },
  snow: { lines: ['Ого, сніжок пішов!', 'Сніг! Справжній сніг за вікном!', 'Дивись, сніжинки падають! Ловлю!'], emotion: 'excited', arms: 'catch' },
  sleet: { lines: ['Мокрий сніг пішов… брр.', 'Ні сніг, ні дощ — каша якась.'], emotion: 'concerned', arms: 'hug' },
  storm: { lines: ['Ой-ой… гроза насувається.', 'Гримить… Я тут, поруч.'], emotion: 'scared', arms: 'shelter' },
  fog: { lines: ['Який туман за вікном… нічого не видно.', 'Туманом усе затягнуло.'], emotion: 'curious' },
  dry: { lines: ['Дощ ущух!', 'Здається, перестало капати.'], emotion: 'happy', arms: 'happy' },
  sunny: { lines: ['О, сонечко визирнуло!', 'Розвиднілося! Сонце вийшло — гріюся!'], emotion: 'happy', arms: 'sunbathe' },
};

export class World {
  /** env: { scene, effects, head, face, stage, think(text, ms), say(text, lang, emotion, gesture), canTalk(), sleepNow() } */
  constructor(env) {
    this.env = env;
    this.w = null;                 // the last weather snapshot from the PC
    this.sky = mountSkyWidget(document.getElementById('sky'));
    // a calendar hanging on a rope from a nail on the left mullion, a clock on the right one
    this.cal = createWallCalendar(THREE);
    const m = this.cal.mesh;
    m.position.set(-3.25, 0.82, -1.2);
    m.rotation.y = 0.16;
    m.scale.setScalar(0.9);
    env.scene.add(m);
    this.clock = createWallClock(THREE);
    this.clock.group.position.set(3.35, 0.45, -1.2);
    this.clock.group.rotation.y = -0.16;
    this.clock.group.scale.setScalar(0.92);
    env.scene.add(this.clock.group);
    this.clockSway = createAirSway({ hz: 1.7, zeta: 0.12, drag: 0.3, maxA: 0.09, sigma: 1.5, halfW: 0.85, halfH: 0.85, twist: 0 });
    this.lastSec = -1; this.lastMoonHour = -1;
    this.bee = { x: 0, y: 0, vx: 0, vy: 0, px: null, py: 0 };   // where he flies: the calendar feels his air
    this.morningPending = false;
    this.nextMood = rand(240, 480);   // seconds until he may next notice the weather on his own
    if (env.effects) env.effects.onThunder = () => this.thunder();
    this.tick(0);
  }

  /** A weather snapshot arrived (on connect and every hour). */
  onWeather(w) {
    if (!w || !w.current) return;
    syncServerTime(w.server_time);
    if (w.tz) setTimeZone(w.tz);                                   // the home's TIMEZONE (the PC's .env)
    if (w.place) setSunPlace(w.place.lat, w.place.lon);           // the sun before real sunrise data arrives
    const prev = this.w;
    this.w = w;
    this.sky.setWeather(w);
    const fx = this.env.effects;
    fx.setWeather?.(w);
    { const kk = kyiv(); fx.setSeason?.({ month: kk.mo, day: kk.d, snowDepth: w.current.snow_depth || 0 }); }
    this.lastSec = -1;            // re-apply the clock with the new sunrise / sunset now
    if (prev) this.noticeChange(prev.current, w.current);
    this.checkMorning();
  }

  /** Called every frame; the clock's hands move every frame, the rest once a second. */
  tick(dt = 1 / 30) {
    const ms = nowMs(), k = kyiv(ms);
    this.clock.update(ms, k, Math.min(dt, 0.05));
    // the calendar sways after him when he flies past (his velocity from the last frame, smoothed)
    const rp = this.env.head.root.position, b = this.bee;
    if (dt > 0) {
      if (b.px !== null && this.env.head.root.visible) {
        const k2 = Math.min(1, dt * 12);
        const cl = (v) => Math.max(-12, Math.min(12, v));       // a jump to a new place is not a gust
        b.vx += (cl((rp.x - b.px) / dt) - b.vx) * k2; b.vy += (cl((rp.y - b.py) / dt) - b.vy) * k2;
      }
      b.px = rp.x; b.py = rp.y; b.x = rp.x; b.y = rp.y;
      const bee = this.env.head.root.visible ? b : null;
      this.cal.step(dt, bee);
      // the clock hangs on its hook too: heavier and stiffer, it only rocks a little when he whooshes by
      const cg = this.clock.group;
      this.clockSway.step(dt, bee, cg.position.x, cg.position.y);
      cg.rotation.z = this.clockSway.a;
    }
    if (k.s === this.lastSec) return;
    this.lastSec = k.s;
    this.sky.tick();
    this.cal.update(k);
    const fx = this.env.effects;
    const sun = this.w && this.w.sun;
    fx.setClock?.({ hour: k.hourFloat, sunrise: sun ? kyiv(sun.rise).hourFloat : undefined, sunset: sun ? kyiv(sun.set).hourFloat : undefined });
    if (k.h !== this.lastMoonHour && fx.setMoonPainter) {      // the real moon phase in the night sky, hourly
      this.lastMoonHour = k.h;
      const info = moonInfo(nowMs());
      fx.setMoonPainter((ctx, x, y, r) => drawMoon(ctx, x, y, r, info, { glow: 1.6 }));
    }
    if (fx.night !== undefined) { this.cal.setDim(fx.night); this.clock.setDim(fx.night); }
    if (fx.wind) this.env.head.setWeatherWind(fx.wind.x, fx.wind.s);
    this.mood(1);
    if (k.s === 0) this.nightNap(k);
  }

  /** Morning: one caring remark per day, only when today is notable (the PC decides), after he wakes up. */
  checkMorning() {
    const w = this.w, k = kyiv();
    if (!w || !w.morning || w.morning.date !== k.dateKey || k.h < 5 || k.h >= 13) return false;
    if (localStorage.getItem(MORNING_KEY) === k.dateKey) return false;
    this.morningPending = true;
    return true;
  }

  /** He just woke up or finished saying something: the morning remark, if one is waiting. */
  offerMorning() {
    if (!this.morningPending || !this.env.canTalk()) return false;
    const w = this.w, k = kyiv();
    if (!w || !w.morning || w.morning.date !== k.dateKey) { this.morningPending = false; return false; }
    this.morningPending = false;
    localStorage.setItem(MORNING_KEY, k.dateKey);
    const kind = w.today ? w.today.kind : '';
    const emotion = kind === 'snow' ? 'excited' : WET.has(kind) || w.today.min <= -3 ? 'concerned' : 'curious';
    this.env.say(w.morning.text, 'uk', emotion, 'head_tilt');
    return true;
  }

  noticeChange(a, b) {
    if (!a || !b || a.kind === b.kind) {
      // crossing zero downward is worth a word too
      if (a && b && a.temp > 0.5 && b.temp <= -0.5) this.react({ lines: ['Брр, надворі вже мінус…', 'Підморожує… Ти там тепло вдягайся.'], emotion: 'concerned', gesture: 'shiver', arms: 'hug' });
      return;
    }
    let r = CHANGE[b.kind];
    if (!r && WET.has(a.kind) && !WET.has(b.kind)) r = b.is_day && (b.kind === 'clear' || b.kind === 'partly') ? CHANGE.sunny : CHANGE.dry;
    if (!r && b.is_day && b.kind === 'clear' && (a.kind === 'cloudy' || a.kind === 'fog')) r = CHANGE.sunny;
    if (r) this.react({ ...r, gesture: b.kind === 'storm' ? 'shiver' : r.arms === 'shelter' || r.arms === 'hug' ? null : 'look_up' });
  }

  react({ lines, emotion, gesture, arms }) {
    const { face, stage, think, canTalk, head } = this.env;
    if (!canTalk() || stage.busy) return false;
    face.setEmotion(emotion, 3.5);
    if (gesture) face.gesture(gesture);
    if (arms) head.armPose?.(arms, 3.6);      // catches snowflakes, covers his head from the rain, basks in the sun
    if (emotion === 'excited' || emotion === 'happy') head.sparkle(0.6);
    think(pick(lines), 3200);
    return true;
  }

  /** A thunderclap (the scene flashed lightning a moment ago): he flinches, blinks and tucks his antennae back. */
  thunder() {
    const { face, head, canTalk } = this.env;
    face.impulse('squash', -1.8);
    if (!canTalk()) return;
    face.setEmotion('surprised', 1.8);
    face.triggerBlink?.(true);
    head.styleTuft?.(1);
    head.armPose?.('shelter', 1.6);
    clearTimeout(this.tuckT);
    this.tuckT = setTimeout(() => head.styleTuft?.(0), 2200);
  }

  /** Late at night, once: a yawn at the stars, and off to sleep (unless someone is talking to him). */
  nightNap(k) {
    if (!(k.h >= 23 || k.h < 5) || !this.env.sleepNow) return;
    const night = k.h < 5 ? `${k.dateKey}-early` : k.dateKey;
    if (localStorage.getItem(NIGHT_KEY) === night) return;
    const said = this.react({ lines: ['Ох… вже зовсім ніч. Дивись, які зорі…', 'Зірки світять… Пора й мені спатки.'], emotion: 'sleepy', gesture: 'yawn', arms: 'stretch' });
    if (!said) return;
    localStorage.setItem(NIGHT_KEY, night);
    setTimeout(() => { if (this.env.canTalk()) this.env.sleepNow(); }, 4200);
  }

  /** Rarely, while idle, the weather outside gets a little reaction of its own (always for a reason). */
  mood(dt) {
    if ((this.nextMood -= dt) > 0 || !this.w) return;
    this.nextMood = rand(360, 720);
    const c = this.w.current;
    if (c.temp <= -5) this.react({ lines: ['Брр, ну й морозяка надворі…', 'Мороз за вікном — аж антенки мерзнуть.', 'Дивись, яким інеєм шибку розмалювало!'], emotion: 'concerned', gesture: 'shiver', arms: 'hug' });
    else if (c.temp >= 29) this.react({ lines: ['Ух, спекотно сьогодні…', 'Така спека… Попий водички.'], emotion: 'concerned', gesture: 'sigh' });
    else if (WET.has(c.kind)) this.react(Math.random() < 0.5
      ? { lines: ['Дощик усе не вщухає…', 'Слухаю, як дощ по шибці стукає.'], emotion: 'curious', gesture: 'look_up' }
      : { lines: ['Дивлюся, як краплі по склу наввипередки біжать…', 'Он та крапля перша добіжить! Ні, оця!'], emotion: 'playful', gesture: 'look_around' });
    else if (c.kind === 'snow') this.react({ lines: ['Сніжок усе падає… гарно.', 'Ловлю сніжинку! Ой, розтанула…', 'Зліпив би сніговика — ручки вже є!'], emotion: 'playful', arms: 'catch' });
    else if (c.wind >= 10) this.react({ lines: ['Ого, вітрюган надворі! Аж мене зносить!', 'Вітер так і свище… тримаюсь!'], emotion: 'surprised', gesture: 'look_around', arms: 'flail' });
    else if (c.is_day && c.kind === 'clear') this.react({ lines: ['Яке сонечко! Підставлю йому личко…', 'Сонце світить — гріюся!'], emotion: 'happy', gesture: 'look_up', arms: 'sunbathe' });
  }
}
