"""Finds a YouTube video for a spoken request, so the TV can open it straight away.

The search runs on the PC with yt-dlp (no API key, no Google account). Only the query leaves the house.
Whatever goes wrong, the TV still gets {"query": ...} and opens YouTube's search for it instead.
"""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Any

log = logging.getLogger("shushyk.youtube")

SEARCH_TIMEOUT_S = 8.0
_VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


def _search(query: str) -> dict[str, Any] | None:
    import yt_dlp   # imported here: a slow import, and the backend runs without it (tests, a bare venv)

    opts = {"quiet": True, "no_warnings": True, "skip_download": True, "extract_flat": "in_playlist",
            "noplaylist": True, "socket_timeout": 5}
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(f"ytsearch5:{query}", download=False) or {}
    for e in info.get("entries") or []:
        vid = str(e.get("id") or "")
        # live streams and shorts are poor picks for "put it on": take the first ordinary video
        if not _VIDEO_ID.match(vid) or e.get("live_status") in ("is_live", "is_upcoming") or "/shorts/" in str(e.get("url")):
            continue
        return {"video_id": vid, "title": str(e.get("title") or "")[:200], "channel": str(e.get("channel") or "")[:100]}
    return None


async def find(query: str) -> dict[str, Any]:
    query = " ".join(str(query or "").split())[:200]
    if not query:
        return {}
    try:
        hit = await asyncio.wait_for(asyncio.to_thread(_search, query), SEARCH_TIMEOUT_S)
    except Exception as e:  # noqa: BLE001 - no yt-dlp, no network, a changed YouTube page: fall back to search
        log.warning("youtube search for %r failed: %s", query, e)
        hit = None
    if hit:
        log.info("youtube %r -> %s %r", query, hit["video_id"], hit["title"])
        return {**hit, "query": query}
    return {"query": query}
