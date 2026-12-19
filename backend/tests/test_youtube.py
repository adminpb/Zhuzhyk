import pytest
from fastapi.testclient import TestClient

from app import youtube
from app.config import Settings
from app.contract import AssistantReply, reply_json_schema
from app.main import create_app

TOKEN = "test-token-0123456789"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


class MediaBrain:
    def __init__(self, command, query):
        self.command, self.query = command, query

    async def reply(self, history, user_text, language, who=None, situation=""):
        return AssistantReply(text="Вмикаю!", command=self.command, media_query=self.query)


def _chat(brain, text="увімкни Лунтика"):
    app = create_app(Settings(shushyk_token=TOKEN, serve_frontend=False), brain=brain)
    with TestClient(app) as c:
        return c.post("/api/chat", json={"text": text}, headers=AUTH).json()["reply"]


def test_youtube_reply_carries_the_found_video(monkeypatch):
    async def found(q):
        return {"video_id": "dQw4w9WgXcQ", "title": "Лунтик", "channel": "x", "query": q}
    monkeypatch.setattr(youtube, "find", found)
    r = _chat(MediaBrain("youtube", "Лунтик мультфільм"))
    assert r["command"] == "youtube"
    assert r["media"] == {"video_id": "dQw4w9WgXcQ", "title": "Лунтик", "channel": "x", "query": "Лунтик мультфільм"}


def test_youtube_without_a_query_is_dropped():
    r = _chat(MediaBrain("youtube", ""))
    assert r["command"] == "none" and r["media"] == {} and r["text"] == "Вмикаю!"


def test_media_controls_pass_through_untouched():
    r = _chat(MediaBrain("media_pause", ""), "Жужику, пауза")
    assert r["command"] == "media_pause" and r["media"] == {}


@pytest.mark.asyncio
async def test_find_falls_back_to_search_when_the_lookup_fails(monkeypatch):
    def boom(q):
        raise RuntimeError("no network")
    monkeypatch.setattr(youtube, "_search", boom)
    assert await youtube.find("  Океан  Ельзи ") == {"query": "Океан Ельзи"}
    assert await youtube.find("") == {}


def test_schema_asks_the_model_for_media_query_but_not_media():
    props = reply_json_schema()["properties"]
    assert "media_query" in props and "media" not in props
    assert "youtube" in props["command"]["enum"]
