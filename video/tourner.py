"""Tourne les plans 3D du film (video/cinema) dans des navigateurs sans fenêtre, image par image.

    python video/tourner.py                       tous les plans  ->  video/plans/<plan>/0001.jpg... et <plan>.json
    python video/tourner.py bande d5              seulement ceux-là
    python video/tourner.py bande=0,2.5,10.8 d5=1 essais : quelques instants, réunis dans video/build/essais.jpg
"""
from __future__ import annotations

import http.server
import json
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "ml"))
from render_dataset import find_browser  # noqa: E402

PLANS = "bande retour capteurs oeil cable carte alertes d1 d2 d3 d4 d5 d6".split()
MAX = 3


def main() -> None:
    want = [a.partition("=") for a in sys.argv[1:]] or [(p, "", "") for p in PLANS]
    essai = any(t for _, _, t in want)
    web = HERE.parent / "web"
    subprocess.run(["node", str(web / "node_modules/vite/bin/vite.js"), "build", "--config", str(HERE / "cinema/vite.config.ts"), "--logLevel", "warn"], check=True, cwd=web)
    out = Path(tempfile.mkdtemp(prefix="vg_essai_")) if essai else HERE / "plans"
    done: dict[str, threading.Event] = {n: threading.Event() for n, _, _ in want}
    errors, count = [], dict.fromkeys(done, 0)
    for n in done:
        (out / n).mkdir(parents=True, exist_ok=True)
        for old in (out / n).glob("*.jpg"):
            old.unlink()

    class Studio(http.server.SimpleHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def translate_path(self, path: str) -> str:
            p = urlparse(path).path
            return str(HERE / p[1:] if p.startswith("/plans/") else HERE / "build/cinema" / p.lstrip("/"))

        def do_POST(self) -> None:  # noqa: N802
            body, u = self.rfile.read(int(self.headers.get("Content-Length", 0))), urlparse(self.path)
            a = {k: v[0] for k, v in parse_qs(u.query).items()}
            if u.path == "/image":
                (out / a["plan"] / f"{int(a['i']):04d}.jpg").write_bytes(body)
                count[a["plan"]] += 1
            else:
                if u.path == "/fini":
                    (out / f"{a['plan']}.json").write_bytes(body)
                else:
                    errors.append(f"{a.get('plan')} : {body.decode()[:600]}")
                done[a["plan"]].set()
            self.send_response(204)
            self.end_headers()

        def log_message(self, *args) -> None:
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Studio)
    server.handle_error = lambda *a: None
    threading.Thread(target=server.serve_forever, daemon=True).start()
    todo: queue.Queue = queue.Queue()
    for w in want:
        todo.put(w)
    t0 = time.time()

    def work() -> None:
        while True:
            try:
                name, _, times = todo.get_nowait()
            except queue.Empty:
                return
            prof = tempfile.mkdtemp(prefix="vg_cine_")
            p = subprocess.Popen([find_browser(), "--headless=new", "--use-angle=d3d11", "--no-first-run", "--mute-audio", "--disable-extensions", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--force_high_performance_gpu",
                                  f"--user-data-dir={prof}", f"http://127.0.0.1:{server.server_address[1]}/index.html?plan={name}" + (f"&essai={times}" if times else "")], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if not done[name].wait(540):
                errors.append(f"{name} : délai dépassé après {count[name]} images")
            p.terminate()
            p.wait(10)
            shutil.rmtree(prof, ignore_errors=True)
            print(f"{name} : {count[name]} images, {time.time() - t0:.0f} s", flush=True)

    crew = [threading.Thread(target=work) for _ in range(min(MAX, len(want)))]
    [c.start() for c in crew]
    [c.join() for c in crew]
    server.shutdown()
    if errors:
        raise SystemExit("\n".join(errors))
    if essai:
        from PIL import Image, ImageDraw
        shots = [(n, f, t) for n, _, times in want for f, t in zip(sorted((out / n).glob("*.jpg")), (times.split(",") + ["fin"]) if times else [])]
        cols, w, h = 3, 960, 540
        sheet = Image.new("RGB", (cols * w, -(-len(shots) // cols) * h))
        for i, (n, f, t) in enumerate(shots):
            im = Image.open(f).resize((w, h))
            ImageDraw.Draw(im).text((12, 8), f"{n} {t}", fill="white", stroke_width=2, stroke_fill="black", font_size=22)
            sheet.paste(im, (i % cols * w, i // cols * h))
        sheet.save(HERE / "build/essais.jpg", quality=88)
        shutil.rmtree(out, ignore_errors=True)


if __name__ == "__main__":
    main()
