"""Compare des architectures : python ml/ablation.py v1 v2-m ...  (un processus par lot, en parallèle si besoin)."""
import json
import sys
import time

import torch

from common import ARCHS, ARTIFACTS, SEED, Student, Teacher, fit, load, predict, score

if __name__ == "__main__":
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    train, val, test, bld = (load(s, dev) for s in ("train", "val", "test", "building"))
    teacher = Teacher().to(dev).eval()
    teacher.load_state_dict(torch.load(ARTIFACTS / "teacher.pt", map_location=dev))
    for name in sys.argv[1:]:
        torch.manual_seed(SEED)
        t0, m = time.time(), Student(ARCHS[name]).to(dev)
        fit(m, train, val, size=m.arch.size, epochs=13, lr=8e-3, teacher=teacher)
        row = {"arch": name, "input": m.arch.size, "params": m.params, "macs": m.macs}
        for key, s in (("test", test), ("building", bld)):
            row[key] = {k: round(v, 1) for k, v in score(predict(m, s, m.arch.size), s).items()}
        row["seconds"] = round(time.time() - t0)
        (ARTIFACTS / f"ablation_{name}.json").write_text(json.dumps(row, indent=1), encoding="utf-8", newline="\n")
        print(json.dumps(row), flush=True)
