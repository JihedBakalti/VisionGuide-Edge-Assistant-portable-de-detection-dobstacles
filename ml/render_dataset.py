"""Rend le jeu de données avec le monde 3D (mêmes caméra, sonar et vérité terrain que la démo).

    python ml/render_dataset.py                 # tout le jeu (train / val / test / building)
    python ml/render_dataset.py --quick         # petit jeu pour vérifier la chaîne

Plusieurs navigateurs sans fenêtre rendent en parallèle, chacun avec sa graine : les scènes de
train, val et test sont disjointes, et le bâtiment de démonstration n'est jamais vu à l'entraînement.
"""
from __future__ import annotations

import argparse
import functools
import http.server
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "web" / "dist"
OUT = ROOT / "data"
RECORD = 64 * 64 + 8
STALL = 90            # secondes sans image avant de relancer un navigateur bloqué

BROWSERS = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "google-chrome", "chromium", "chromium-browser",
]


class Receiver(http.server.SimpleHTTPRequestHandler):
    chunks: dict[tuple[str, int], list[bytes]] = {}
    finished: dict[tuple[str, int], str] = {}
    seen: dict[tuple[str, int], float] = {}      # dernière nouvelle de chaque lot
    lock = threading.Lock()

    def do_POST(self) -> None:  # noqa: N802 (nom imposé par http.server)
        url = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(url.query).items()}
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        key = (q["split"], int(q["seed"]))
        with self.lock:
            self.seen[key] = time.time()
            if url.path == "/chunk":
                self.chunks.setdefault(key, []).append(body)
            elif url.path == "/done":
                self.finished[key] = f"{q['n']} images, {q.get('gpu', '?')}"
            elif url.path == "/fail":
                self.finished[key] = "ERREUR " + q["m"]
        self.send_response(204)
        self.end_headers()

    def log_message(self, *args) -> None:
        pass


def find_browser() -> str:
    for b in BROWSERS:
        if Path(b).exists() or shutil.which(b):
            return b
    raise SystemExit("Chrome ou Edge est nécessaire pour rendre le jeu de données.")


def render(jobs: list[tuple[str, int, int]], parallel: int, timeout: float) -> None:
    if not (DIST / "datagen.html").exists():
        raise SystemExit("web/dist absent : lancer « npm run build » dans web/.")
    # copie : l'interface peut être recompilée pendant un long rendu
    pages = tempfile.mkdtemp(prefix="vg_pages_")
    shutil.copytree(DIST, pages, dirs_exist_ok=True)
    handler = functools.partial(Receiver, directory=pages)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser, pending, running, retries = find_browser(), list(jobs), {}, {}
    t0 = time.time()
    try:
        while pending or running:
            while pending and len(running) < parallel:
                split, seed, n = pending.pop(0)
                profile = tempfile.mkdtemp(prefix="vg_render_")
                cmd = [browser, "--headless=new", "--use-angle=d3d11", "--no-first-run", "--mute-audio", "--disable-extensions",
                       "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--force_high_performance_gpu",
                       f"--user-data-dir={profile}", f"http://127.0.0.1:{port}/datagen.html?split={split}&seed={seed}&n={n}"]
                running[(split, seed)] = (subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL), profile)
                Receiver.seen[(split, seed)] = time.time()
            time.sleep(0.2)
            for key in [k for k in running if k in Receiver.finished]:
                proc, profile = running.pop(key)
                proc.terminate()
                proc.wait(10)
                shutil.rmtree(profile, ignore_errors=True)
                print(f"[{time.time() - t0:5.0f} s] {key[0]:9s} graine {key[1]:3d} : {Receiver.finished[key]}", flush=True)
                if Receiver.finished[key].startswith("ERREUR"):
                    raise SystemExit(1)
            # le pilote graphique bloque parfois un navigateur : même graine, donc mêmes images au second essai
            for key in [k for k in running if time.time() - Receiver.seen[k] > STALL]:
                proc, profile = running.pop(key)
                proc.kill()
                proc.wait(10)
                shutil.rmtree(profile, ignore_errors=True)
                Receiver.chunks.pop(key, None)
                retries[key] = retries.get(key, 0) + 1
                if retries[key] > 3:
                    raise SystemExit(f"{key} : navigateur bloqué quatre fois de suite")
                print(f"[{time.time() - t0:5.0f} s] {key[0]:9s} graine {key[1]:3d} : navigateur bloqué, relancé", flush=True)
                pending.insert(0, next(j for j in jobs if j[:2] == key))
            if time.time() - t0 > timeout:
                raise SystemExit(f"délai dépassé, encore en cours : {list(running)}")
    finally:
        for proc, profile in running.values():
            proc.terminate()
        server.shutdown()
        shutil.rmtree(pages, ignore_errors=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true")
    ap.add_argument("--parallel", type=int, default=4)
    ap.add_argument("--timeout", type=float, default=1800)
    a = ap.parse_args()
    k = 0.03 if a.quick else 1.0
    n = lambda v: max(100, int(v * k))  # noqa: E731
    jobs = [("train", s, n(6000)) for s in range(1, 17)]
    jobs += [("val", 101, n(3000)), ("test", 201, n(4000)), ("building", 301, n(4000))]
    render(jobs, a.parallel, a.timeout)
    OUT.mkdir(exist_ok=True)
    for split in ("train", "val", "test", "building"):
        raw = b"".join(b"".join(c) for (s, _), c in sorted(Receiver.chunks.items()) if s == split)
        rec = np.frombuffer(raw, np.uint8).reshape(-1, RECORD)
        meta = rec[:, 4096:]
        np.savez_compressed(
            OUT / f"{split}{'_quick' if a.quick else ''}.npz",
            x=rec[:, :4096].reshape(-1, 64, 64), y=meta[:, 0], alt=meta[:, 1], ambiguous=meta[:, 2], fault=meta[:, 3],
            dist_cm=(meta[:, 4].astype(np.uint16) | (meta[:, 5].astype(np.uint16) << 8)) / 10.0,
            scene=meta[:, 6].astype(np.uint16) | (meta[:, 7].astype(np.uint16) << 8))
        print(f"{split:9s} {len(rec):6d} images  par classe {np.bincount(meta[:, 0], minlength=5).tolist()}  "
              f"zones de transition {meta[:, 2].mean():.1%}")


if __name__ == "__main__":
    main()
