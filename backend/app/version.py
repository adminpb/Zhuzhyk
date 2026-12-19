"""The one version of Zhuzhyk: the root VERSION file (copied into the Docker image next to app/).

APP_VERSION env wins (handy for tests and odd deployments); otherwise the first VERSION file found walking up
from this module: /srv/backend/VERSION in the image, <repo>/VERSION in a checkout.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

_SEMVER = re.compile(r"^v?(\d+)\.(\d+)\.(\d+)")


def _read_version() -> str:
    env = os.environ.get("APP_VERSION", "").strip()
    if env:
        return env.lstrip("v")
    for parent in Path(__file__).resolve().parents:
        f = parent / "VERSION"
        if f.is_file():
            text = f.read_text(encoding="utf-8").strip()
            if text:
                return text.lstrip("v")
    return "0.0.0"


def parse(version: str) -> tuple[int, int, int] | None:
    """'1.2.3' / 'v1.2.3' / '1.2.3-rc1' -> (1, 2, 3); None when it is not a version at all."""
    m = _SEMVER.match((version or "").strip())
    return (int(m[1]), int(m[2]), int(m[3])) if m else None


def version_code(version: str) -> int:
    """The Android versionCode for a version: major*10000 + minor*100 + patch (same formula as the APK build)."""
    p = parse(version)
    return p[0] * 10000 + p[1] * 100 + p[2] if p else 0


APP_VERSION = _read_version()
APP_VERSION_CODE = version_code(APP_VERSION)
