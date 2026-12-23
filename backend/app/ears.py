"""The PC microphone (ears/ears.py, e.g. a ReSpeaker on the PC's USB) as ZHUZHYK's ears.

The ears program keeps one WebSocket to /ws/ears. A TV page that wants to listen sends mic.listen; the
backend hands it to the ears, which record one phrase, transcribe it through /api/stt and report the same
stt.* events the TV app's own recorder emits. Those come back here as mic.event and go to the page that asked,
so the page cannot tell which microphone heard the phrase. Without the ears every page uses the TV mic.

Interrupting ZHUZHYK (ears/barge.py): the ears get a copy of his voice on its way to the TV (copy_voice), and the
page tells them when it starts and ends (mic.speaking, mic.spoken).
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
from collections.abc import AsyncIterator
from typing import Any

from fastapi import WebSocket

from .contract import Envelope

log = logging.getLogger("zhuzhyk.ears")

_COMMANDS = {"mic.listen": "listen", "mic.stop": "stop", "mic.cancel": "cancel", "mic.handsfree_off": "handsfree_off",
             "mic.speaking": "speaking", "mic.spoken": "spoken"}
_REF_BYTES = 96_000   # his voice goes to the ears in pieces of this size

_tasks: set[asyncio.Task] = set()   # copies still on their way (asyncio keeps only weak references)


async def _send(sock: WebSocket | None, type_: str, payload: dict[str, Any]) -> bool:
    if sock is None:
        return False
    try:
        await asyncio.wait_for(sock.send_text(Envelope(type=type_, payload=payload).model_dump_json()), timeout=5)
        return True
    except Exception:  # noqa: BLE001 - its own handler notices the disconnect and cleans up
        return False


class Ears:
    def __init__(self) -> None:
        self.sock: WebSocket | None = None    # the ears program
        self.owner: WebSocket | None = None   # the TV page that asked for the current recording
        self.music_page: WebSocket | None = None   # the page whose songs play now

    @property
    def connected(self) -> bool:
        return self.sock is not None

    def status(self) -> dict[str, Any]:
        return {"pc": self.connected}

    async def attach(self, sock: WebSocket) -> WebSocket | None:
        """A new ears connection replaces an old one (a restarted program); returns the one replaced."""
        old, self.sock = self.sock, sock
        log.info("PC microphone connected%s", " (replacing the previous connection)" if old else "")
        if self.music_page is not None:   # restarted in the middle of a song
            await self.music(self.music_page, True)
        return old

    async def detach(self, sock: WebSocket) -> bool:
        """The ears went away: a page still waiting for a phrase gets an error, as if its mic failed."""
        if self.sock is not sock:
            return False
        self.sock = None
        log.info("PC microphone disconnected")
        owner, self.owner = self.owner, None
        await self._fail(owner)
        return True

    async def from_page(self, page: WebSocket, type_: str, payload: dict[str, Any]) -> bool:
        """A mic.* command from a TV page. Returns False when it is not one."""
        cmd = _COMMANDS.get(type_)
        if cmd is None:
            return False
        if cmd == "listen":
            if not await _send(self.sock, "ears.listen", {"mode": str(payload.get("mode") or "push"),
                                                           "lang": str(payload.get("lang") or "uk")[:5]}):
                await self._fail(page)
                return True
            self.owner = page
        elif cmd == "speaking":   # whoever interrupts him talks to this page
            self.owner = page
            await _send(self.sock, "ears.speaking", {"strict": bool(payload.get("strict"))})
        elif page is self.owner:   # another page cannot stop someone else's recording
            await _send(self.sock, f"ears.{cmd}", {})
        return True

    async def music(self, page: WebSocket | None, on: bool) -> None:
        """Songs play on the TV: the ears wait for his name only, and what follows it goes to the page that plays."""
        if on:
            self.owner = page
        self.music_page = page if on else None
        await _send(self.sock, "ears.music", {"on": on})

    async def from_ears(self, payload: dict[str, Any]) -> None:
        """One stt.* event from the ears: to the page that asked for it."""
        type_ = str(payload.get("type") or "")
        if type_.startswith(("stt.", "music.")) and not await _send(self.owner, "mic.event", payload):
            self.owner = None

    async def copy_voice(self, frames: AsyncIterator[bytes]) -> AsyncIterator[bytes]:
        """His voice (the frames of app/tts.py) unchanged, with a copy for the ears. The TV never waits for them."""
        if self.sock is None:
            async for chunk in frames:
                yield chunk
            return
        queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()

        async def pass_on() -> None:
            while (p := await queue.get()) is not None:
                if not await _send(self.sock, "ears.ref", p):
                    return

        task = asyncio.create_task(pass_on())
        buf = b""
        try:
            async for chunk in frames:
                buf += chunk
                while len(buf) >= 5 and len(buf) >= 5 + (n := int.from_bytes(buf[1:5], "big")):
                    kind, body, buf = buf[:1], buf[5:5 + n], buf[5 + n:]
                    if kind == b"F":
                        queue.put_nowait({"rate": json.loads(body)["rate"]})
                    elif kind == b"A":
                        for i in range(0, len(body), _REF_BYTES):
                            queue.put_nowait({"pcm": base64.b64encode(body[i:i + _REF_BYTES]).decode()})
                yield chunk
        finally:
            queue.put_nowait(None)
            _tasks.add(task)
            task.add_done_callback(_tasks.discard)

    async def page_gone(self, page: WebSocket) -> None:
        if page is self.owner:
            self.owner = None
            await _send(self.sock, "ears.cancel", {})

    @staticmethod
    async def _fail(page: WebSocket | None) -> None:
        await _send(page, "mic.event", {"type": "stt.error", "payload": {"code": -503, "message": "pc mic unavailable"}})
        await _send(page, "mic.event", {"type": "stt.end", "payload": {}})
