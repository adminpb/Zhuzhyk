"""Draws the dance sheets into the app: python tools/dance/render.py [chrome.exe]. Needed again only when he changes his looks."""
import http.server
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "android/app/src/main/res/drawable-nodpi"
CHROME = sys.argv[1] if len(sys.argv) > 1 else shutil.which("chrome") or r"C:\Program Files\Google\Chrome\Application\chrome.exe"
saved = threading.Event()


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}

    def __init__(self, *a):
        super().__init__(*a, directory=str(ROOT))

    def do_GET(self):
        if self.path.startswith(("/frontend/", "/tools/dance/")) and ".." not in self.path:
            super().do_GET()
        else:
            self.send_error(404)

    def do_PUT(self):
        m = re.fullmatch(r"/save/(dance_\w+\.webp)", self.path)
        if m:
            OUT.mkdir(parents=True, exist_ok=True)
            data = self.rfile.read(int(self.headers["Content-Length"]))
            (OUT / m[1]).write_bytes(data)
            print(m[1], len(data) // 1024, "KB")
        self.send_response(204 if m else 404)
        self.end_headers()
        saved.set()

    def log_message(self, *a):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
for q in ("festive", "plain"):
    saved.clear()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
        p = subprocess.Popen([CHROME, "--headless=new", f"--user-data-dir={profile}", "--enable-logging=stderr", "--no-first-run",
                              f"http://127.0.0.1:{server.server_port}/tools/dance/index.html?{q}"],
                             stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace")
        threading.Thread(target=lambda: [print(s.strip()[:300]) for s in p.stderr if "CONSOLE" in s], daemon=True).start()
        ok = saved.wait(50)
        p.kill(); p.wait()
    if not ok:
        sys.exit(f"{q}: no sheet")
