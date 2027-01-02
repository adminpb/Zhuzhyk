import asyncio

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.updates import Updates
from app.version import APP_VERSION, parse, version_code

TOKEN = "test-token-0123456789"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
SHA = "ab" * 32


def release(tag="v9.8.7", digest=True, apk_name=None):
    name = apk_name or f"zhuzhyk-{tag.lstrip('v')}.apk"
    apk = {"name": name, "size": 7_000_000,
           "browser_download_url": f"https://github.com/o/r/releases/download/{tag}/{name}"}
    if digest:
        apk["digest"] = f"sha256:{SHA}"
    return {"tag_name": tag, "body": "notes", "published_at": "2026-12-17T10:00:00Z", "html_url": "https://x",
            "assets": [apk, {"name": "SHA256SUMS", "size": 100,
                             "browser_download_url": f"https://github.com/o/r/releases/download/{tag}/SHA256SUMS"}]}


def make(handler, **kw):
    calls = []

    def wrapped(request: httpx.Request):
        calls.append(request)
        return handler(request)

    s = Settings(zhuzhyk_token=TOKEN, update_repo="o/r", **kw)
    return Updates(s, client=httpx.AsyncClient(transport=httpx.MockTransport(wrapped))), calls


def test_version_helpers():
    assert parse("v1.2.3") == (1, 2, 3)
    assert parse("nope") is None
    assert version_code("1.2.3") == 10203
    assert version_code("1.0.0") == 10000
    assert parse(APP_VERSION) is not None


def test_latest_release_with_digest():
    u, calls = make(lambda r: httpx.Response(200, json=release(), headers={"etag": '"e1"'}))
    r = asyncio.run(u.latest())
    assert r["version"] == "9.8.7" and r["versionCode"] == 90807
    assert r["sha256"] == SHA and r["apk_url"].endswith("zhuzhyk-9.8.7.apk")
    assert r["current"] == APP_VERSION
    assert len(calls) == 1 and calls[0].url.path == "/repos/o/r/releases/latest"
    asyncio.run(u.latest())   # cached: no second request
    assert len(calls) == 1


def test_sha_from_sums_when_no_digest():
    def handler(r):
        if r.url.path.endswith("SHA256SUMS"):
            return httpx.Response(200, text=f"{SHA}  zhuzhyk-9.8.7.apk\n{'cd' * 32}  other.apk\n")
        return httpx.Response(200, json=release(digest=False))

    u, _ = make(handler)
    assert asyncio.run(u.latest())["sha256"] == SHA


def test_unverifiable_apk_is_not_offered():
    u, _ = make(lambda r: httpx.Response(404) if r.url.path.endswith("SHA256SUMS")
                else httpx.Response(200, json=release(digest=False)))
    r = asyncio.run(u.latest())
    assert r["apk_url"] is None


def test_offline_reports_current_and_keeps_last_good():
    state = {"fail": True}

    def handler(r):
        if state["fail"]:
            raise httpx.ConnectError("offline")
        return httpx.Response(200, json=release(), headers={"etag": '"e1"'})

    now = [1000.0]
    s = Settings(zhuzhyk_token=TOKEN, update_repo="o/r")
    u = Updates(s, client=httpx.AsyncClient(transport=httpx.MockTransport(handler)), clock=lambda: now[0])
    r = asyncio.run(u.latest())
    assert r["version"] == APP_VERSION and r["apk_url"] is None
    state["fail"] = False
    now[0] += 3600
    assert asyncio.run(u.latest())["version"] == "9.8.7"
    state["fail"] = True
    now[0] += 3600
    assert asyncio.run(u.latest())["version"] == "9.8.7"   # the last good answer stays


def test_etag_304_keeps_release():
    seen = []

    def handler(r):
        seen.append(r.headers.get("if-none-match"))
        return httpx.Response(304) if len(seen) > 1 else httpx.Response(200, json=release(), headers={"etag": '"e1"'})

    now = [0.0]
    s = Settings(zhuzhyk_token=TOKEN, update_repo="o/r")
    u = Updates(s, client=httpx.AsyncClient(transport=httpx.MockTransport(handler)), clock=lambda: now[0])
    asyncio.run(u.latest())
    now[0] += 7200
    assert asyncio.run(u.latest())["version"] == "9.8.7"
    assert seen == [None, '"e1"']


def test_disabled_never_calls_github():
    u, calls = make(lambda r: httpx.Response(200, json=release()), auto_update=False)
    r = asyncio.run(u.latest())
    assert r["version"] == APP_VERSION and not r["enabled"] and calls == []


def test_endpoints():
    u, _ = make(lambda r: httpx.Response(200, json=release()))
    app = create_app(Settings(zhuzhyk_token=TOKEN, serve_frontend=False), updates=u)
    with TestClient(app) as c:
        assert c.get("/health").json()["version"] == APP_VERSION
        assert c.get("/api/version").json() == {"version": APP_VERSION, "versionCode": version_code(APP_VERSION)}
        assert c.get("/api/update").status_code == 401
        assert c.get("/api/update", headers=AUTH).json()["versionCode"] == 90807


def test_refresh_is_shared_and_throttled():
    now = [0]
    u, calls = make(lambda r: httpx.Response(200, json=release()))
    u.clock = lambda: now[0]

    async def burst():
        await u.latest()
        now[0] = 89
        await u.latest(refresh=True)
        assert len(calls) == 1
        now[0] = 91
        await u.latest()
        assert len(calls) == 1
        await asyncio.gather(*(u.latest(refresh=True) for _ in range(8)))
        assert len(calls) == 2

    asyncio.run(burst())


def test_manual_refresh_honors_rate_limit_and_labels_stale_data():
    now = [0]
    u, calls = make(lambda r: httpx.Response(429, headers={"x-ratelimit-reset": "2000"})
                    if now[0] else httpx.Response(200, json=release()))
    u.clock = lambda: now[0]
    assert asyncio.run(u.latest())["status"] == "ok"
    now[0] = 100
    assert asyncio.run(u.latest(refresh=True))["status"] == "rate_limited"
    now[0] = 1900
    r = asyncio.run(u.latest(refresh=True))
    assert r["version"] == "9.8.7" and r["status"] == "rate_limited" and len(calls) == 2
    now[0] = 2001
    asyncio.run(u.latest())
    assert len(calls) == 3


def test_check_does_not_pretend_to_be_current_on_failure():
    u, _ = make(lambda r: httpx.Response(503))
    assert asyncio.run(u.latest())["status"] == "unavailable"
    assert "Не вдалося" in asyncio.run(u.spoken_status())
    u, calls = make(lambda r: httpx.Response(200), auto_update=False)
    assert asyncio.run(u.latest(refresh=True))["status"] == "disabled" and not calls


def test_old_tv_and_browser_get_local_spoken_guidance():
    u, calls = make(lambda r: httpx.Response(200, json=release()))
    app = create_app(Settings(zhuzhyk_token=TOKEN, serve_frontend=False), updates=u)
    with TestClient(app) as c:
        assert c.get("/api/update?refresh=true").status_code == 401
        r = c.post("/api/chat", headers=AUTH, json={"text": "Жужику, яка в тебе версія?"})
        assert APP_VERSION in r.json()["reply"]["text"] and not calls
        r = c.post("/api/chat", headers=AUTH, json={"text": "Жужику, оновись!"})
        reply = r.json()["reply"]
        assert "9.8.7" in reply["text"] and "перезапусти" in reply["text"] and reply["command"] == "none"
        assert len(calls) == 1


def test_only_whole_update_requests():
    from app.updates import update_intent
    assert update_intent("Жужику, перевір оновлення, будь ласка.") == "check"
    assert update_intent("Оновися!") == "check"
    assert update_intent("Не оновлюйся") is None
    assert update_intent("Онови список покупок") is None
    assert update_intent("Оновись з https://example.org") is None
