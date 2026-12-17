// SHUSHYK face rig: every controllable parameter of the face, with its rest value and
// how fast/bouncy it moves. Emotions and states are partial overrides of these values.

export const PARAMS = {
  // Eyes
  eyeOpenL:   { rest: 1.0,  spring: 'eye' },   // 0 closed .. 1 normal .. 1.35 wide
  eyeOpenR:   { rest: 1.0,  spring: 'eye' },
  lidTilt:    { rest: 0.0,  spring: 'eye' },   // + angry/focused (inner corner down), - sad (inner up)
  lidLower:   { rest: 0.12, spring: 'eye' },   // lower lid raise: 0 .. 1 (happy crescent ^ ^)
  pupilX:     { rest: 0.0,  spring: 'gaze' },  // -1 .. 1 (viewer's left .. right)
  pupilY:     { rest: 0.0,  spring: 'gaze' },  // -1 .. 1 (down .. up)
  eyeCross:   { rest: 0.0,  spring: 'gaze' },  // 0 .. 1 cross-eyed (looking at own tuft)
  pupilSize:  { rest: 1.0,  spring: 'soft' },  // 0.6 .. 1.4
  sparkle:    { rest: 0.6,  spring: 'soft' },  // highlight brightness
  // Brows
  browL:      { rest: 0.0,  spring: 'brow' },  // height -1 .. 1
  browR:      { rest: 0.0,  spring: 'brow' },
  browInner:  { rest: 0.0,  spring: 'brow' },  // + inner ends up (worry, surprise), - inner down (anger, focus)
  browArch:   { rest: 0.45, spring: 'brow' },  // 0 flat .. 1 arched
  // Mouth
  mouthOpen:  { rest: 0.0,  spring: 'mouth' }, // 0 .. 1
  mouthWide:  { rest: 0.0,  spring: 'mouth' }, // -1 narrow .. 1 wide
  mouthSmile: { rest: 0.3,  spring: 'mouth' }, // -1 frown .. 1 big smile
  mouthRound: { rest: 0.0,  spring: 'mouth' }, // 0 .. 1 (O / U)
  mouthAsym:  { rest: 0.0,  spring: 'mouth' }, // -1 .. 1 smirk to one side
  // Glow and colour
  cheek:      { rest: 0.0,  spring: 'soft' },  // blush
  glow:       { rest: 1.0,  spring: 'soft' },  // overall energy 0.2 .. 1.5
  tintViolet: { rest: 0.0,  spring: 'soft' },
  tintRed:    { rest: 0.0,  spring: 'soft' },
  // Head and body (radians / units)
  headPitch:  { rest: 0.0,  spring: 'head' },  // + looks down
  headYaw:    { rest: 0.0,  spring: 'head' },
  headRoll:   { rest: 0.0,  spring: 'head' },  // + tilts to viewer's left
  lean:       { rest: 0.0,  spring: 'head' },  // + leans toward the viewer
  squash:     { rest: 0.0,  spring: 'jelly' }, // + stretched tall, - squashed flat (volume kept)
  hover:      { rest: 0.0,  spring: 'head' },  // float height offset
  // Face effects drawn by the face shader (0 = off)
  hearts:     { rest: 0.0,  spring: 'soft' },  // heart-shaped pupils (in love)
  tears:      { rest: 0.0,  spring: 'soft' },  // tears rolling down (sad)
  dizzy:      { rest: 0.0,  spring: 'soft' },  // spiral eyes (after a spin)
  sweat:      { rest: 0.0,  spring: 'soft' },  // a sweat drop on the temple (shy, scared)
};

// stiffness k and damping ratio z: brows under-damped so they "pop", head slow and soft.
export const SPRINGS = {
  eye:   { k: 260, z: 0.95 },
  gaze:  { k: 520, z: 1.0 },
  brow:  { k: 150, z: 0.55 },
  mouth: { k: 300, z: 0.85 },
  head:  { k: 45,  z: 0.7 },
  soft:  { k: 18,  z: 1.0 },
  jelly: { k: 90,  z: 0.28 },   // springy squash & stretch: overshoots and wobbles
};

export const EMOTIONS = {
  neutral: {},
  happy: {
    lidLower: 0.4, eyeOpenL: 1.0, eyeOpenR: 1.0, sparkle: 1.0, pupilSize: 1.12,
    browL: 0.35, browR: 0.35, browArch: 0.6, browInner: 0.1,
    mouthSmile: 0.85, mouthWide: 0.35, mouthOpen: 0.34,
    cheek: 0.75, glow: 1.2, headRoll: 0.06, headPitch: -0.04, hover: 0.1,
  },
  curious: {
    eyeOpenL: 1.18, eyeOpenR: 1.05, pupilSize: 1.2, sparkle: 0.9, lidLower: 0.05,
    browL: 0.7, browR: 0.25, browInner: 0.15, browArch: 0.55,
    mouthSmile: 0.25, mouthAsym: 0.35, mouthRound: 0.15,
    headRoll: 0.16, headYaw: 0.08, lean: 0.25,
  },
  surprised: {
    eyeOpenL: 1.35, eyeOpenR: 1.35, pupilSize: 0.75, lidLower: 0.0, sparkle: 1.0,
    browL: 1.0, browR: 1.0, browInner: 0.35, browArch: 0.85,
    mouthOpen: 0.55, mouthRound: 0.8, mouthWide: -0.35, mouthSmile: 0.0,
    glow: 1.35, headPitch: -0.1, lean: -0.2, squash: 0.12, hover: 0.12,
  },
  concerned: {
    eyeOpenL: 0.92, eyeOpenR: 0.92, lidTilt: -0.7, lidLower: 0.15, pupilSize: 1.15, sparkle: 0.35,
    browL: 0.25, browR: 0.25, browInner: 0.95, browArch: 0.15,
    mouthSmile: -0.45, mouthWide: -0.15, mouthOpen: 0.04, mouthAsym: -0.15,
    glow: 0.85, tintViolet: 0.35, headPitch: 0.08, headRoll: -0.09, lean: 0.1,
  },
  confused: {
    eyeOpenL: 1.1, eyeOpenR: 0.72, lidTilt: 0.15, lidLower: 0.2,
    browL: 0.8, browR: -0.45, browInner: 0.0, browArch: 0.5,
    mouthSmile: -0.15, mouthAsym: -0.7, mouthWide: -0.2,
    tintViolet: 0.25, headRoll: -0.2, headYaw: -0.08,
  },
  playful: {
    eyeOpenL: 1.1, eyeOpenR: 0.55, lidLower: 0.4, lidTilt: 0.1, sparkle: 1.0, pupilSize: 1.15,
    browL: 0.75, browR: 0.1, browInner: -0.1, browArch: 0.7,
    mouthSmile: 0.75, mouthAsym: 0.55, mouthOpen: 0.18, mouthWide: 0.25,
    cheek: 0.6, glow: 1.25, headRoll: 0.14, headYaw: 0.1, hover: 0.12,
  },
  excited: {
    eyeOpenL: 1.3, eyeOpenR: 1.3, pupilSize: 1.3, sparkle: 1.0, lidLower: 0.2,
    browL: 0.9, browR: 0.9, browArch: 0.8, browInner: 0.2,
    mouthOpen: 0.5, mouthSmile: 1.0, mouthWide: 0.5,
    cheek: 0.7, glow: 1.5, hover: 0.22, squash: 0.1, lean: 0.2,
  },
  love: {
    eyeOpenL: 0.95, eyeOpenR: 0.95, lidLower: 0.4, hearts: 1.0, sparkle: 1.0,
    browL: 0.35, browR: 0.35, browInner: 0.35, browArch: 0.6,
    mouthSmile: 0.75, mouthOpen: 0.08, mouthWide: 0.1,
    cheek: 1.0, glow: 1.3, tintViolet: 0.3, tintRed: 0.22, headRoll: 0.13, hover: 0.1,
  },
  sad: {
    eyeOpenL: 0.82, eyeOpenR: 0.82, lidTilt: -0.85, lidLower: 0.1, pupilSize: 1.22, sparkle: 0.85,
    browL: 0.1, browR: 0.1, browInner: 1.0, browArch: 0.1,
    mouthSmile: -0.75, mouthWide: -0.25, mouthOpen: 0.02,
    glow: 0.7, tintViolet: 0.6, tears: 0.9, headPitch: 0.15, headRoll: -0.06, hover: -0.18, squash: -0.06,
  },
  grumpy: {
    eyeOpenL: 0.78, eyeOpenR: 0.78, lidTilt: 0.95, lidLower: 0.25, pupilSize: 0.9,
    browL: -0.35, browR: -0.35, browInner: -1.0, browArch: 0.1,
    mouthSmile: -0.55, mouthWide: 0.2, mouthAsym: 0.2,
    tintRed: 0.55, glow: 1.1, headPitch: 0.1, lean: 0.2, squash: -0.08,
  },
  shy: {
    eyeOpenL: 0.85, eyeOpenR: 0.85, lidLower: 0.5, pupilY: -0.45, pupilX: -0.35,
    browL: 0.2, browR: 0.2, browInner: 0.5,
    mouthSmile: 0.35, mouthWide: -0.35, mouthAsym: 0.25,
    cheek: 1.0, sweat: 0.6, headPitch: 0.15, headRoll: 0.15, headYaw: -0.12, squash: -0.06, hover: -0.05,
  },
  proud: {
    eyeOpenL: 0.75, eyeOpenR: 0.75, lidLower: 0.5, pupilY: 0.1, sparkle: 0.9,
    browL: 0.45, browR: 0.2, browArch: 0.7,
    mouthSmile: 0.6, mouthAsym: 0.55,
    glow: 1.25, headPitch: -0.16, headRoll: -0.06, squash: 0.08, hover: 0.1,
  },
  scared: {
    eyeOpenL: 1.38, eyeOpenR: 1.38, pupilSize: 0.55, sparkle: 0.3, lidLower: 0.0,
    browL: 0.8, browR: 0.8, browInner: 1.0, browArch: 0.3,
    mouthOpen: 0.3, mouthWide: 0.3, mouthSmile: -0.6, mouthRound: 0.2,
    tintViolet: 0.6, glow: 0.8, sweat: 0.9, lean: -0.35, squash: -0.1, hover: -0.05,
  },
  bored: {
    eyeOpenL: 0.55, eyeOpenR: 0.55, lidLower: 0.2, lidTilt: -0.1, pupilY: -0.2, pupilSize: 0.9, sparkle: 0.35,
    browL: -0.1, browR: 0.05, browInner: 0.15, browArch: 0.15,
    mouthSmile: -0.2, mouthWide: -0.25, mouthAsym: -0.45,
    glow: 0.75, headRoll: -0.18, headPitch: 0.08, squash: -0.12, hover: -0.12,
  },
  sleepy: {
    eyeOpenL: 0.35, eyeOpenR: 0.3, lidLower: 0.25, pupilY: -0.3, sparkle: 0.3,
    browL: -0.1, browR: -0.1, browInner: 0.3,
    mouthSmile: 0.05, mouthOpen: 0.0,
    glow: 0.6, tintViolet: 0.4, headPitch: 0.16, headRoll: 0.1, hover: -0.15, squash: -0.06,
  },
  dizzy: {
    eyeOpenL: 1.1, eyeOpenR: 1.1, dizzy: 1.0, pupilSize: 0.9,
    browL: 0.5, browR: -0.1, browInner: 0.3,
    mouthSmile: 0.1, mouthOpen: 0.15, mouthAsym: 0.6,
    tintViolet: 0.3, headRoll: 0.12,
  },
};

// Avatar states layered over the emotion. Values here override the emotion when set.
export const STATES = {
  idle: {},
  listening: {
    eyeOpenL: 1.12, eyeOpenR: 1.12, pupilSize: 1.15, browL: 0.25, browR: 0.25, browInner: 0.1,
    lean: 0.35, headRoll: 0.07, glow: 1.15,
  },
  thinking: {
    lidLower: 0.25, lidTilt: 0.25, browL: 0.45, browR: -0.2, browInner: -0.2,
    mouthSmile: 0.0, mouthAsym: 0.45, mouthWide: -0.25, mouthOpen: 0.0,
    tintViolet: 0.7, glow: 1.1, headRoll: -0.1, headPitch: -0.08,
  },
  speaking: {},
  sleeping: {
    eyeOpenL: 0.0, eyeOpenR: 0.0, lidLower: 0.3, browL: -0.15, browR: -0.15, browInner: 0.1,
    mouthSmile: 0.2, mouthOpen: 0.0, mouthAsym: 0.0, pupilY: -0.5,
    glow: 0.35, tintViolet: 0.5, headPitch: 0.18, headRoll: 0.12, lean: -0.15, squash: -0.08, hover: -0.25,
  },
  error: {
    lidTilt: -0.4, browInner: 0.7, browL: 0.2, browR: 0.2, mouthSmile: -0.35, mouthAsym: 0.3,
    tintRed: 0.8, glow: 0.8, headRoll: -0.1,
  },
};

// Mouth shapes for lip-sync (applied on top of the emotion while speaking).
export const VISEMES = {
  rest: { open: 0.0,  wide: 0.0,  round: 0.0 },
  A:    { open: 0.78, wide: 0.15, round: 0.0 },
  O:    { open: 0.55, wide: -0.35, round: 0.75 },
  U:    { open: 0.22, wide: -0.6, round: 1.0 },
  E:    { open: 0.42, wide: 0.45, round: 0.0 },
  I:    { open: 0.24, wide: 0.65, round: 0.0 },
  M:    { open: 0.0,  wide: -0.05, round: 0.0 },
  F:    { open: 0.08, wide: 0.2,  round: 0.0 },
  C:    { open: 0.2,  wide: 0.1,  round: 0.05 },
};

export const EMOTION_NAMES = Object.keys(EMOTIONS);
