"""Host-only provisioning. Run python -m app.devices inside the backend container."""

import argparse
import hmac
import re
import secrets
import sqlite3
import time
from contextlib import closing
from pathlib import Path
from urllib.parse import urlsplit

from .config import Settings, get_settings

INVITE_SECONDS = 300
DEVICE_SECONDS = 90 * 86400
LOOPBACK = {"127.0.0.1", "::1", "localhost"}


def link(origin: str, code: str) -> str:
    url = urlsplit(origin)
    if (not url.hostname or url.username is not None or url.path not in ("", "/") or url.query or url.fragment
            or not re.fullmatch(r"[a-zA-Z0-9.\[\]:-]+", url.netloc) or url.port == 0
            or not (url.scheme == "https" or url.scheme == "http" and url.hostname in LOOPBACK)):
        raise ValueError("Use an HTTPS origin without a path, or localhost for testing.")
    return f"{url.scheme}://{url.netloc}/#pair={code}"


class Devices:
    def __init__(self, settings: Settings):
        self.path = Path(settings.memory_path or "data/memory/people.json").with_name("devices.sqlite3")
        self._key = settings.zhuzhyk_token.encode()

    def _digest(self, token: str) -> bytes:
        return hmac.digest(self._key, token.encode(), "sha256")

    def _open(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=1)
        db.execute("""CREATE TABLE IF NOT EXISTS devices (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL,
            digest BLOB UNIQUE NOT NULL, expires INTEGER NOT NULL)""")
        return db

    def issue(self, name: str, *, tv: bool = False) -> tuple[str, str]:
        if not name.strip() or len(name) > 60 or not name.isprintable():
            raise ValueError("Choose a readable name up to 60 characters.")
        token = ("zd_" if tv else "zp_") + secrets.token_urlsafe(32)
        identifier = secrets.token_hex(8)
        now = int(time.time())
        with closing(self._open()) as db, db:
            db.execute("DELETE FROM devices WHERE expires <= ?", (now,))
            db.execute("INSERT INTO devices VALUES (?, ?, ?, ?, ?)",
                       (identifier, name.strip(), "tv" if tv else "invite", self._digest(token),
                        now + (DEVICE_SECONDS if tv else INVITE_SECONDS)))
        return identifier, token

    def redeem(self, code: str) -> str | None:
        if not re.fullmatch(r"zp_[a-zA-Z0-9_-]{43}", code) or not self.path.is_file():
            return None
        token = "zd_" + secrets.token_urlsafe(32)
        now = int(time.time())
        with closing(self._open()) as db, db:
            # One conditional write consumes the invitation even with concurrent scans.
            changed = db.execute("""UPDATE devices SET digest=?, kind='browser', expires=?
                WHERE digest=? AND kind='invite' AND expires>?""",
                (self._digest(token), now + DEVICE_SECONDS, self._digest(code), now))
            return token if changed.rowcount == 1 else None

    def role(self, token: str) -> str | None:
        if not re.fullmatch(r"zd_[a-zA-Z0-9_-]{43}", token) or not self.path.is_file():
            return None
        try:
            with closing(sqlite3.connect(self.path, timeout=0.1)) as db:
                row = db.execute("""SELECT kind FROM devices
                    WHERE digest=? AND kind IN ('browser','tv') AND expires>?""",
                    (self._digest(token), int(time.time()))).fetchone()
                return row[0] if row else None
        except sqlite3.Error:
            return None

    def active(self):
        with closing(self._open()) as db:
            return db.execute("SELECT id,name,kind,expires FROM devices WHERE expires>? ORDER BY expires",
                              (int(time.time()),)).fetchall()

    def revoke(self, identifier: str) -> bool:
        with closing(self._open()) as db, db:
            return db.execute("DELETE FROM devices WHERE id=?", (identifier,)).rowcount == 1

    def forget(self, token: str) -> bool:
        if not token.startswith("zd_") or not self.path.is_file():
            return False
        with closing(self._open()) as db, db:
            return db.execute("DELETE FROM devices WHERE digest=? AND kind!='invite'",
                              (self._digest(token),)).rowcount == 1


def main():
    from datetime import datetime, timezone
    import segno

    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    invite = commands.add_parser("invite")
    invite.add_argument("name")
    invite.add_argument("origin")
    commands.add_parser("tv").add_argument("name")
    commands.add_parser("list")
    commands.add_parser("revoke").add_argument("id")
    args = parser.parse_args()
    devices = Devices(get_settings())
    if args.action == "list":
        for key, name, kind, expires in devices.active():
            print(key, kind, datetime.fromtimestamp(expires, timezone.utc).isoformat(), name)
    elif args.action == "revoke":
        if not devices.revoke(args.id):
            parser.error("Unknown device or invitation.")
        print("Revoked.")
    else:
        try:
            if args.action == "invite":
                link(args.origin, "")  # validate before writing
            key, token = devices.issue(args.name, tv=args.action == "tv")
        except ValueError as exc:
            parser.error(str(exc))
        print("ID:", key)
        if args.action == "invite":
            url = link(args.origin, token)
            print("Scan once within 5 minutes. Keep this link private.")
            segno.make_qr(url).terminal(compact=True)
            print(url)
        else:
            print("Enter this private token in TV settings (HTTPS):", token)


if __name__ == "__main__":
    main()
