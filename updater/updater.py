"""Zhuzhyk auto-updater: keeps the PC's backend + voice containers on the newest GitHub release.

Once, when it starts (that is, when the PC and Docker start), it asks GitHub for the latest release of UPDATE_REPO (unauthenticated, with
ETag so unchanged answers do not count against the 60 requests/hour limit), compares it with the version the
running backend reports (/health), and when the release is newer runs

    docker compose pull backend voice && docker compose up -d --no-build backend voice

against the project folder mounted read-only at /project, through /var/run/docker.sock.
It never writes to the project folder: .env and data/ are only read by compose, exactly as on the host.

Bind mounts: compose resolves ./data/... against the project folder, but the Docker daemon needs the HOST path
of that folder, not /project. The updater looks up where its own /project mount comes from (docker inspect of
itself) and hands that path to compose as ZHUZHYK_HOST_DIR, which docker-compose.yml uses for every bind mount.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime
from http.client import HTTPException

REPO = os.environ.get("UPDATE_REPO", "adminpb/zhuzhyk").strip().strip("/")
# 0 (the default): check once, when the updater starts, and not again until the next start. N > 0: every N minutes.
MINUTES = int(os.environ.get("UPDATE_INTERVAL_MIN", "0") or 0)
ONCE = MINUTES <= 0
INTERVAL = max(5, 10 if ONCE else MINUTES) * 60   # once: how soon to try again when GitHub or the pull failed
ONCE_TRIES = 6                                     # once: give up after this many failed tries (about an hour)
ENABLED = os.environ.get("AUTO_UPDATE", "true").strip().lower() not in ("0", "false", "no", "off")
TAG = os.environ.get("ZHUZHYK_TAG", "latest").strip() or "latest"
SERVICES = os.environ.get("UPDATE_SERVICES", "backend voice").split()
PROJECT_DIR = os.environ.get("PROJECT_DIR", "/project")
HEALTH_URL = os.environ.get("BACKEND_HEALTH_URL", "http://backend:8000/health")
VOICE_HEALTH_URL = os.environ.get("VOICE_HEALTH_URL", "http://voice:8001/health")
READY_TIMEOUT = 180
TOKEN = os.environ.get("GITHUB_TOKEN", "").strip()
SEMVER = re.compile(r"^v?(\d+)\.(\d+)\.(\d+)")
WIN_PATH = re.compile(r"^[A-Za-z]:[\\/]")

_etag = ""
_latest = ""


def log(msg: str) -> None:
    print(f"{datetime.now().strftime('%Y-%m-%d %H:%M:%S')} [updater] {msg}", flush=True)


def parse(v: str) -> tuple[int, int, int] | None:
    m = SEMVER.match((v or "").strip())
    return (int(m[1]), int(m[2]), int(m[3])) if m else None


def run(*args: str, env: dict | None = None, timeout: int = 3600) -> subprocess.CompletedProcess:
    return subprocess.run(args, capture_output=True, text=True, timeout=timeout, env=env)


# ---------------------------------------------------------------- GitHub

def latest_release() -> tuple[str | None, int]:
    """(version, seconds to wait before the next check). None = unknown this time."""
    global _etag, _latest
    req = urllib.request.Request(f"https://api.github.com/repos/{REPO}/releases/latest", headers={
        "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "zhuzhyk-updater"})
    if TOKEN:
        req.add_header("Authorization", f"Bearer {TOKEN}")
    if _etag and _latest:
        req.add_header("If-None-Match", _etag)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            data = json.load(r)
            _etag = r.headers.get("ETag", "")
            _latest = str(data.get("tag_name") or "").lstrip("v")
            return (_latest or None), INTERVAL
    except urllib.error.HTTPError as e:
        if e.code == 304:
            return _latest, INTERVAL
        if e.code == 404:
            log(f"no releases in {REPO} yet")
            return None, INTERVAL
        if e.code in (403, 429):
            reset = e.headers.get("X-RateLimit-Reset", "")
            wait = max(60, int(reset) - int(time.time()) + 5) if reset.isdigit() else INTERVAL
            log(f"GitHub rate limit ({e.code}): next check in {wait // 60} min")
            return None, max(wait, INTERVAL)
        log(f"GitHub answered HTTP {e.code}")
    except Exception as e:  # noqa: BLE001 - offline, DNS, TLS: just try again later
        log(f"GitHub unreachable: {e}")
    return None, min(INTERVAL, 600)


# ---------------------------------------------------------------- Docker

def self_info() -> dict:
    """This container's inspect data (its id is the hostname)."""
    for ref in (os.environ.get("HOSTNAME", ""), "zhuzhyk-updater"):
        if not ref:
            continue
        p = run("docker", "inspect", ref, timeout=30)
        if p.returncode == 0:
            return json.loads(p.stdout)[0]
    return {}


def host_project_dir(info: dict) -> str:
    """Where /project comes from on the host, in a form compose and the daemon both accept."""
    override = os.environ.get("HOST_PROJECT_DIR", "").strip()
    src = override or next((m.get("Source", "") for m in info.get("Mounts", [])
                            if m.get("Destination") == PROJECT_DIR), "")
    if WIN_PATH.match(src):
        src = src.replace("\\", "/")      # Docker Desktop on Windows: c:\x\y -> c:/x/y
    return src.rstrip("/") or ""


def health(url: str, deadline: float | None = None) -> dict:
    timeout = 10 if deadline is None else min(10, deadline - time.monotonic())
    if timeout <= 0:
        return {}
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            data = json.load(r)
            return data if isinstance(data, dict) else {}
    except (OSError, HTTPException, ValueError):
        return {}


def backend_version(deadline: float | None = None) -> str | None:
    data = health(HEALTH_URL, deadline)
    version = data.get("version")
    if data.get("status") == "ok" and isinstance(version, str) and parse(version):
        return version
    return None


def voice_ready(deadline: float | None = None) -> bool:
    return "voice" not in SERVICES or health(VOICE_HEALTH_URL, deadline).get("ok") is True


def image_version(project: str) -> str | None:
    """The OCI label can identify an older image while the backend is down. Only /health confirms readiness."""
    p = run("docker", "ps", "-q", "--filter", f"label=com.docker.compose.project={project}",
            "--filter", "label=com.docker.compose.service=backend", timeout=30)
    cid = p.stdout.split()[0] if p.returncode == 0 and p.stdout.split() else ""
    if cid:
        p = run("docker", "inspect", "-f", '{{index .Config.Labels "org.opencontainers.image.version"}}', cid,
                timeout=30)
        v = p.stdout.strip()
        if p.returncode == 0 and parse(v):
            return v
    return None


def compose(project: str, host_dir: str, *args: str) -> subprocess.CompletedProcess:
    env = {**os.environ, "ZHUZHYK_HOST_DIR": host_dir}
    return run("docker", "compose", "-p", project, "--project-directory", PROJECT_DIR,
               "-f", f"{PROJECT_DIR}/docker-compose.yml", *args, env=env)


def update(project: str, host_dir: str, version: str) -> bool:
    log(f"updating {', '.join(SERVICES)} to {version}: pulling images…")
    p = compose(project, host_dir, "pull", "--quiet", *SERVICES)
    if p.returncode != 0:
        log(f"pull failed (will retry next time): {p.stderr.strip()[-800:]}")
        return False
    p = compose(project, host_dir, "up", "-d", "--no-build", "--no-deps", *SERVICES)
    if p.returncode != 0:
        log(f"recreate failed: {p.stderr.strip()[-800:]}")
        return False
    deadline = time.monotonic() + READY_TIMEOUT
    current = None
    while time.monotonic() < deadline:
        current = backend_version(deadline)
        if current == version and voice_ready(deadline) and time.monotonic() <= deadline:
            log(f"done: Zhuzhyk {version} is running")
            return True
        time.sleep(max(0, min(5, deadline - time.monotonic())))
    reason = "voice is not ready" if current == version else f"backend did not confirm {version}"
    log(f"update unconfirmed: {reason} (check: docker compose logs {' '.join(SERVICES)})")
    return False


def main() -> None:
    log(f"Zhuzhyk updater: repo {REPO}, {'once at start' if ONCE else f'every {INTERVAL // 60} min'}, services {SERVICES}, "
        f"auto-update {'ON' if ENABLED else 'OFF'}")
    if not ENABLED:
        log("AUTO_UPDATE=false: nothing to do (sleeping)")
        while True:
            time.sleep(86400)
    if TAG != "latest":
        log(f"ZHUZHYK_TAG={TAG} pins a version: automatic updates are off (sleeping)")
        while True:
            time.sleep(86400)
    if not os.path.isfile(f"{PROJECT_DIR}/docker-compose.yml"):
        log(f"{PROJECT_DIR}/docker-compose.yml not found: mount the project folder at {PROJECT_DIR}")
        sys.exit(1)

    info = self_info()
    project = (info.get("Config", {}).get("Labels") or {}).get("com.docker.compose.project") \
        or os.environ.get("COMPOSE_PROJECT_NAME", "")
    host_dir = host_project_dir(info)
    if not project or not host_dir:
        log("cannot find this compose project or its folder on the host (is /var/run/docker.sock mounted?)")
        sys.exit(1)
    log(f"compose project '{project}', host folder {host_dir}")

    time.sleep(int(os.environ.get("UPDATE_FIRST_DELAY_S", "90")))   # let the stack settle after a start
    failures = tries = 0
    while True:
        tries += 1
        settled = False
        latest, wait = latest_release()
        if latest and parse(latest):
            live = backend_version()
            current = live or image_version(project)
            if not current:
                log(f"latest {latest}; running version unknown (backend down or a local build): not touching it")
            elif parse(latest) > parse(current):
                try:
                    ok = update(project, host_dir, latest)
                except Exception as e:  # noqa: BLE001 - a hung pull or a docker hiccup: retry later
                    log(f"update failed: {e}")
                    ok = False
                if ok:
                    failures = 0
                    settled = True
                else:
                    failures += 1
                    wait = min(INTERVAL, 300 * 2 ** min(failures, 3))
            elif not live or not voice_ready():
                log(f"version {current} found, waiting for service health")
            else:
                log(f"up to date ({current}; latest release {latest})")
                settled = True
        if ONCE and (settled or tries >= ONCE_TRIES):
            result = "checked at start" if settled else f"unconfirmed after {tries} attempts"
            log(f"{result}; the next check is at the next start")
            while True:
                time.sleep(86400)
        time.sleep(wait)


if __name__ == "__main__":
    main()
