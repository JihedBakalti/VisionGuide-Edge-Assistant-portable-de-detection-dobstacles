"""Prépare les données du montage : l'image qui voyage, ce que le réseau en fait vraiment, les alertes du passage.

    python video/preparer.py     ->  video/build/donnees.js   (après tourner.py, choix.json et captures.mjs)
"""
from __future__ import annotations

import base64
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "ml"))
sys.path.insert(0, str(HERE.parent / "tools"))
from demo_video import ffmpeg  # noqa: E402
from int8_engine import ModelQ, gateway_16  # noqa: E402

# [instant dans la scène, instant dans la prise, cadre x, y, largeur (sur 1920)] : le montage accélère les attentes, jamais les gestes
PLEIN = [0, 0, 1920]
REGIE = {
    "accueil": [[0, 0.3, *PLEIN], [5, 5.3, *PLEIN]],
    "sources": [[0, 1.0, *PLEIN], [0.4, 1.48, *PLEIN], [1.0, 2.3, *PLEIN], [1.8, 4.15, *PLEIN], [3.7, 6.2, *PLEIN]],
    "liaison": [[0, 2.4, *PLEIN], [0.8, 3.2, *PLEIN], [1.6, 4.0, 844, 190, 1076], [3.4, 5.8, 844, 190, 1076]],
    "fil": [[0, 1.0, *PLEIN], [0.5, 1.5, 0, 250, 1420], [1.5, 3.1, 0, 384, 1204], [2.6, 5.3, 0, 384, 1204], [4.6, 7.6, 0, 384, 1204], [6.2, 8.9, 0, 384, 1204]],
    "code": [[0, 1.0, *PLEIN], [0.9, 2.3, 960, 320, 960], [1.8, 3.8, 960, 320, 960], [2.9, 5.3, 960, 320, 960], [4.2, 11.75, 960, 320, 960], [5.0, 12.6, 960, 320, 960], [5.7, 13.3, 960, 540, 960], [7, 14.5, 960, 540, 960]],
    "modele": [[0, 0.3, *PLEIN], [1.0, 1.3, *PLEIN], [1.8, 2.1, 480, 210, 1440], [4.4, 4.7, 480, 210, 1440]],
    "mesures": [[0, 2.4, *PLEIN], [0.7, 3.0, *PLEIN], [1.5, 3.7, 480, 200, 1440], [5, 5.7, 480, 200, 1440]],
}
CAPTURES = ["accueil", "sources", "liaison", "fil", "code", "modele", "mesures"]


def frames(name: str) -> int:
    """Onglet filmé -> 60 images par seconde exactement."""
    src, out = HERE / f"captures/{name}.webm", HERE / f"plans/ui_{name}"
    if not src.exists():
        return 0
    if not out.exists() or src.stat().st_mtime > out.stat().st_mtime:
        shutil.rmtree(out, ignore_errors=True)
        out.mkdir(parents=True)
        subprocess.run([ffmpeg(), "-y", "-loglevel", "error", "-i", str(src), "-vf", "fps=60:start_time=0,scale=in_color_matrix=bt709:in_range=tv:out_color_matrix=bt601:out_range=pc,format=yuvj444p", "-q:v", "2", str(out / "%04d.jpg")], check=True)
    return len(list(out.glob("*.jpg")))


def token() -> dict:
    px = np.array(json.loads((HERE / "plans/oeil.json").read_text())["px64"], np.uint8)
    small, m = gateway_16(px)[0] if gateway_16(px).ndim == 3 else gateway_16(px), ModelQ.load(HERE.parent / "ml/artifacts/model_int8.npz")
    log = json.loads((HERE / "plans/parcours.json").read_text(encoding="utf-8"))
    dist = json.loads((HERE / "plans/choix.json").read_text())["distance"]
    out, maps, hidden = m.infer(small[None], np.array([dist]), trace=True)
    z = out[0].astype(float) * m.out_scale
    p = np.exp(z - z.max())
    p /= p.sum()
    x = int(np.bitwise_xor.reduce(small.ravel()))
    return {"px64": px.ravel().tolist(), "px16": small.ravel().tolist(), "xor": x, "probs": p.round(4).tolist(), "hidden": hidden[0].tolist(),
            "maps": [{"n": a.shape[3], "s": a.shape[1], "v": a[0].transpose(2, 0, 1).ravel().tolist()} for a in maps], "run": len(log["reponses"])}


def main() -> None:
    d: dict = {"clips": {}, "ui": {}}
    for f in sorted((HERE / "plans").glob("*.json")):
        j = json.loads(f.read_text(encoding="utf-8"))
        if "n" in j and "fps" in j:
            d["clips"][f.stem] = {k: v for k, v in j.items() if k != "px64"}
    for c in CAPTURES:
        marks = HERE / f"captures/{c}.json"
        d["ui"][c] = {"n": frames(c), "marks": json.loads(marks.read_text()) if marks.exists() else []}
    d["image"] = token()
    d["temps"], d["regie"] = json.loads((HERE / "temps.json").read_text(encoding="utf-8")), REGIE
    brand, dom = HERE.parent / "web/src/brand", (HERE.parent / "web/src/ui/dom.ts").read_text(encoding="utf-8")
    d["signes"] = re.findall(r"^  '(M[^']+)',", dom[dom.index("const SIGNS"):], re.M)[:5]
    plein = (brand / "visionguide-full.svg").read_text(encoding="utf-8")
    marque, nom, devise = re.findall(r'<path d="([^"]+)"', plein)
    bouts = [f'<path fill="currentColor" d="M{x}"/>' for x in marque.split("M")[1:]]
    svg = lambda box, inner: f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}"><g fill="currentColor" fill-rule="evenodd">{inner}</g></svg>'  # noqa: E731
    d["logos"] = {"marque": svg("0 0 200 200", "".join(bouts) + '<circle cx="99" cy="87" r="21.5" fill="#FFC400"/>'), "nom": svg("0 0 977 200", f'<path d="{nom}"/>'), "devise": svg("0 0 977 200", f'<path d="{devise}"/>'),
                  "intercon": (brand / "intercon-compact.svg").read_text(encoding="utf-8"),
                  "morceaux": ["M" + x for x in "".join(re.findall(r' d="([^"]+)"', (brand / "intercon-compact.svg").read_text(encoding="utf-8"))).split("M")[1:]]}      # anneau (deux traits), canne, point, puis les lettres
    log, alerte = json.loads((HERE / "plans/parcours.json").read_text(encoding="utf-8")), json.loads((HERE / "plans/choix.json").read_text())["alertes"]["couvert"]
    d["couvert"] = [[round(t - alerte + 1.25, 3), list(base64.b64decode(px))] for t, _, px in log["px"] if alerte - 1.6 < t < alerte + 1.8]
    ino = (HERE.parent / "firmware/visionguide/visionguide.ino").read_text(encoding="utf-8")
    d["motifs"] = [[int(a), [int(x) for x in b.split(",")]] for a, b in re.findall(r"\{(\d+), \{([\d, ]+)\}\}", ino)]
    (HERE / "build/donnees.js").write_text("window.D = " + json.dumps(d, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8", newline="\n")
    print("clips", {k: v["n"] for k, v in d["clips"].items()}, "\nui", {k: v["n"] for k, v in d["ui"].items()}, "\nimage", d["image"]["probs"], [(m["n"], m["s"]) for m in d["image"]["maps"]], "\nmotifs", d["motifs"])


if __name__ == "__main__":
    main()
