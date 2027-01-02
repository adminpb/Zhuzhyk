"""What the modes of a WLED light are for: Жужик picks them by the music, the moment and the mood.

GUIDE goes with the «Дім» list (short: the rules and the best modes for each occasion). MODES describes every mode of
WLED 0.15 and is read by the light_modes tool only when the short guide is not enough. Which modes hear the sound, and
whether by loudness or by pitch, is from the controller's own effect data (/json/fxdata: flags v and f).
"""

from __future__ import annotations

# group -> (what it is for, {mode: what it looks like})
MODES: dict[str, tuple[str, dict[str, str]]] = {
    "sound_loudness": (
        "Follow the LOUDNESS, so the beat, through the light's own microphone. For music with a clear beat; almost dark "
        "or still in silence. speed = how fast light falls back or fades, intensity = sensitivity or size", {
            "Gravimeter": "level meter from one end, a peak dot falls back; the clearest beat, any rhythmic song",
            "Gravcenter": "level meter opening from the centre both ways; punchy pop, dance, rock",
            "Gravcentric": "the same from the centre, colour turns with loudness; dance, disco",
            "Noisemeter": "level meter filled with flowing texture; softer than Gravimeter, pop, funk",
            "Midnoise": "textured glow growing from the centre; mid-tempo, soul, indie",
            "Pixelwave": "each beat sends a wave out of the centre; electronic, house",
            "Matripix": "loudness runs along the light as a stream; hip-hop, electronic",
            "Pixels": "random dots flash with the sound; light playful pop",
            "Juggles": "balls glide, brighter with the sound; cheerful, not aggressive",
            "Puddles": "coloured splashes sized by loudness; funk, pop",
            "Puddlepeak": "a splash on each hit; drums, sparse beats",
            "Ripple Peak": "a ripple starts on each hit; elegant, slower music with a beat, lounge",
            "Plasmoid": "flowing plasma that lives with the sound; chill-out, trip-hop",
            "Noisefire": "fire that flares with loudness; rock, metal, folk by the fire",
            "Waverly": "noise waves rise and fall with the sound (2D); melodic, trance",
            "Swirl": "blurred circles swirling with the sound (2D); psychedelic, chill",
        }),
    "sound_pitch": (
        "Follow the PITCH: bass, voice and highs look different, through the light's own microphone. For rich music, "
        "vocals, instruments; almost dark or still in silence", {
            "GEQ": "real equalizer, a bar for each band (2D); the classic music look, any genre, parties",
            "Funky Plank": "the equalizer scrolling upwards (2D); funk, disco, electronic",
            "DJ Light": "bright club light from the centre to the edges in the colours of the sound; loud party, EDM",
            "Freqwave": "the main note's colour runs out from the centre; vocals, solos, synths",
            "Freqmatrix": "the same running from one end; vocals, electronic",
            "Waterfall": "sound history flowing along the light, hits marked; complex music, prog, classical",
            "Freqmap": "a dot stands where the main note is; solo voice, guitar, violin",
            "Freqpixels": "random dots coloured by the note; light, playful",
            "Gravfreq": "level meter from the centre coloured by the note; pop, rock vocals",
            "Noisemove": "a few soft lights drift, each with its own band; jazz, lounge, ambient",
            "Blurz": "soft blurred spots flash by the bands; gentle songs, R&B, ballads",
            "Rocktaves": "each note has its own colour in every octave; melodies, piano, classical",
            "Akemi": "a dancing cartoon figure with an equalizer (2D); needs a wide matrix, unreadable on a narrow one",
        }),
    "calm": ("Slow and soft, no sound needed: evening, rest, talk, falling asleep, background for slow music", {
        "Solid": "plain even light: reading, cleaning, work, cooking, whenever simply light is needed",
        "Breathe": "the whole light slowly breathes; relaxing, meditation",
        "Fade": "slowly passes between two colours",
        "Candle": "one warm candle flicker; dinner, romance",
        "Candle Multi": "many candles, each on its own; the cosiest evening, romance",
        "Fire Flicker": "even light trembling like by a fire",
        "Lake": "quiet waves of colour", "Pacifica": "slow ocean waves; sea, relaxing, sleep",
        "Aurora": "northern lights drifting; dreamy evening, ambient",
        "Dynamic Smooth": "every light slowly takes other colours",
        "Blends": "colours melt into each other; quiet background",
        "Colorwaves": "slow wide waves of palette colours; background for guests",
        "Palette": "a palette laid along the light, slowly moving; the best way to show a chosen palette",
        "Gradient": "a gentle spread of light moving along", "Fill Noise": "soft drifting colour clouds",
        "Noise 1": "drifting colour clouds", "Noise 2": "slower colour clouds", "Noise 3": "lava-like colour clouds",
        "Noise 4": "cloud texture, a bit livelier", "Noise Pal": "clouds which slowly change palettes",
        "Phased Noise": "soft irregular waves", "Phased": "smooth interfering waves", "Sine": "smooth wave of light",
        "Flow": "calm zones of colour flowing to and from each other", "Wavesins": "smooth layered waves",
        "Perlin Move": "a few soft lights wandering", "Dancing Shadows": "soft spotlights strolling",
        "Sunrise": "slow sunrise; waking up, speed = minutes",
        "TV Simulator": "looks like a TV is on: to seem at home while away",
    }),
    "twinkle": ("Little lights: winter holidays, a fairy tale, a starry sky, romance", {
        "Twinklefox": "Christmas lights gently twinkling; the first choice for New Year and Christmas",
        "Twinklecat": "the same, lights appear at once and fade", "Fairy": "a fairy light string",
        "Fairytwinkle": "fairy string slowly twinkling", "Colortwinkles": "coloured lights are born and fade; festive",
        "Twinkle": "random lights come on, then all go out", "Twinkleup": "lights softly breathing at random; stars",
        "Glitter": "white glitter over palette colours; festive", "Solid Glitter": "white glitter over one colour; frost",
        "Sparkle": "single sparks", "Sparkle Dark": "single dark dots on light", "Sparkle+": "dense sparks, restless",
        "Dissolve": "lights fill in at random, then leave", "Dissolve Rnd": "the same in random colours",
    }),
    "nature": ("A picture of something: when that very thing is asked for or fits the song or the film", {
        "Fire 2012": "real fire with tongues; fireplace, rock, winter evening",
        "Firenoise": "soft fire (2D); fireplace", "Rain": "drops running down; rainy, sad songs",
        "Drip": "drops fall and splash", "Lightning": "storm flashes; horror, thunder, sharp",
        "Meteor": "a meteor with a trail; space", "Meteor Smooth": "a softer meteor; space, night",
        "Multi Comet": "several comets; space", "Fireworks": "random bursts; holiday",
        "Fireworks 1D": "a rocket flies up and bursts; New Year at midnight, victory, birthday",
        "Fireworks Starburst": "bursting stars; celebration", "Popcorn": "popping corn; cinema fun, children",
        "Bouncing Balls": "balls bounce and settle; children, play", "Rolling Balls": "balls roll; children, play",
        "Ripple": "rings on water; rain, calm", "Ripple Rainbow": "colourful rings on water",
        "Heartbeat": "beats like a heart; love, Valentine's day, suspense",
        "Halloween Eyes": "eyes blink in the dark; Halloween, horror", "Lighthouse": "a beam runs with a fading tail; sea",
        "Chunchun": "a flock of birds in waves", "Spaceships": "ships with trails (2D); space, games",
        "Crazy Bees": "bees fly from flower to flower (2D); Жужик's own favourite, he is a bumblebee",
        "Ghost Rider": "a glowing ghost flies (2D)", "Matrix": "the green rain of The Matrix (2D); sci-fi, hackers",
        "Sun Radiation": "a burning sun (2D)", "Polar Lights": "northern lights (2D); night, winter",
        "Plasma Ball": "a plasma ball (2D)", "Black Hole": "dots orbiting a black hole (2D); space",
        "Octopus": "an octopus in a whirlpool (2D)", "DNA": "turning DNA (2D)", "DNA Spiral": "DNA spiral (2D)",
        "Tetrix": "falling blocks stack up; games",
    }),
    "rainbow": ("Bright colours in smooth motion: a cheerful mood, children, guests, a party without strong beat", {
        "Colorloop": "the whole light passes through all colours", "Rainbow": "a rainbow moving along",
        "Pride 2015": "a rich living rainbow; the most beautiful one", "Plasma": "colour plasma; retro, disco",
        "Colorful": "bright colours moving in blocks", "Dynamic": "every light its own random colour, jumping",
        "Random Colors": "the whole light jumps to random colours", "Stream": "bands of random colours run",
        "Stream 2": "fast random colours run", "Flow Stripe": "turning stripes of colour",
        "Bpm": "colour stripes pulsing at a set tempo, does NOT hear music", "Juggle": "eight dots weave; lively, disco",
        "Washing Machine": "spins, slows, turns back; funny", "Rainbow Runner": "a dot over a running rainbow",
    }),
    "running": ("Something runs along: energy, sport, games, cars. Not for rest. None of them hears music", {
        "Scan": "a dot goes to and fro", "Scan Dual": "two dots to and fro",
        "Scanner": "a dot with a tail, the KITT car", "Scanner Dual": "two dots with tails",
        "Sinelon": "a smooth dot with a tail", "Sinelon Dual": "two smooth dots", "Sinelon Rainbow": "a rainbow dot",
        "Running": "soft waves run", "Running Dual": "two waves meet", "Saw": "sharp waves run",
        "Chase": "a spot chases over a background", "Chase 2": "two colours run, garland",
        "Chase 3": "three colours run, a flag moving", "Chase Random": "chase in random colours",
        "Chase Rainbow": "chase over a rainbow", "Chase Flash": "a flash runs over light",
        "Chase Flash Rnd": "a flash runs, random colours", "Theater": "theatre marquee lights",
        "Theater Rainbow": "marquee in rainbow", "Wipe": "one colour covers another", "Wipe Random": "the same, random",
        "Sweep": "colour goes there and back", "Sweep Random": "the same, random", "Tri Wipe": "three colours in turn",
        "Tri Fade": "fades through three colours", "Two Dots": "two dots run", "Oscillate": "colour areas sway and meet",
        "Android": "a stretching section, like loading", "Loading": "a loading bar", "ICU": "two eyes look around",
        "Railway": "alternate lights as on a crossing", "Traffic Light": "red, yellow, green in turn",
    }),
    "pictures": ("Abstract moving pictures for a matrix (2D). Guests, chill-out, art; on a narrow one details are lost", {
        "Noise2D": "soft colour clouds; calm", "Hiphotic": "flowing plasma; lounge", "Soap": "soap film; calm, dreamy",
        "Metaballs": "merging drops, lava lamp; chill-out", "Blobs": "drops float; lava lamp",
        "Distortion Waves": "psychedelic waves", "Waving Cell": "cells in waves", "Rotozoomer": "a turning pattern",
        "Julia": "a fractal", "Squared Swirl": "swirling squares", "Drift": "a kaleidoscope",
        "Drift Rose": "a turning rose", "Colored Bursts": "turning rays; party", "Pulser": "a running pulse",
        "Sindots": "dots in circles", "Lissajous": "a drawn curve", "Frizzles": "small moving patterns",
        "Tartan": "moving plaid", "Game Of Life": "living cells",
    }),
    "still": ("Static or service patterns", {
        "Percent": "lights a share of the length: intensity up to 100 fills from the start",
        "Solid Pattern": "still lit and dark stretches", "Solid Pattern Tri": "three still colours, a flag",
        "Spots": "still spotlights, wall accent", "Spots Fade": "spotlights breathing",
        "Scrolling Text": "running text (2D); needs a wide matrix",
    }),
    "flashing": ("Hard flashing: tiring and dangerous for photosensitive epilepsy. ONLY when flashing or a strobe is asked "
                 "for in so many words, never chosen for a mood, never with children or at night", {
        "Strobe": "strobe", "Strobe Rainbow": "coloured strobe", "Strobe Mega": "strobe in bursts",
        "Blink": "on and off", "Blink Rainbow": "on and off in rainbow colours",
    }),
}

NAMES = {name for _, modes in MODES.values() for name in modes}
HEARS_SOUND = set(MODES["sound_loudness"][1]) | set(MODES["sound_pitch"][1])

GUIDE = """
Режими світла {light}. This light has many modes; choose them yourself, with taste, as a lighting designer would. People
say it in their own words («під музику», «щось затишне», «як у клубі», «морське») and never need to know a name:
do not ask which mode, do not list them, do it and say in a few words how it looks now.
Set with home_control, service set_effect, data {{"effect": "Gravcenter", "palette": "Party", "speed": 0-255,
"intensity": 0-255, "brightness_pct": 1-100, "rgb_color": [r,g,b]}}: effect is required, the rest optional (speed and
intensity are 128 by default, palette is Default). Everything in one call. service effect_back returns the light as it
was before your first mode («поверни як було»). For plain light: set_effect with Solid and an rgb_color (warm white is
[255,170,90]).
MUSIC. Only these modes hear the music, through the light's own microphone, and really move to it:
- loudness and beat: Gravimeter, Gravcenter, Gravcentric, Noisemeter, Midnoise, Pixelwave, Matripix, Pixels, Juggles,
  Puddles, Puddlepeak, Ripple Peak, Plasmoid, Noisefire, Waverly, Swirl;
- pitch, bass and voice apart: GEQ, Funky Plank, DJ Light, Freqwave, Freqmatrix, Waterfall, Freqmap, Freqpixels,
  Gravfreq, Noisemove, Blurz, Rocktaves.
All others, even Bpm, Juggle and Dynamic, move on their own: never offer them as «в такт». Asked for light to the
music, take from the hearing ones by the song: dance, EDM, club – DJ Light, GEQ, Gravcentric; pop, disco, funk –
Gravcenter, Funky Plank, Puddles; rock, metal – Noisefire (Fire), Gravimeter (Lava); hip-hop – Matripix, Puddlepeak;
slow song, ballad, R&B – Blurz, Ripple Peak; jazz, lounge – Noisemove, Midnoise; classical, piano, solo voice –
Rocktaves, Freqwave, Waterfall; chill-out, ambient – Plasmoid, Swirl. Morning: fresh palettes, not a club. Do not take
the same one every time; «інший» means a clearly different look. They are almost dark in silence and with headphones:
when the music is stopped or it is only talk, a film or sleep, use another kind. If it reacts weakly, raise intensity
(sensitivity).
NO MUSIC, by the moment: cosy evening, dinner, romance – Candle Multi, Fire Flicker; relaxing, sleep – Pacifica, Lake,
Aurora, Breathe, slow (speed 20-60) and dim; fireplace – Fire 2012; New Year, Christmas – Twinklefox, Glitter,
Colortwinkles (palettes C9, Jul); midnight, birthday, victory – Fireworks 1D; guests – Colorwaves, Pride 2015, Palette;
children, fun – Bouncing Balls, Popcorn, Crazy Bees; film – Solid, very dim, or nothing moving; reading, work,
cooking, cleaning – Solid. Space, rain, sea, games, Halloween and other wishes: read light_modes first.
Hard flashing (Strobe, Strobe Mega, Strobe Rainbow, Blink, Blink Rainbow, Lightning): only if asked for in so many words.
PALETTES: warm and cosy – Sunset, Lava, Fire, Autumn, Orangery; sea and cool – Ocean, Breeze, Atlantica, Icefire; soft –
Pastel, Sakura, Light Pink, Sherbet, Beach; nature – Forest, Rivendell, Aurora; bright party – Party, Rainbow, Tiamat,
Magenta, Retro Clown; holiday – C9, Jul, Candy; stylish – Orange & Teal, Vintage, April Night. One chosen colour: rgb_color
with palette "* Color 1". Fire 2012, Candle and Pacifica look right with Default.
BRIGHTNESS: party 60-80, music in the evening 35-50, cosy 15-30, before sleep and at night 3-10. Give it when the
occasion changes; leave it out when only the mode is changed or they set the brightness themselves.
"""

TOOL = {
    "name": "light_modes",
    "description": "Read what every mode of the WLED light looks like and suits, when the short guide in the «Дім» list "
                   "has nothing fitting, or the person asks what modes there are. groups: only the ones needed.",
    "input_schema": {"type": "object", "properties": {
        "groups": {"type": "array", "items": {"type": "string", "enum": list(MODES)}, "minItems": 1}},
        "required": ["groups"]},
}


def guide(light: str) -> str:
    return " " + GUIDE.format(light=light).strip()


def describe(groups: list[str], available: set[str]) -> str:
    """The asked groups with the modes this light really has; what the guide does not know is named without a word."""
    out = [f"{g}. {MODES[g][0]}:\n" + "\n".join(f"- {n}: {d}" for n, d in MODES[g][1].items() if n in available)
           for g in groups if g in MODES]
    new = sorted(available - NAMES)
    if new:
        out.append("Also on this light, not described: " + ", ".join(new))
    return "\n".join(out) or f"groups are: {', '.join(MODES)}"
