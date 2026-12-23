"""Lance le laboratoire : python lancer.py  (ou double-clic sur start.bat)."""
from __future__ import annotations

import argparse
import socket
import sys
import threading
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--port", type=int, default=8321)
    ap.add_argument("--sans-navigateur", action="store_true", help="ne pas ouvrir la page automatiquement")
    a = ap.parse_args()
    url = f"http://127.0.0.1:{a.port}"
    with socket.socket() as s:
        busy = s.connect_ex(("127.0.0.1", a.port)) == 0
    if busy:
        print(f"Le laboratoire tourne déjà : {url}")
        if not a.sans_navigateur:
            webbrowser.open(url)
        return
    missing = [n for n, p in {"modèle (python ml/train.py)": ROOT / "ml/artifacts/model_int8.npz", "interface (cd web && npm install && npm run build)": ROOT / "web/dist/index.html"}.items() if not p.exists()]
    if missing:
        raise SystemExit("Il manque : " + ", ".join(missing))
    import uvicorn

    from server.app import app
    print(f"VisionGuide Edge : {url}   (Ctrl+C pour arrêter)")
    if not a.sans_navigateur:
        threading.Timer(1.5, webbrowser.open, (url,)).start()
    uvicorn.run(app, host="127.0.0.1", port=a.port, log_level="warning", ws_max_size=1 << 20)


if __name__ == "__main__":
    main()
