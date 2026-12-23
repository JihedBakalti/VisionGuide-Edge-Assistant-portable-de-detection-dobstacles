"""S5 : prépare les images réelles collectées avec la webcam et mesure le modèle dessus.

    python ml/real_data.py --test etudiant6        # la personne « etudiant6 » est réservée au test

Les images viennent de data/real/<classe>/<personne>__<lieu>__<distance>__<horodatage>.png (bouton
« Enregistrer l'image » de l'interface). Une personne entière est mise de côté : la mesure dit donc
ce que vaut le modèle chez quelqu'un qu'il n'a jamais vu. Ensuite : python ml/train.py --real
"""
from __future__ import annotations

import argparse
import json
import sys

import numpy as np
from PIL import Image

from common import ARTIFACTS, CLASSES, DATA, quantize_distance
from int8_engine import ModelQ, gateway_16

MINIMUM = 200          # images par classe demandées par le cahier des charges


def read() -> dict[str, np.ndarray]:
    x, y, who, dist = [], [], [], []
    for k in range(len(CLASSES)):
        for p in sorted((DATA / "real" / str(k)).glob("*.png")):
            person, _, cm, _ = p.stem.split("__")
            x.append(np.asarray(Image.open(p).convert("L"), np.uint8))
            y.append(k), who.append(person), dist.append(float(cm))
    if not x:
        raise SystemExit("Aucune image dans data/real : ouvrir l'interface, source « Webcam », puis « Enregistrer l'image ».")
    return {"x": np.stack(x), "y": np.array(y), "who": np.array(who), "dist_cm": np.array(dist)}


def save(name: str, d: dict[str, np.ndarray], keep: np.ndarray) -> None:
    n = int(keep.sum())
    np.savez_compressed(DATA / f"{name}.npz", x=d["x"][keep], y=d["y"][keep], alt=d["y"][keep], ambiguous=np.zeros(n, np.uint8),
                        fault=np.zeros(n, np.uint8), dist_cm=d["dist_cm"][keep], scene=np.zeros(n, np.uint16))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--test", required=True, help="personne réservée au test")
    a = ap.parse_args()
    d = read()
    test = d["who"] == a.test
    if not test.any() or test.all():
        sys.exit(f"Personnes présentes : {', '.join(sorted(set(d['who'].tolist())))}. Il en faut au moins deux, dont « {a.test} ».")
    count = np.bincount(d["y"], minlength=5)
    for c, n in zip(CLASSES, count):
        print(f"{c:18s} {n:5d} images{'' if n >= MINIMUM else f'   il en manque {MINIMUM - n}'}")
    save("real_train", d, ~test)
    save("real_test", d, test)

    m = ModelQ.load(ARTIFACTS / "model_int8.npz")
    got = m.infer(gateway_16(d["x"][test], m.size), quantize_distance(d["dist_cm"][test])).argmax(1)
    want, cm = d["y"][test], np.zeros((5, 5), int)
    np.add.at(cm, (want, got), 1)
    acc = float((got == want).mean()) * 100
    print(f"\n{m.version} sur {a.test} ({int(test.sum())} images réelles) : {acc:.1f} %   (objectif O1 : 85 %)\n{cm}")
    (ARTIFACTS / "real_metrics.json").write_text(json.dumps({"model": m.version, "person": a.test, "images": int(test.sum()), "accuracy": round(acc, 2), "confusion": cm.tolist()}, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
