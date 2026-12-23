import os

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.page import Page

TOKEN = "test-token-0123456789"


def test_a_new_page_is_noticed_once_it_settles(tmp_path):
    (tmp_path / "src").mkdir()
    f = tmp_path / "src" / "main.js"
    f.write_text("1")
    p = Page(tmp_path)
    assert not p.check() and p.version          # the first look only learns it
    first = p.version
    f.write_text("22")
    assert not p.check() and p.version == first   # just changed: maybe still being written
    assert p.check() and p.version != first
    assert not p.check()
    os.utime(f, (1, 1))                         # touched, the same content: the same page
    assert not p.check() and not p.check()


def test_the_tv_is_told_its_page(tmp_path):
    (tmp_path / "index.html").write_text("<p>hi")
    app = create_app(Settings(zhuzhyk_token=TOKEN, frontend_dir=str(tmp_path)))
    with TestClient(app) as c, c.websocket_connect(f"/ws?token={TOKEN}") as ws:
        ready = ws.receive_json()
        assert ready["type"] == "session.ready" and ready["payload"]["page"] == app.state.page.version != ""


def test_no_frontend_no_version():
    p = Page(None)
    assert not p.check() and p.version == ""
