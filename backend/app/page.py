"""Which page the TV should be showing: a fingerprint of the frontend folder.

The page keeps the fingerprint it was loaded with (session.ready) and reloads itself at a quiet moment when another
one comes (page.version), so an edit or an update of the frontend reaches the TV without restarting the app.
"""

from __future__ import annotations

import hashlib
import logging
from pathlib import Path

log = logging.getLogger("zhuzhyk.page")

CHECK_SECONDS = 10


class Page:
    def __init__(self, folder: Path | None) -> None:
        self.folder = folder
        self.version = ""
        self._seen: tuple | None = None      # names, sizes and times at the last look
        self._settled = False                # they were already the same at the look before

    def _stat(self) -> tuple:
        out = []
        for f in sorted(self.folder.rglob("*")):
            if f.is_file():
                st = f.stat()
                out.append((f.relative_to(self.folder).as_posix(), st.st_size, st.st_mtime_ns))
        return tuple(out)

    def _hash(self) -> str:
        h = hashlib.sha256()
        for name, _, _ in self._seen:
            h.update(name.encode() + b"\0" + (self.folder / name).read_bytes() + b"\0")
        return h.hexdigest()[:16]

    def check(self) -> bool:
        """Looks at the folder; True when there is a new page. Files still being written (different from the last
        look) wait for the next one."""
        if self.folder is None:
            return False
        try:
            now = self._stat()
            if now != self._seen:
                self._seen, self._settled = now, False
                if self.version:
                    return False
            if self._settled:
                return False
            new, self._settled = self._hash(), True
        except OSError as e:   # a file replaced right now
            log.info("page check: %s", e)
            self._seen = None
            return False
        old, self.version = self.version, new
        return bool(old) and old != new
