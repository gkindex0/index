#!/usr/bin/env python3
"""Statische testserver met HTTP Range-ondersteuning (zoals GitHub Pages) en optionele vertraging per request.
    python3 serve.py [--port 8090] [--delay 40] [--dir MAP]   (delay in ms; MAP = map met index.html, standaard ./site)
Logt per request: pad, bereik, bytes. Totalen via GET /__stats (en /__reset)."""
import argparse, os, re, threading, time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

STATS = {"requests": 0, "bytes": 0}
LOCK = threading.Lock()


class H(SimpleHTTPRequestHandler):
    delay = 0.0

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def count(self, n):
        with LOCK:
            STATS["requests"] += 1
            STATS["bytes"] += n

    def do_GET(self):
        if self.path.startswith("/__stats") or self.path.startswith("/__reset"):
            if self.path.startswith("/__reset"):
                with LOCK:
                    STATS.update(requests=0, bytes=0)
            b = (f'{{"requests": {STATS["requests"]}, "bytes": {STATS["bytes"]}}}').encode()
            self.send_response(200); self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
            return
        if self.delay:
            time.sleep(self.delay)
        path = self.translate_path(self.path)
        rng = self.headers.get("Range")
        if not rng or not os.path.isfile(path):
            # gewone GET: tel de grootte mee
            if os.path.isfile(path):
                self.count(os.path.getsize(path))
            return super().do_GET()
        m = re.match(r"bytes=(\d+)-(\d*)", rng)
        size = os.path.getsize(path)
        a = int(m.group(1)); b = int(m.group(2)) if m.group(2) else size - 1
        b = min(b, size - 1)
        with open(path, "rb") as f:
            f.seek(a); data = f.read(b - a + 1)
        self.count(len(data))
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Content-Range", f"bytes {a}-{b}/{size}")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(n)
        if self.path.startswith("/__result"):
            name = re.sub(r"[^\w.-]", "_", self.path.split("?", 1)[-1]) or "result"
            os.makedirs("../results", exist_ok=True)
            open(f"../results/{name}.json", "wb").write(body)
        self.send_response(204); self.end_headers()

    def do_HEAD(self):
        if self.delay:
            time.sleep(self.delay)
        return super().do_HEAD()


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--port", type=int, default=8090); ap.add_argument("--delay", type=float, default=0)
    hier = os.path.dirname(os.path.abspath(__file__))
    ap.add_argument("--dir", default=hier if os.path.exists(os.path.join(hier, "index.html")) else os.path.join(hier, "site"))
    a = ap.parse_args()
    H.delay = a.delay / 1000
    os.chdir(a.dir)
    print(f"Serveer {os.getcwd()} op http://127.0.0.1:{a.port}/  (Ctrl+C stopt)", flush=True)
    ThreadingHTTPServer(("127.0.0.1", a.port), H).serve_forever()
