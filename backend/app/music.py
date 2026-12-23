"""Music for ZHUZHYK: finds the songs Claude chose in YouTube Music and keeps the queue.

The songs play in the TV's own YouTube app (the household's account, no embedded player): the page that asked gets
music.play {id} and opens each one through the TV app. The queue and its timers live here, because a page behind
YouTube is hidden and its timers sleep. After the chosen songs come similar ones (YouTube Music's radio), never the
hours-long mixes. What was played and skipped is remembered (MUSIC_FILE) and told to Claude, who chooses.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

log = logging.getLogger("zhuzhyk.music")

MAX_SONGS = 12
MIN_SECONDS, MAX_SECONDS = 60, 11 * 60      # longer "songs" are mixes
START_SECONDS = 8                           # from the request to the first sound on this TV (measured)
CHECK_SECONDS = 15
SILENT_CHECKS = 3                           # so many silent checks in a row: somebody left YouTube
SKIP_BEFORE = 0.5                           # changed before half of the song: it was not to their taste
HISTORY = 80

TOOL = {
    "name": "find_music",
    "description": "Finds songs in YouTube Music and prepares them as the queue. Call it before answering with "
                   "command play_music. Choose the songs yourself: 5-8 real, well-known recordings that fit the request, "
                   "the time of day and this person's taste, the best one first. Similar songs follow by themselves.",
    "input_schema": {
        "type": "object",
        "properties": {
            "songs": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {"artist": {"type": "string"}, "title": {"type": "string"}},
                    "required": ["artist", "title"],
                    "additionalProperties": False,
                },
            },
        },
        "required": ["songs"],
        "additionalProperties": False,
    },
}

Send = Callable[[str, dict[str, Any]], Awaitable[Any]]


def _song(r: dict[str, Any]) -> dict[str, Any] | None:
    """A search or radio result as {id, title, artist, seconds}; None when it is not a song to play."""
    vid = r.get("videoId")
    secs = r.get("duration_seconds")
    if secs is None:
        try:
            secs = 0
            for part in str(r.get("duration") or r.get("length") or "").split(":"):
                secs = secs * 60 + int(part)
        except ValueError:
            secs = 0
    if not vid or not MIN_SECONDS <= int(secs) <= MAX_SECONDS:
        return None
    return {"id": vid, "title": str(r.get("title") or ""), "seconds": int(secs),
            "artist": ", ".join(a.get("name", "") for a in r.get("artists") or [])}


class YouTubeMusic:
    """ytmusicapi without an account (its calls block: worker threads)."""

    def __init__(self) -> None:
        self._api = None

    def _yt(self):
        if self._api is None:
            from ytmusicapi import YTMusic
            self._api = YTMusic()
        return self._api

    async def search(self, artist: str, title: str) -> dict[str, Any] | None:
        rows = await asyncio.to_thread(lambda: self._yt().search(f"{artist} {title}", filter="songs", limit=5))
        songs = [s for s in map(_song, rows) if s]
        mine = [s for s in songs if artist.casefold() in s["artist"].casefold()]
        return (mine or songs or [None])[0]

    async def similar(self, video_id: str) -> list[dict[str, Any]]:
        d = await asyncio.to_thread(lambda: self._yt().get_watch_playlist(videoId=video_id, radio=True, limit=25))
        return [s for s in map(_song, d.get("tracks") or []) if s]


class Music:
    def __init__(self, path: Path | None = None, source: Any = None, clock: Callable[[], float] = time.time) -> None:
        self.path, self.source, self.clock = path, source or YouTubeMusic(), clock
        self.found: list[dict[str, Any]] = []     # prepared by find(), started when he has said his words
        self.queue: list[dict[str, Any]] = []
        self.at = -1
        self.owner: Any = None                    # the page (its socket) that plays
        self.send: Send | None = None
        self.ears: Callable[[bool], Awaitable[Any]] | None = None             # tells the PC microphone to wait for his name only
        self.paused = False
        self.heard = 0.0                          # seconds of the song played before the last pause
        self.since = 0.0
        self.silent = 0
        self._timer: asyncio.Task | None = None
        self._watch: asyncio.Task | None = None
        self.history: list[dict[str, Any]] = []
        try:
            self.history = json.loads(path.read_text(encoding="utf-8"))[-HISTORY:] if path else []
        except (OSError, ValueError):
            pass

    # ---------------------------------------------------------------- for Claude

    async def find(self, songs: list[dict[str, Any]]) -> str:
        wanted = [(str(s.get("artist") or "")[:100], str(s.get("title") or "")[:100]) for s in songs[:MAX_SONGS]
                  if isinstance(s, dict)]
        rows = await asyncio.gather(*(asyncio.wait_for(self.source.search(a, t), 12) for a, t in wanted),
                                    return_exceptions=True)
        failed = [r for r in rows if isinstance(r, BaseException)]
        for e in failed[:1]:
            log.warning("music search failed: %r", e)
        self.found = list({r["id"]: r for r in rows if isinstance(r, dict)}.values())
        if not self.found:
            return ("YouTube Music is unreachable right now: say so and use command none" if failed
                    else "none of these songs were found: try others")
        return json.dumps({"ready": [f"{s['artist']} — {s['title']}" for s in self.found],
                           "next_step": "answer with command play_music; it starts right after your words"},
                          ensure_ascii=False)

    def note(self) -> str:
        """For the context of every turn: what is playing, what they skipped lately."""
        out = []
        s = self.song
        if s:
            out.append(f"Зараз грає музика: {s['artist']} — {s['title']}{' (на паузі)' if self.paused else ''}. "
                       "Фразу почуто крізь музику, у ній можуть бути помилки: «наступло», «піншу» чи подібне - це "
                       "«наступна», «іншу». Просять іншу чи наступну пісню без уточнень - одразу next_music, "
                       "без find_music і без запитань. Пісню, що вже грає, не вмикай наново.")
        names = lambda skipped: list(dict.fromkeys(  # noqa: E731
            f"{h['artist']} — {h['title']}" for h in reversed(self.history) if h.get("skipped") == skipped))[:8]
        if names(True):
            out.append(f"Музика, яку нещодавно пропустили: {'; '.join(names(True))}.")
        if names(False):
            out.append(f"Дослухали: {'; '.join(names(False))}.")
        return " ".join(out)

    # ---------------------------------------------------------------- the queue

    @property
    def song(self) -> dict[str, Any] | None:
        return self.queue[self.at] if self.owner is not None and 0 <= self.at < len(self.queue) else None

    def played(self) -> float:
        return self.heard + (0 if self.paused else max(0.0, self.clock() - self.since))

    async def command(self, page: Any, send: Send, name: str) -> None:
        if name == "start":
            if not self.found:
                if self.song:
                    await self._resume()
                else:
                    await send("music.end", {"front": True, "why": "nothing"})
                return
            self._remember()
            if self.owner is not None and self.owner is not page:
                await self.end(front=False)
            self.queue, self.found, self.at = self.found, [], -1
            self.owner, self.send = page, send
            if self.ears:
                await self.ears(True)
            if self._watch is None:
                self._watch = asyncio.create_task(self._watching())
            await self._next()
        elif page is not self.owner or not self.song:
            return
        elif name == "next":
            await self._next()
        elif name == "pause" and not self.paused:
            self.heard, self.paused = self.played(), True
            self._stop_timer()
            await self.send("music.key", {"key": "pause"})
        elif name == "play":
            await self._resume()
        elif name == "stop":
            await self.end(front=True)
        elif name == "returned":        # Жужик was opened with the remote: YouTube is silent already
            await self.end(front=False)

    async def _resume(self) -> None:
        if self.paused:
            self.paused, self.since, self.silent = False, self.clock(), 0
            self._arm()
            await self.send("music.key", {"key": "play"})

    async def _next(self) -> None:
        self._remember()
        self._stop_timer()
        if self.at + 1 >= len(self.queue):
            await self._extend()
        if self.at + 1 >= len(self.queue):
            await self.end(front=True)
            return
        self.at += 1
        self.paused, self.heard, self.silent = False, -float(START_SECONDS), 0
        self.since = self.clock()
        s = self.song
        log.info("music %d/%d: %s — %s (%d s)", self.at + 1, len(self.queue), s["artist"], s["title"], s["seconds"])
        await self.send("music.play", {k: s[k] for k in ("id", "title", "artist", "seconds")})
        self._arm()

    async def _extend(self) -> None:
        if not self.queue:
            return
        try:
            more = await asyncio.wait_for(self.source.similar(self.queue[-1]["id"]), 15)
        except Exception as e:  # noqa: BLE001 - the music simply ends
            log.warning("no similar songs: %r", e)
            return
        had = {s["id"] for s in self.queue} | {h["id"] for h in self.history if h.get("skipped")}
        self.queue += [s for s in more if s["id"] not in had][:10]

    def _arm(self) -> None:
        self._stop_timer()
        self._timer = asyncio.create_task(self._wait_for_the_end(max(1.0, self.song["seconds"] - self.played())))

    def _stop_timer(self) -> None:
        if self._timer is not None and self._timer is not asyncio.current_task():
            self._timer.cancel()
        self._timer = None

    async def _wait_for_the_end(self, seconds: float) -> None:
        await asyncio.sleep(seconds)
        try:
            await self._next()
        except Exception:  # noqa: BLE001
            log.exception("next song failed")

    async def end(self, front: bool) -> None:
        if self.owner is None:
            return
        self._remember(stopped=True)
        self._stop_timer()
        if self._watch is not None and self._watch is not asyncio.current_task():
            self._watch.cancel()
        self._watch = None
        send, self.owner, self.send, self.queue, self.at = self.send, None, None, [], -1
        log.info("music ends%s", "" if front else " (left with the remote, or the TV went away)")
        if self.ears:
            await self.ears(False)
        try:
            await send("music.end", {"front": front})
        except Exception:  # noqa: BLE001 - the page is gone already
            pass

    # ---------------------------------------------------------------- is it still playing?

    async def _watching(self) -> None:
        while self.owner is not None:
            await asyncio.sleep(CHECK_SECONDS)
            if self.owner is not None and not self.paused:
                await self.send("music.check", {})

    async def active(self, page: Any, playing: bool) -> None:
        if page is not self.owner or self.paused:
            return
        self.silent = 0 if playing else self.silent + 1
        if self.silent >= SILENT_CHECKS:
            await self.end(front=False)

    async def page_gone(self, page: Any) -> None:
        if page is self.owner:
            await self.end(front=False)

    # ---------------------------------------------------------------- what they liked

    def _remember(self, stopped: bool = False) -> None:
        s = self.song
        if not s:
            return
        part = self.played() / s["seconds"]
        if stopped and part < SKIP_BEFORE:
            return   # they turned the music off, not this song
        self.history = [h for h in self.history if h["id"] != s["id"]][-HISTORY + 1:]
        self.history.append({"id": s["id"], "title": s["title"], "artist": s["artist"], "at": int(self.clock()),
                             "skipped": part < SKIP_BEFORE})
        if self.path:
            try:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                self.path.write_text(json.dumps(self.history, ensure_ascii=False), encoding="utf-8")
            except OSError as e:
                log.warning("music history not saved: %s", e)
