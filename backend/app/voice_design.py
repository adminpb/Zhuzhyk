"""Voice casting for SHUSHYK (ElevenLabs Voice Design), run inside the backend container:

    docker compose exec backend python -m app.voice_design design            # 3 previews per round
    docker compose exec backend python -m app.voice_design design "опис..."  # own description
    docker compose exec backend python -m app.voice_design save <generated_voice_id> Жужик

Previews land in /data/tts/casting (data/tts/casting on the PC) as mp3 to listen to;
`save` makes the chosen one a permanent voice and writes tts_voice_file, so the server uses it.
"""

from __future__ import annotations

import asyncio
import base64
import json
import sys
import time
from pathlib import Path

import httpx

from .config import get_settings

API = "https://api.elevenlabs.io/v1"

DESCRIPTION = (
    "A cute cartoon house spirit, a tiny mischievous jelly creature, a little boy. Bright, playful, slightly "
    "high-pitched young male voice, warm, cosy and friendly, giggly and very expressive, like the lovable "
    "sidekick of an animated family film. Native Ukrainian speaker. Clean studio recording."
)
SAMPLE = (
    "Привіт! Я домовичок Жужик, живу у вас у телевізорі. Ой, а хто це прийшов? Хі-хі, я так чекав! "
    "Давай пограємо? Тільки тихенько, бо я трішечки капосний… але дуже-дуже добрий!"
)


def out_dir() -> Path:
    s = get_settings()
    base = Path(s.tts_voice_file).parent if s.tts_voice_file else Path("data/tts")
    d = base / "casting"
    d.mkdir(parents=True, exist_ok=True)
    return d


async def design(description: str, model: str) -> None:
    s = get_settings()
    async with httpx.AsyncClient(timeout=120) as c:
        r = await c.post(
            f"{API}/text-to-voice/design",
            headers={"xi-api-key": s.elevenlabs_api_key},
            json={"voice_description": description, "model_id": model, "text": SAMPLE, "loudness": 0.6},
        )
        if r.status_code != 200:
            sys.exit(f"design failed: HTTP {r.status_code} {r.text[:500]}")
        data = r.json()
    d = out_dir()
    index = d / "casting.json"
    known = json.loads(index.read_text(encoding="utf-8")) if index.exists() else []
    for p in data.get("previews", []):
        n = len(known) + 1
        gid = p["generated_voice_id"]
        f = d / f"{n:02d}_{gid}.mp3"
        f.write_bytes(base64.b64decode(p.get("audio_base_64") or p.get("audio_base64")))
        known.append({"n": n, "generated_voice_id": gid, "file": f.name, "model": model,
                      "description": description, "at": time.strftime("%Y-%m-%d %H:%M")})
        print(f"#{n}  {f}")
    index.write_text(json.dumps(known, ensure_ascii=False, indent=1), encoding="utf-8")


async def save(gid: str, name: str) -> None:
    s = get_settings()
    d = out_dir()
    index = d / "casting.json"
    desc = DESCRIPTION
    if index.exists():
        for e in json.loads(index.read_text(encoding="utf-8")):
            if e["generated_voice_id"] == gid:
                desc = e["description"]
    async with httpx.AsyncClient(timeout=60) as c:
        r = await c.post(
            f"{API}/text-to-voice",
            headers={"xi-api-key": s.elevenlabs_api_key},
            json={"voice_name": name, "voice_description": desc[:1000], "generated_voice_id": gid,
                  "labels": {"project": "shushyk"}},
        )
        if r.status_code != 200:
            sys.exit(f"save failed: HTTP {r.status_code} {r.text[:500]}")
        vid = r.json()["voice_id"]
    target = Path(s.tts_voice_file or "data/tts/voice.json")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps({"voice_id": vid, "name": name, "generated_voice_id": gid}, ensure_ascii=False),
                      encoding="utf-8")
    print(f"voice {vid} saved → {target}")


def main() -> None:
    if not get_settings().elevenlabs_api_key:
        sys.exit("ELEVENLABS_API_KEY is not set in .env")
    args = sys.argv[1:]
    if args[:1] == ["design"]:
        model = "eleven_ttv_v4"
        rest = [a for a in args[1:] if not a.startswith("--model=")]
        for a in args[1:]:
            if a.startswith("--model="):
                model = a.split("=", 1)[1]
        asyncio.run(design(" ".join(rest) or DESCRIPTION, model))
    elif args[:1] == ["save"] and len(args) >= 2:
        asyncio.run(save(args[1], " ".join(args[2:]) or "Жужик"))
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
