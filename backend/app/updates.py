"""What the newest Zhuzhyk release is: GitHub Releases of UPDATE_REPO, for the TV app's self-update.

GET /api/update hands the TV {version, versionCode, apk_url, sha256, notes}. The answer is cached
(update_check_minutes) and conditional requests (ETag) keep the unauthenticated GitHub rate limit
(60 requests/hour per IP) out of reach. Offline, rate-limited or broken GitHub: the last good answer stays,
and with none yet the running version is reported, so the TV simply sees "nothing newer".
"""

from __future__ import annotations

import logging
import re
import time

import httpx

from .config import Settings
from .version import APP_VERSION, parse, version_code

log = logging.getLogger("zhuzhyk.updates")

_SHA = re.compile(r"^[0-9a-f]{64}$")
API = "https://api.github.com"
RETRY_SECONDS = 600     # after a failure: ask GitHub again in ten minutes, not on every TV request


class Updates:
    def __init__(self, settings: Settings, client: httpx.AsyncClient | None = None,
                 clock=time.time) -> None:
        self.repo = (settings.update_repo or "").strip().strip("/")
        self.enabled = settings.auto_update and bool(re.fullmatch(r"[\w.-]+/[\w.-]+", self.repo))
        self.ttl = max(5, settings.update_check_minutes) * 60
        self.clock = clock
        self.client = client or httpx.AsyncClient(
            timeout=httpx.Timeout(10.0, connect=5.0), follow_redirects=True,
            headers={"User-Agent": f"zhuzhyk-backend/{APP_VERSION}", "Accept": "application/vnd.github+json",
                     "X-GitHub-Api-Version": "2022-11-28"})
        self._etag = ""
        self._latest: dict | None = None     # the last good release (already parsed)
        self._next_check = 0.0

    def current(self) -> dict:
        return {"version": APP_VERSION, "versionCode": version_code(APP_VERSION), "apk_url": None,
                "sha256": None, "size": 0, "notes": "", "published_at": None, "html_url": None}

    async def latest(self) -> dict:
        """The newest release for the TV; never raises."""
        now = self.clock()
        if self.enabled and now >= self._next_check:
            ok = False
            try:
                ok = await self._refresh()
            except Exception:  # noqa: BLE001 - an update check must never break the API
                log.exception("update check failed")
            self._next_check = now + (self.ttl if ok else RETRY_SECONDS)
        rel = self._latest or self.current()
        return {**rel, "current": APP_VERSION, "currentCode": version_code(APP_VERSION),
                "enabled": self.enabled, "repo": self.repo}

    async def _refresh(self) -> bool:
        headers = {"If-None-Match": self._etag} if self._etag and self._latest else {}
        r = await self.client.get(f"{API}/repos/{self.repo}/releases/latest", headers=headers)
        if r.status_code == 304:
            return True
        if r.status_code == 404:
            log.info("no releases yet in %s", self.repo)
            return True
        if r.status_code in (403, 429):
            reset = r.headers.get("x-ratelimit-reset")
            log.warning("GitHub rate limit (%s), reset at %s", r.status_code, reset)
            if reset and reset.isdigit():
                self._next_check = float(reset)
            return False
        r.raise_for_status()
        data = r.json()
        rel = await self._parse(data)
        if rel is None:
            return False
        self._etag = r.headers.get("etag", "")
        if not self._latest or self._latest["version"] != rel["version"]:
            log.info("latest release in %s: %s (running %s)", self.repo, rel["version"], APP_VERSION)
        self._latest = rel
        return True

    async def _parse(self, data: dict) -> dict | None:
        version = str(data.get("tag_name") or "").lstrip("v")
        if parse(version) is None:
            log.warning("release tag %r is not a version", data.get("tag_name"))
            return None
        assets = data.get("assets") or []
        apk = next((a for a in assets if a.get("name") == f"zhuzhyk-{version}.apk"), None) \
            or next((a for a in assets if str(a.get("name", "")).endswith(".apk")), None)
        url = str(apk.get("browser_download_url") or "") if apk else ""
        sha = None
        if apk:
            digest = str(apk.get("digest") or "")      # GitHub computes "sha256:<hex>" for every asset
            if digest.startswith("sha256:") and _SHA.match(digest[7:].lower()):
                sha = digest[7:].lower()
            else:
                sha = await self._sha_from_sums(assets, apk["name"])
        if url and not url.startswith("https://"):
            url = ""
        return {
            "version": version,
            "versionCode": version_code(version),
            "apk_url": (url or None) if sha else None,    # never hand out an APK that cannot be verified
            "sha256": sha if url else None,
            "size": int(apk.get("size") or 0) if apk else 0,
            "notes": str(data.get("body") or "")[:2000],
            "published_at": data.get("published_at"),
            "html_url": data.get("html_url"),
        }

    async def _sha_from_sums(self, assets: list[dict], name: str) -> str | None:
        sums = next((a for a in assets if a.get("name") == "SHA256SUMS"), None)
        if not sums or int(sums.get("size") or 0) > 64_000:
            return None
        r = await self.client.get(sums["browser_download_url"], headers={"Accept": "application/octet-stream"})
        r.raise_for_status()
        for line in r.text.splitlines():
            parts = line.split()
            if len(parts) == 2 and parts[1].lstrip("*") == name and _SHA.match(parts[0].lower()):
                return parts[0].lower()
        return None

    async def close(self) -> None:
        await self.client.aclose()
