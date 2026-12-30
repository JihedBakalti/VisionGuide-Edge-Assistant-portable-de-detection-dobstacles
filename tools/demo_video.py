"""Tourne la vidéo de démonstration : ce que voit la caméra de poitrine pendant le parcours guidé.

    python tools/demo_video.py      (après « npm run build » dans web/)

Un navigateur sans fenêtre rend le parcours image par image (web/film.html), ffmpeg l'encode en H.264.
Écrit web/public/demo/parcours.mp4 et parcours.json (distance, bonne réponse et chapitres), copiés dans web/dist.
Dépendance : pip install imageio-ffmpeg (ou ffmpeg dans le PATH).
"""
from __future__ import annotations

import functools
import http.server
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ml"))
from render_dataset import DIST, find_browser  # noqa: E402

OUT = ROOT / "web" / "public" / "demo"


def ffmpeg() -> str:
    if found := shutil.which("ffmpeg"):
        return found
    try:
        import imageio_ffmpeg
    except ImportError:
        raise SystemExit("ffmpeg est nécessaire : pip install imageio-ffmpeg") from None
    return imageio_ffmpeg.get_ffmpeg_exe()


def main() -> None:
    if not (DIST / "film.html").exists():
        raise SystemExit("web/dist absent ou ancien : lancer « npm run build » dans web/.")
    OUT.mkdir(parents=True, exist_ok=True)
    film, end, state = OUT / "parcours.mp4", threading.Event(), {"n": 0, "error": "", "track": None}
    enc = subprocess.Popen(
        [ffmpeg(), "-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", "30", "-i", "-", "-c:v", "libx264", "-preset", "slow", "-crf", "30",
         "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-g", "60", "-movflags", "+faststart", str(film)],
        stdin=subprocess.PIPE)

    class Receiver(http.server.SimpleHTTPRequestHandler):
        protocol_version = "HTTP/1.1"      # une seule connexion pour les 2 000 images

        def do_POST(self) -> None:  # noqa: N802 (nom imposé par http.server)
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            if self.path.startswith("/frame"):      # la page attend la réponse avant l'image suivante : l'ordre est sûr
                enc.stdin.write(body)
                state["n"] += 1
            elif self.path == "/done":
                state["track"] = json.loads(body)
                end.set()
            else:
                state["error"] = body.decode()
                end.set()
            self.send_response(204)
            self.end_headers()

        def log_message(self, *args) -> None:
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Receiver, directory=str(DIST)))
    server.handle_error = lambda *a: None         # Chrome coupe sa connexion en se fermant, c'est normal
    threading.Thread(target=server.serve_forever, daemon=True).start()
    profile, t0 = tempfile.mkdtemp(prefix="vg_film_"), time.time()
    page = subprocess.Popen(
        [find_browser(), "--headless=new", "--use-angle=d3d11", "--no-first-run", "--mute-audio", "--disable-extensions", "--disable-background-timer-throttling",
         "--disable-renderer-backgrounding", "--force_high_performance_gpu", f"--user-data-dir={profile}", f"http://127.0.0.1:{server.server_address[1]}/film.html"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ok = end.wait(600)
    page.terminate()
    page.wait(10)
    enc.stdin.close()
    enc.wait(120)
    server.shutdown()
    shutil.rmtree(profile, ignore_errors=True)
    if not ok or state["error"] or enc.returncode:
        raise SystemExit(f"{state['n']} images reçues. " + (state["error"] or "Tournage interrompu."))
    track = state["track"]
    (OUT / "parcours.json").write_text(json.dumps(track, ensure_ascii=False, separators=(",", ":")), encoding="utf-8", newline="\n")
    shutil.copytree(OUT, DIST / "demo", dirs_exist_ok=True)
    print(f"{film.relative_to(ROOT)} : {state['n']} images, {state['n'] / 30:.0f} s, {film.stat().st_size / 1e6:.1f} Mo, tournée en {time.time() - t0:.0f} s")
    for c in track["chapters"]:
        print(f"  {int(c['t'] // 60)}:{int(c['t'] % 60):02d}  {c['title']}")


if __name__ == "__main__":
    main()
