"""Pipeline MLOps en une commande : données -> entraînement -> int8 -> C99 -> mesure ESP32 -> tests.

    python pipeline.py                # réutilise data/ et le professeur s'ils existent
    python pipeline.py --tout         # repart de zéro (rendu des 107 000 images compris)
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def step(name: str, *cmd: str) -> None:
    t0 = time.time()
    print(f"\n=== {name}", flush=True)
    r = subprocess.run([sys.executable, "-X", "utf8", *cmd], cwd=ROOT)
    if r.returncode:
        sys.exit(f"{name} : échec (code {r.returncode}), pipeline arrêté.")
    print(f"--- {name} : {time.time() - t0:.0f} s", flush=True)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--tout", action="store_true", help="refaire aussi le rendu et le professeur")
    ap.add_argument("--real", action="store_true", help="ajouter les images réelles (voir ml/real_data.py)")
    ap.add_argument("--sans-esp32", action="store_true", help="ne pas utiliser arduino-cli")
    a = ap.parse_args()
    if a.tout or not (ROOT / "data" / "train.npz").exists():
        step("Rendu du jeu de données", "ml/render_dataset.py", "--parallel", "5")
    if a.tout or not (ROOT / "ml" / "artifacts" / "teacher.pt").exists():
        step("Professeur", "ml/train_teacher.py")
    step("Élève, quantification, export C99 et vérification", "ml/train.py", *(["--real"] if a.real else []))
    step("Mesure du binaire ESP32", "tools/measure_esp32.py", *(["--iss"] if a.sans_esp32 else []))
    step("Tests", "-m", "pytest", "-q", "tests", "-p", "no:cacheprovider")


if __name__ == "__main__":
    main()
