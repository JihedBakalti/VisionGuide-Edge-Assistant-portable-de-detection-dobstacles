"""Mesure le vrai binaire ESP32 : Flash, RAM (compilateur Arduino) et cycles d'inférence (code Xtensa exécuté).

    python tools/measure_esp32.py            # met à jour ml/artifacts/esp32_profile.json
    python tools/measure_esp32.py --iss      # seulement les cycles (quelques secondes)
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "ml"), str(ROOT / "tools")]
from int8_engine import ModelQ, gateway_16  # noqa: E402
from xtensa import Machine  # noqa: E402

MHZ = 240
WRAPPER = '#include "model_inference.h"\nvoid vg_run(const int8_t *img, int d, int8_t *out) { vg_infer(img, (int8_t)d, out); }\n'


def toolchain() -> Path | None:
    roots = [Path(os.environ.get("LOCALAPPDATA", "~")).expanduser() / "Arduino15", Path("~/.arduino15").expanduser(), Path("~/Library/Arduino15").expanduser()]
    found = [p for r in roots for p in r.glob("packages/esp32/tools/esp-x32/*/bin")]
    return max(found) if found else None


def arduino_cli() -> str | None:
    bundled = Path(r"C:\Program Files\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe")
    return shutil.which("arduino-cli") or (str(bundled) if bundled.exists() else None)


def cycles(headers: Path, images: np.ndarray, distances: np.ndarray, model: ModelQ | None) -> dict:
    tools = toolchain()
    if tools is None:
        raise SystemExit("Compilateur ESP32 introuvable : installer « esp32 by Espressif » dans l'IDE Arduino.")
    exe = lambda n: str(next(tools.glob(f"xtensa-esp32-elf-{n}*")))  # noqa: E731
    work = Path(tempfile.mkdtemp(prefix="vg_iss_"))      # un dossier par appel : plusieurs mesures peuvent tourner ensemble
    (work / "w.c").write_text(WRAPPER)
    # -Os : l'option de l'IDE Arduino ; le fichier généré demande lui-même mieux pour les boucles de calcul
    subprocess.run([exe("gcc"), "-std=c99", "-Os", "-mlongcalls", "-ffunction-sections", "-fdata-sections", f"-I{headers}", str(work / "w.c"), "-o", str(work / "w.elf"),
                    "-nostartfiles", "-Wl,--gc-sections,-e,vg_run,-u,vg_run"], check=True, capture_output=True, text=True)
    runs, exact = [], 0
    m = Machine(work / "w.elf", exe("objdump"))
    for img, d in zip(images, distances):
        m.write(0x3FFC0000, img.astype(np.uint8).tobytes())
        r = m.call("vg_run", 0x3FFC0000, int(d), 0x3FFC1000)
        got = np.frombuffer(m.read(0x3FFC1000, 5), np.int8)
        if model is not None:
            exact += bool((got == model.infer(img[None], np.array([d]))[0]).all())
        runs.append(r)
    shutil.rmtree(work, ignore_errors=True)
    total = len(runs)
    first, runs = runs[0], runs[1:] or runs          # le premier appel déplie aussi les poids en SRAM
    n = int(np.mean([r["instructions"] for r in runs]))
    c = int(np.mean([r["cycles"] for r in runs]))
    return {"instructions": n, "cycles": c, "inference_us": round(c / MHZ), "inference_us_min": round(n / MHZ), "stack_bytes": max(r["stack"] for r in runs),
            "first_call_us": round(first["cycles"] / MHZ), "xtensa_vs_python": f"{exact}/{total}", "mix": dict(runs[0]["mix"].most_common(8))}


def sizes() -> dict:
    cli = arduino_cli()
    if cli is None:
        raise SystemExit("arduino-cli introuvable.")
    out = ROOT / "build" / "arduino"
    r = subprocess.run([cli, "compile", "--fqbn", "esp32:esp32:esp32", "--jobs", "0", "--warnings", "all", "--build-path", str(out), "--json", str(ROOT / "firmware" / "visionguide")],
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    d = json.loads(r.stdout[r.stdout.index("{"):])
    if r.returncode:
        raise SystemExit("compilation ESP32 impossible :\n" + d.get("compiler_err", r.stderr)[-3000:])
    warn = [w for w in re.findall(r"^.*visionguide.*warning:.*$", d.get("compiler_err", ""), re.M)]
    s = {x["name"]: x for x in d["builder_result"]["executable_sections_size"]}
    return {"flash_bytes": s["text"]["size"], "flash_max": s["text"]["max_size"], "ram_bytes": s["data"]["size"], "ram_max": s["data"]["max_size"], "warnings": warn,
            "platform": d["builder_result"]["build_platform"]["id"] + " " + d["builder_result"]["build_platform"]["version"]}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--iss", action="store_true")
    a = ap.parse_args()
    m = ModelQ.load(ROOT / "ml" / "artifacts" / "model_int8.npz")
    z = np.load(ROOT / "data" / "building.npz")
    img, dist = gateway_16(z["x"][:3], m.size), np.clip(z["dist_cm"][:3] * 127 / 400, 0, 127).astype(int)
    path = ROOT / "ml" / "artifacts" / "esp32_profile.json"
    prof = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    with ThreadPoolExecutor() as ex:
        job = None if a.iss else ex.submit(sizes)
        prof |= cycles(ROOT / "firmware" / "visionguide", img, dist, m)
        if job:
            prof |= job.result()
    prof["model"], prof["mhz"] = m.version, MHZ
    prof["note"] = "cycles : code Xtensa exécuté par tools/xtensa.py (pipeline 7 étages, sans défaut de cache) ; à confirmer par micros() sur la carte"
    path.write_text(json.dumps(prof, indent=1, ensure_ascii=False), encoding="utf-8", newline="\n")
    print(json.dumps(prof, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
