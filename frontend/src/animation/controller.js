import { PARAMS, SPRINGS, EMOTIONS, STATES } from '../expressions/presets.js';

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const ease = (t) => t * t * (3 - 2 * t);

// Gesture curves: functions of normalised time t (0..1) returning additive offsets.
const GESTURES = {
  nod: { dur: 0.9, fn: (t) => ({ headPitch: Math.sin(t * Math.PI * 2) * 0.16 * (1 - t), browL: 0.15 * Math.sin(t * Math.PI), browR: 0.15 * Math.sin(t * Math.PI) }) },
  head_shake: { dur: 1.1, fn: (t) => ({ headYaw: Math.sin(t * Math.PI * 4) * 0.2 * (1 - t), browInner: 0.3 * Math.sin(t * Math.PI) }) },
  head_tilt: { dur: 1.6, fn: (t) => ({ headRoll: 0.2 * Math.sin(Math.min(1, t * 1.6) * Math.PI / 2) * (t > 0.75 ? (1 - t) / 0.25 : 1), browL: 0.3 * Math.sin(t * Math.PI) }) },
  // no hands yet: a greeting is a bob + wink + raised brows
  small_wave: { dur: 1.2, fn: (t) => ({ headRoll: Math.sin(t * Math.PI * 2) * 0.12 * (1 - t), headPitch: -0.06 * Math.sin(t * Math.PI), browL: 0.5 * Math.sin(t * Math.PI), browR: 0.5 * Math.sin(t * Math.PI), mouthSmile: 0.3 * Math.sin(t * Math.PI), hover: 0.18 * Math.sin(t * Math.PI), wink: t > 0.25 && t < 0.6 ? Math.sin((t - 0.25) / 0.35 * Math.PI) : 0 }) },
  // jump for joy: crouch, stretch up into the air, land with a squash
  hop: { dur: 0.95, fn: (t) => ({ hover: 0.45 * Math.max(0, Math.sin((t - 0.12) / 0.7 * Math.PI)) * (t > 0.12 && t < 0.82 ? 1 : 0), squash: t < 0.12 ? -0.25 * Math.sin(t / 0.12 * Math.PI) : t < 0.5 ? 0.18 * Math.sin((t - 0.12) / 0.38 * Math.PI) : 0 }) },
  // clumsy idle quirks
  yawn: { dur: 2.6, fn: (t) => { const k = Math.sin(Math.min(1, t * 1.25) * Math.PI); return { mouthOpen: 0.85 * k, mouthRound: 0.55 * k, mouthWide: -0.2 * k, eyeOpenL: -0.75 * k, eyeOpenR: -0.75 * k, browL: 0.4 * k, browR: 0.4 * k, browInner: 0.4 * k, headPitch: -0.16 * k, squash: 0.12 * k }; } },
  hiccup: { dur: 0.7, fn: (t) => { const k = t < 0.2 ? Math.sin(t / 0.2 * Math.PI) : 0; return { hover: 0.22 * k, squash: 0.25 * k, eyeOpenL: 0.35 * k, eyeOpenR: 0.35 * k, mouthRound: 0.6 * k, mouthOpen: 0.15 * k, browL: 0.6 * k, browR: 0.6 * k }; } },
  doze: { dur: 3.2, fn: (t) => { const k = t < 0.75 ? Math.sin(t / 0.75 * Math.PI / 2) : 0; const snap = t >= 0.75 ? Math.sin((t - 0.75) / 0.25 * Math.PI) : 0; return { eyeOpenL: -0.85 * k + 0.35 * snap, eyeOpenR: -0.85 * k + 0.35 * snap, headPitch: 0.25 * k - 0.1 * snap, hover: -0.25 * k + 0.15 * snap, browL: 0.7 * snap, browR: 0.7 * snap, mouthSmile: -0.1 * k }; } },
  look_tuft: { dur: 1.5, fn: (t) => { const k = Math.sin(t * Math.PI); return { pupilY: 0.9 * k, pupilX: 0.0, eyeCross: k, headPitch: -0.08 * k, browL: 0.6 * k, browR: 0.6 * k, browInner: 0.4 * k, mouthAsym: 0.35 * k, mouthSmile: -0.15 * k }; } },
  // puff of air to blow a drooping antenna back up
  blow: { dur: 0.6, fn: (t) => { const k = Math.sin(t * Math.PI); return { mouthRound: 1.0 * k, mouthOpen: 0.12 * k, mouthWide: -0.6 * k, cheek: 0.5 * k, headPitch: -0.12 * k, pupilY: 0.6 * k }; } },
  look_up: { dur: 1.4, fn: (t) => { const k = Math.sin(t * Math.PI); return { headPitch: -0.22 * k, pupilY: 0.9 * k, pupilX: 0.3 * k, browL: 0.4 * k, browR: 0.25 * k }; } },
  shrug: { dur: 1.3, fn: (t) => { const k = Math.sin(t * Math.PI); return { squash: -0.14 * k, hover: 0.06 * k, headRoll: -0.1 * k, browL: 0.6 * k, browR: 0.6 * k, browInner: 0.4 * k, mouthSmile: -0.25 * k, mouthAsym: 0.5 * k }; } },
  // a little dance: sway, bob on the beat
  wiggle: { dur: 1.6, fn: (t) => { const e = Math.sin(t * Math.PI); return { headRoll: Math.sin(t * Math.PI * 4) * 0.2 * e, headYaw: Math.sin(t * Math.PI * 2) * 0.12 * e, hover: Math.abs(Math.sin(t * Math.PI * 4)) * 0.14 * e, squash: Math.sin(t * Math.PI * 8) * 0.06 * e, mouthSmile: 0.3 * e, lidLower: 0.3 * e }; } },
  // trembling (scared, cold)
  shiver: { dur: 1.1, fn: (t) => { const e = 1 - t; return { headYaw: Math.sin(t * Math.PI * 26) * 0.05 * e, headRoll: Math.sin(t * Math.PI * 22) * 0.03 * e, squash: Math.sin(t * Math.PI * 18) * 0.04 * e, browInner: 0.4 * e }; } },
  // a-a-a... CHOO!
  sneeze: { dur: 1.7, fn: (t) => {
    const build = t < 0.55 ? Math.sin(t / 0.55 * Math.PI / 2) : 0;
    const snap = t >= 0.55 && t < 0.8 ? Math.sin((t - 0.55) / 0.25 * Math.PI) : 0;
    const after = t >= 0.8 ? Math.sin((t - 0.8) / 0.2 * Math.PI) : 0;
    return { headPitch: -0.28 * build + 0.32 * snap, eyeOpenL: -0.55 * build - 1 * snap, eyeOpenR: -0.55 * build - 1 * snap, mouthOpen: 0.45 * build + 0.2 * snap, mouthRound: 0.4 * build, browInner: 0.6 * build, browL: 0.4 * build, browR: 0.4 * build, squash: 0.12 * build - 0.4 * snap, hover: -0.1 * snap, mouthSmile: 0.3 * after };
  } },
  sigh: { dur: 2.3, fn: (t) => { const k = Math.sin(t * Math.PI); const out = t > 0.35 ? Math.sin((t - 0.35) / 0.65 * Math.PI) : 0; return { squash: -0.16 * k, hover: -0.16 * k, eyeOpenL: -0.4 * k, eyeOpenR: -0.4 * k, mouthRound: 0.5 * out, mouthOpen: 0.12 * out, browInner: 0.35 * k, headPitch: 0.08 * k }; } },
  giggle: { dur: 1.3, fn: (t) => { const e = Math.sin(t * Math.PI); return { hover: Math.abs(Math.sin(t * Math.PI * 6)) * 0.07 * e, squash: Math.sin(t * Math.PI * 12) * 0.05 * e, lidLower: 0.55 * e, eyeOpenL: -0.3 * e, eyeOpenR: -0.3 * e, mouthSmile: 0.45 * e, mouthOpen: 0.22 * e, cheek: 0.5 * e, headRoll: 0.08 * e }; } },
  // big morning stretch: tall, eyes squeezed, mouth open
  stretch: { dur: 2.4, fn: (t) => { const k = Math.sin(Math.min(1, t * 1.3) * Math.PI); return { squash: 0.36 * k, hover: 0.2 * k, eyeOpenL: -0.9 * k, eyeOpenR: -0.9 * k, mouthOpen: 0.45 * k, mouthRound: 0.3 * k, browL: 0.5 * k, browR: 0.5 * k, headPitch: -0.12 * k }; } },
  look_around: { dur: 2.6, fn: (t) => { const k = Math.sin(t * Math.PI); const s = t < 0.45 ? -1 : 1; const x = s * Math.sin(Math.min(1, (t < 0.45 ? t / 0.45 : (t - 0.45) / 0.55)) * Math.PI); return { pupilX: 0.9 * x, headYaw: 0.28 * x, browL: 0.3 * k, browR: 0.3 * k, browInner: 0.15 * k }; } },
  bow: { dur: 1.5, fn: (t) => { const k = Math.sin(t * Math.PI); return { headPitch: 0.42 * k, hover: -0.12 * k, lidLower: 0.4 * k, mouthSmile: 0.3 * k }; } },
  // cross-eyed look at something on the nose
  nose_look: { dur: 1.8, fn: (t) => { const k = Math.sin(t * Math.PI); return { eyeCross: k, pupilY: -0.75 * k, browInner: 0.45 * k, browL: 0.3 * k, browR: 0.3 * k, mouthRound: 0.35 * k, headPitch: 0.06 * k }; } },
  // bullet time: bend far back, mouth an "O"
  matrix_dodge: { dur: 2.6, fn: (t) => { const k = Math.sin(Math.min(1, t * 1.6) * Math.PI / 2) * (t > 0.75 ? (1 - t) / 0.25 : 1); return { headPitch: -0.6 * k, lean: -0.9 * k, hover: -0.35 * k, headRoll: 0.25 * k, eyeOpenL: 0.3 * k, eyeOpenR: 0.3 * k, browL: 0.6 * k, browR: 0.6 * k, mouthRound: 0.6 * k, mouthOpen: 0.3 * k }; } },
};

// Precomputed once: the frame loop walks this array instead of allocating Object.entries() every frame.
const PARAM_LIST = Object.keys(PARAMS).map((k) => {
  const sp = SPRINGS[PARAMS[k].spring];
  return { k, rest: PARAMS[k].rest, sk: sp.k, damp: 2 * sp.z * Math.sqrt(sp.k) };
});

export class FaceController {
  constructor() {
    this.value = {};
    this.vel = {};
    this.target = {};
    for (const [k, p] of Object.entries(PARAMS)) { this.value[k] = p.rest; this.vel[k] = 0; this.target[k] = p.rest; }
    this.emotion = 'neutral';
    this.emotionWeight = 0;      // fades back to neutral after the emotional moment
    this.emotionHold = 0;
    this.state = 'idle';
    this.time = 0;
    this.gestures = [];
    this.mouth = null;           // { open, wide, round } from lip-sync while speaking
    this.voice = 0;              // 0..1 audio level (mic while listening, speech while speaking)
    this.ear = 0;                // the mic is open: 0.4 waiting for his name, 1 any phrase is for him (rings in the aura)
    this.hearing = false;        // speech is coming in right now (also while he only waits for his name)
    this.forehead = 0;
    // blink
    this.blink = 1; this.nextBlink = rand(1.5, 4); this.blinkT = -1; this.doubleBlink = false;
    // gaze
    this.gaze = { x: 0, y: 0 }; this.nextSaccade = rand(0.5, 2);
    // speaking accents
    this.accent = 0;
    this.fx = { blink: 1, winkR: 1, breath: 0, voice: 0, thinking: 0, forehead: 0, squashVel: 0,
      perk: 0, energy: 1, asym: 0, sleep: 0, listen: 0, ear: 0, mic: 0, emotion: 'neutral', gesture: null, gestureT: 0 };
    this.gazeOverride = null;   // {x, y} from the stage: look where SHUSHYK is flying, or at a firefly
  }

  setState(state) {
    if (!STATES[state] || state === this.state) return;
    this.state = state;
    if (state !== 'sleeping') this.triggerBlink();   // a blink sells every change of mind
    if (state === 'listening') this.impulse('squash', 1.2);
    if (state === 'thinking') this.impulse('squash', -0.8);
    this.nextSaccade = 0;
  }

  setEmotion(emotion, holdSeconds = 6) {
    if (!EMOTIONS[emotion]) emotion = 'neutral';
    if (emotion !== this.emotion) {
      this.triggerBlink();
      // every change of feeling lands with a jelly "pop"
      const pop = { surprised: 2.6, happy: 1.8, playful: 2.0, curious: 1.2, concerned: -1.0, confused: -1.2,
        excited: 3.0, love: 1.4, proud: 1.2, sad: -1.4, grumpy: -1.6, scared: -2.0, shy: -0.8, bored: -0.6, sleepy: -0.4, dizzy: 1.0 }[emotion] ?? 0.8;
      this.impulse('squash', pop);
      if (emotion === 'happy' || emotion === 'playful' || emotion === 'excited') this.gesture('hop');
      if (emotion === 'playful') this.gesture('small_wave');
      if (emotion === 'excited') setTimeout(() => this.gesture('hop'), 600);
      if (emotion === 'scared') this.gesture('shiver');
      if (emotion === 'sad' || emotion === 'bored') this.gesture('sigh');
      if (emotion === 'shy') this.gesture('giggle');
      if (this.onEmotionPop) this.onEmotionPop(emotion);
    }
    this.emotion = emotion;
    this.emotionWeight = 1;
    this.emotionHold = holdSeconds;
  }

  /** Kick a parameter's velocity: the jelly spring turns it into a wobble. */
  impulse(param, v) {
    if (param in this.vel) this.vel[param] += v;
  }

  gesture(name) {
    if (GESTURES[name]) this.gestures.push({ name, t: 0 });
  }

  /** Called by lip-sync at each word start while speaking: small brow/head accent. */
  wordAccent(strength = 1) {
    if (Math.random() < 0.45) this.accent = Math.max(this.accent, 0.6 * strength);
    this.impulse('squash', 0.35 * strength);   // a little bounce on stressed words
  }

  triggerBlink(double = false) {
    if (this.blinkT < 0) { this.blinkT = 0; this.doubleBlink = double; }
  }

  update(dt) {
    this.time += dt;
    const t = this.time;

    // 1) emotion lifetime: hold, then relax toward neutral
    if (this.emotionHold > 0) this.emotionHold -= dt;
    else this.emotionWeight = Math.max(0, this.emotionWeight - dt * 0.25);

    // 2) build target: rest -> emotion (weighted) -> state overrides
    const emo = EMOTIONS[this.emotion] || {};
    const st = STATES[this.state] || {};
    const attentive = this.state === 'listening' || this.state === 'thinking';
    for (let i = 0; i < PARAM_LIST.length; i++) {
      const k = PARAM_LIST[i].k;
      let v = PARAM_LIST[i].rest;
      if (k in emo) v = v + (emo[k] - v) * this.emotionWeight;
      if (k in st) v = attentive ? v * 0.35 + st[k] * 0.65 : st[k];
      this.target[k] = v;
    }

    // 3) procedural life
    const breath = Math.sin(t * 1.25) * (this.state === 'sleeping' ? 1.6 : 1);
    // floating: slow hover bob with a breathing squash
    this.target.hover += Math.sin(t * 1.1) * 0.07 + Math.sin(t * 0.43) * 0.04;
    this.target.squash += breath * 0.015;
    this.target.headPitch += Math.sin(t * 0.53) * 0.018 + Math.sin(t * 1.7) * 0.006;
    this.target.headYaw += Math.sin(t * 0.37 + 1.3) * 0.03;
    this.target.headRoll += Math.sin(t * 0.29 + 0.4) * 0.015;
    this.target.glow += Math.sin(t * 0.8) * 0.04;

    this.updateGaze(dt);
    this.target.pupilX += this.gaze.x;
    this.target.pupilY += this.gaze.y;
    // head follows the eyes a little
    this.target.headYaw += this.gaze.x * 0.06;
    this.target.headPitch -= this.gaze.y * 0.04;

    // speaking: lip-sync shapes the mouth, accents animate brows and head
    if (this.state === 'speaking' && this.mouth) {
      const m = this.mouth;
      this.target.mouthOpen = Math.max(this.target.mouthOpen * 0.3, m.open);
      this.target.mouthWide += m.wide * 0.7;
      this.target.mouthRound = Math.max(this.target.mouthRound * 0.3, m.round);
      this.target.headPitch -= m.open * 0.03;
    }
    if (this.accent > 0) {
      this.target.browL += this.accent * 0.35; this.target.browR += this.accent * 0.35;
      this.target.headPitch += this.accent * 0.04;
      this.accent = Math.max(0, this.accent - dt * 2.2);
    }

    // gestures (additive)
    let wink = 0;
    // the newest gesture also drives his arms (head.js): name + progress 0..1
    const lastG = this.gestures[this.gestures.length - 1];
    this.fx.gesture = lastG ? lastG.name : null;
    this.fx.gestureT = lastG ? lastG.t : 0;
    this.gestures = this.gestures.filter((g) => {
      const def = GESTURES[g.name];
      g.t += dt / def.dur;
      if (g.t >= 1) return false;
      const off = def.fn(g.t);
      for (const k in off) {
        if (k === 'wink') wink = Math.max(wink, off[k]); else this.target[k] += off[k];
      }
      return true;
    });

    // 4) springs
    const steps = dt > 1 / 45 ? 2 : 1;
    const h = dt / steps;
    for (let s = 0; s < steps; s++) {
      for (let i = 0; i < PARAM_LIST.length; i++) {
        const P = PARAM_LIST[i], k = P.k;
        const a = P.sk * (this.target[k] - this.value[k]) - P.damp * this.vel[k];
        this.vel[k] += a * h;
        this.value[k] += this.vel[k] * h;
      }
    }

    // 5) blink envelope (fast close, slower open), not a spring
    this.updateBlink(dt);

    // 6) effects
    const thinking = this.state === 'thinking' ? 1 : 0;
    const targetVoice = this.state === 'speaking' && this.mouth ? this.mouth.open : this.voice;
    this.fx.voice += (targetVoice - this.fx.voice) * Math.min(1, dt * 12);
    this.fx.thinking += (thinking - this.fx.thinking) * Math.min(1, dt * 3);
    const foreheadTarget = thinking ? 0.6 + 0.4 * Math.sin(t * 5) : this.state === 'listening' ? 0.3 + this.fx.voice : 0;
    this.fx.forehead += (foreheadTarget - this.fx.forehead) * Math.min(1, dt * 8);
    this.fx.blink = this.blink;
    this.fx.winkR = 1 - wink;
    this.fx.breath = breath;
    this.fx.squashVel = this.vel.squash;
    // bumblebee body language: antennae perk up or droop, wings buzz harder, legs kick or tuck
    const b = BODY[this.emotion] || BODY.neutral, w = this.emotionWeight;
    const sleeping = this.state === 'sleeping' ? 1 : 0, listening = this.state === 'listening' || (this.hearing && !sleeping) ? 1 : 0;
    const perk = b.perk * w + listening * 0.45 + this.fx.ear * 0.3 + thinking * 0.15 - sleeping * 0.9;
    const energy = 1 + (b.energy - 1) * w - sleeping * 0.85 + this.fx.voice * 0.25;
    const k = Math.min(1, dt * 4);
    this.fx.perk += (perk - this.fx.perk) * k;
    this.fx.energy += (energy - this.fx.energy) * k;
    this.fx.asym += (b.asym * w + thinking * 0.35 - this.fx.asym) * k;
    this.fx.sleep += (sleeping - this.fx.sleep) * Math.min(1, dt * 1.5);
    this.fx.listen += (listening - this.fx.listen) * k;
    this.fx.ear += (this.ear - this.fx.ear) * Math.min(1, dt * 3);
    this.fx.mic += ((this.state === 'speaking' ? 0 : this.voice) - this.fx.mic) * Math.min(1, dt * 12);   // what the mic hears
    this.fx.emotion = w > 0.3 ? this.emotion : 'neutral';
    return this.value;
  }

  updateGaze(dt) {
    if (this.gazeOverride) { this.gaze = this.gazeOverride; this.nextSaccade = 0.3; return; }
    this.nextSaccade -= dt;
    if (this.nextSaccade > 0) return;
    switch (this.state) {
      case 'listening':   // attentive: at the viewer with tiny corrections
        this.gaze = { x: rand(-0.12, 0.12), y: rand(-0.05, 0.1) };
        this.nextSaccade = rand(0.4, 1.2);
        break;
      case 'thinking': {  // looks up and aside, holds, switches sides now and then
        const side = Math.random() < 0.5 ? -1 : 1;
        this.gaze = { x: side * rand(0.5, 0.85), y: rand(0.45, 0.85) };
        this.nextSaccade = rand(0.9, 1.8);
        break;
      }
      case 'speaking':    // mostly at the viewer, short glances away
        this.gaze = Math.random() < 0.7 ? { x: rand(-0.15, 0.15), y: rand(-0.08, 0.1) } : { x: rand(-0.6, 0.6), y: rand(-0.3, 0.3) };
        this.nextSaccade = rand(0.5, 1.6);
        break;
      case 'sleeping':
        this.gaze = { x: 0, y: -0.4 };
        this.nextSaccade = 3;
        break;
      default:            // idle: wanders around the room, returns to the viewer
        this.gaze = Math.random() < 0.45 ? { x: rand(-0.12, 0.12), y: rand(-0.08, 0.08) } : { x: rand(-0.85, 0.85), y: rand(-0.45, 0.4) };
        this.nextSaccade = rand(0.8, 3.2);
        if (Math.random() < 0.15) this.triggerBlink();
    }
  }

  updateBlink(dt) {
    if (this.state === 'sleeping') { this.blink = 1; return; }
    this.nextBlink -= dt;
    if (this.nextBlink <= 0 && this.blinkT < 0) {
      this.triggerBlink(Math.random() < 0.18);
      this.nextBlink = this.state === 'listening' ? rand(3, 6.5) : rand(2.2, 5.5);
    }
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const close = 0.07, hold = 0.03, open = 0.11;
      const b = this.blinkT;
      if (b < close) this.blink = 1 - ease(b / close);
      else if (b < close + hold) this.blink = 0;
      else if (b < close + hold + open) this.blink = ease((b - close - hold) / open);
      else {
        this.blink = 1;
        this.blinkT = -1;
        if (this.doubleBlink) { this.doubleBlink = false; this.blinkT = -1; setTimeout(() => this.triggerBlink(false), 90); }
      }
    }
    this.blink = clamp(this.blink, 0, 1);
  }
}

// per emotion: antennae up (+) or down (-), how hard the wings buzz and the legs kick, antennae out of step
const BODY = {
  neutral: { perk: 0, energy: 1, asym: 0 },
  happy: { perk: 0.6, energy: 1.35, asym: 0 }, playful: { perk: 0.5, energy: 1.45, asym: 0.4 },
  excited: { perk: 1, energy: 1.8, asym: 0 }, surprised: { perk: 1, energy: 1.5, asym: 0 },
  curious: { perk: 0.7, energy: 1.1, asym: 0.6 }, confused: { perk: 0.1, energy: 0.9, asym: 1 },
  love: { perk: 0.4, energy: 1.2, asym: 0 }, proud: { perk: 0.8, energy: 1.2, asym: 0 },
  concerned: { perk: -0.3, energy: 0.8, asym: 0.3 }, sad: { perk: -0.9, energy: 0.55, asym: 0 },
  grumpy: { perk: -0.4, energy: 0.9, asym: 0.5 }, scared: { perk: -0.7, energy: 1.6, asym: 0 },
  shy: { perk: -0.4, energy: 0.8, asym: 0.3 }, bored: { perk: -0.6, energy: 0.6, asym: 0.2 },
  sleepy: { perk: -0.8, energy: 0.45, asym: 0.2 }, dizzy: { perk: -0.2, energy: 0.9, asym: 1 },
};

export const GESTURE_NAMES = Object.keys(GESTURES);
