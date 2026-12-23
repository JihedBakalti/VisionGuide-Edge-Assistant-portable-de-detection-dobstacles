"""Pipeline complet : professeur -> élève -> QAT int8 -> C99 -> vérification C == Python -> bilan.

    python ml/train.py [--arch v2-l] [--version nom] [--real]
Le professeur est réutilisé s'il existe déjà (ml/artifacts/teacher.pt).
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time

import numpy as np
import torch

from common import ARCHS, ARTIFACTS, AUTRE, CLASSES, SEED, Split, Student, Teacher, fit, gateway, load, predict, score
from export_c import write
from int8_engine import ModelQ, gateway_16
from qat import QATStudent
from verify_c import verify

GATE = 0.75


def evaluate(m: ModelQ, s: Split) -> dict:
    """Mesures sur le moteur entier, donc exactement ce que la carte répondra."""
    x, d, y, alt, amb = (t.cpu().numpy() for t in (s.x, s.d, s.y, s.alt, s.ambiguous))
    logits = m.infer(gateway_16(x, m.size), d)
    raw, conf = logits.argmax(1), m.confidence(logits)
    gated = np.where(conf >= GATE, raw, AUTRE)
    cm = np.zeros((5, 5), int)
    np.add.at(cm, (y, raw), 1)
    tol = (raw == y) | (amb.astype(bool) & (raw == alt))
    prec, rec = np.diag(cm) / np.maximum(cm.sum(0), 1), np.diag(cm) / cm.sum(1)
    danger = (y != 0) & (y != AUTRE) & ~amb.astype(bool)
    return {
        "accuracy": round(float((raw == y).mean()) * 100, 2),
        "accuracy_tolerant": round(float(tol.mean()) * 100, 2),
        "coverage_at_gate": round(float((conf >= GATE).mean()) * 100, 2),
        "accuracy_when_confident": round(float(tol[conf >= GATE].mean()) * 100, 2) if (conf >= GATE).any() else 0.0,
        "missed_hazard_as_free": round(float((gated[danger] == 0).mean()) * 100, 2),
        "false_alarm_on_free": round(float(np.isin(gated[(y == 0) & ~amb.astype(bool)], (1, 2, 3)).mean()) * 100, 2),
        "per_class": {c: {"precision": round(float(prec[i]) * 100, 1), "recall": round(float(rec[i]) * 100, 1)} for i, c in enumerate(CLASSES)},
        "confusion": cm.tolist(),
    }


def baseline(train: Split, tests: dict[str, Split]) -> dict:
    """Référence simple du cahier des charges : régression logistique sur 257 entrées."""
    torch.manual_seed(SEED)
    m = torch.nn.Linear(257, 5).to(train.x.device)
    feats = lambda s: torch.cat([gateway(s.x).flatten(1), s.d.float().unsqueeze(1)], 1) / 127.0  # noqa: E731
    x, opt = feats(train), torch.optim.Adam(m.parameters(), 3e-3, weight_decay=1e-4)
    for _ in range(600):
        opt.zero_grad()
        torch.nn.functional.cross_entropy(m(x), train.y).backward()
        opt.step()
    return {"params": 1290, "macs": 1285} | {k: {a: round(b, 1) for a, b in score(m(feats(s)), s).items()} for k, s in tests.items()}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--arch", default="v2-l", choices=list(ARCHS))
    ap.add_argument("--version", default=None)
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--qat-epochs", type=int, default=10)
    ap.add_argument("--reprendre", action="store_true", help="repart du réseau flottant déjà entraîné (quantification seule)")
    ap.add_argument("--real", action="store_true", help="ajoute les images réelles préparées par ml/real_data.py")
    a = ap.parse_args()
    t0 = time.time()
    torch.manual_seed(SEED)
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    if not (ARTIFACTS / "teacher.pt").exists():
        subprocess.run([sys.executable, str(ARTIFACTS.parent / "train_teacher.py")], check=True)
    train, val, test, bld = (load(s, dev) for s in ("train", "val", "test", "building"))
    sets = {"test": test, "building": bld}
    if a.real:                                  # répétées jusqu'à peser environ un cinquième de l'entraînement
        real, sets["real"] = load("real_train", dev), load("real_test", dev)
        k = max(1, len(train) // (4 * len(real)))
        train = Split(*(torch.cat([getattr(train, f), getattr(real, f).repeat(k, *[1] * (getattr(real, f).dim() - 1))]) for f in ("x", "d", "y", "alt", "ambiguous", "fault")))
        print(f"images réelles : {len(real)} pour apprendre (x{k}), {len(sets['real'])} pour mesurer", flush=True)
    teacher = Teacher().to(dev).eval()
    teacher.load_state_dict(torch.load(ARTIFACTS / "teacher.pt", map_location=dev))

    arch = ARCHS[a.arch]
    student = Student(arch).to(dev)
    print(f"élève {arch.name} : {student.params} paramètres, {student.macs} MAC", flush=True)
    kept = ARTIFACTS / f"student_{arch.name}.pt"
    if a.reprendre and kept.exists():
        student.load_state_dict(torch.load(kept, map_location=dev))
    else:
        fit(student, train, val, size=arch.size, epochs=a.epochs, lr=8e-3, teacher=teacher, log="float")
        torch.save(student.state_dict(), kept)
    cal = Split(*(t[:6000] for t in (train.x, train.d, train.y, train.alt, train.ambiguous, train.fault)))
    q = QATStudent(student, cal).to(dev)
    fit(q, train, val, size=arch.size, epochs=a.qat_epochs, lr=3e-4, wd=0.0, teacher=teacher, log="QAT int8", seed=SEED + 1)
    q.calibrate_confidence(predict(q, val, arch.size), val.y)

    m = q.export(a.version or f"TinyCNN-{arch.name}-int8")
    ARTIFACTS.mkdir(exist_ok=True)
    m.save(ARTIFACTS / "model_int8.npz")
    i = int(torch.nonzero((test.y == 1) & ~test.ambiguous)[0])
    write(m, gateway_16(test.x[i].cpu().numpy(), m.size)[0], int(test.d[i]))
    check = verify(m)
    report = {
        "version": m.version, "arch": arch.name, "input": [m.size, m.size, 1], "params": m.params, "macs": m.macs,
        "flash_model_bytes": m.flash_bytes, "gate": GATE, "seed": SEED,
        "images": {"train": len(train), "val": len(val), "test": len(test), "building": len(bld)} | ({"real_test": len(sets["real"])} if a.real else {}),
        "baseline": baseline(train, sets),
        "teacher": {k: {n: round(v, 1) for n, v in score(predict(teacher, s, None), s).items()} for k, s in sets.items()},
        "float": {k: {n: round(v, 1) for n, v in score(predict(student, s, arch.size), s).items()} for k, s in sets.items()},
        "int8": {k: evaluate(m, s) for k, s in sets.items()},
        "c_vs_python": check, "train_seconds": round(time.time() - t0),
    }
    (ARTIFACTS / "metrics.json").write_text(json.dumps(report, indent=1, ensure_ascii=False), encoding="utf-8", newline="\n")
    for k in sets:
        print(f"{k:9s} int8 {report['int8'][k]['accuracy']:.1f} % (tolérant {report['int8'][k]['accuracy_tolerant']:.1f} %)  float {report['float'][k]['strict']} %  "
              f"linéaire {report['baseline'][k]['strict']} %  professeur {report['teacher'][k]['strict']} %")
    print(f"C == Python : {check['identical']}/{check['vectors']}, erreur max {check['max_abs_error']}  ({report['train_seconds']} s)")
    if check["max_abs_error"]:
        raise SystemExit("le C ne correspond pas à Python")


if __name__ == "__main__":
    main()
