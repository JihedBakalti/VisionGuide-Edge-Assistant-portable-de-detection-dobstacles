"""Vérifie que le C de la carte et Python donnent exactement les mêmes logits.

    python ml/verify_c.py            # toutes les images de test et du bâtiment (8 000)
"""
from __future__ import annotations

import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

from common import ARTIFACTS, ROOT, quantize_distance
from int8_engine import ModelQ, gateway_16

MAIN = r"""
#include <stdio.h>
#include "model_inference.h"
int main(int argc, char **argv) {
  FILE *in = fopen(argv[1], "rb"), *out = fopen(argv[2], "wb");
  int8_t rec[VG_PIXELS + 1], logits[5];
  if (argc < 3 || !in || !out) return 1;
  while (fread(rec, 1, sizeof rec, in) == sizeof rec) { vg_infer(rec, rec[VG_PIXELS], logits); fwrite(logits, 1, 5, out); }
  fclose(in); fclose(out);
  return 0;
}
"""


def run_c(img: np.ndarray, dist: np.ndarray, headers: Path = ROOT / "firmware" / "visionguide") -> np.ndarray:
    with tempfile.TemporaryDirectory() as tmp:
        t = Path(tmp)
        (t / "main.c").write_text(MAIN)
        # -Wconversion et les vérifications de débordement attrapent ce qu'un simple essai laisserait passer
        subprocess.run(["gcc", "-std=c99", "-O2", "-Wall", "-Wextra", "-Werror", "-funsigned-char", f"-I{headers}", str(t / "main.c"), "-o", str(t / "vg.exe"), "-lm"], check=True)
        np.concatenate([img.reshape(len(img), -1), dist.reshape(-1, 1)], 1).astype(np.int8).tofile(t / "in.bin")
        subprocess.run([str(t / "vg.exe"), str(t / "in.bin"), str(t / "out.bin")], check=True)
        return np.fromfile(t / "out.bin", np.int8).reshape(-1, 5)


def verify(m: ModelQ) -> dict:
    img, dist = [], []
    for s in ("test", "building"):
        z = np.load(ROOT / "data" / f"{s}.npz")
        img.append(gateway_16(z["x"], m.size))
        dist.append(quantize_distance(z["dist_cm"]))
    rng = np.random.default_rng(0)                      # bruit pur : pousse les accumulateurs aux extrêmes
    img.append(rng.integers(0, 128, (500, m.size, m.size)).astype(np.uint8))
    img.append(np.repeat(np.array([0, 127], np.uint8), m.size * m.size).reshape(2, m.size, m.size))
    dist += [rng.integers(0, 128, 500), np.array([0, 127])]
    x, d = np.concatenate(img), np.concatenate(dist)
    py, c = m.infer(x, d), run_c(x, d)
    err = np.abs(py.astype(int) - c.astype(int))
    return {"vectors": len(x), "identical": int((err.max(1) == 0).sum()), "max_abs_error": int(err.max())}


if __name__ == "__main__":
    r = verify(ModelQ.load(ARTIFACTS / "model_int8.npz"))
    print(f"C == Python : {r['identical']}/{r['vectors']} vecteurs identiques, erreur max = {r['max_abs_error']}")
    sys.exit(r["max_abs_error"] != 0)
