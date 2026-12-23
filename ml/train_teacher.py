"""Étape 1 : le professeur (image 64x64). Sert de borne haute et de source de distillation."""
import time

import torch

from common import ARTIFACTS, SEED, Teacher, fit, load, predict, score

if __name__ == "__main__":
    torch.manual_seed(SEED)
    torch.backends.cudnn.benchmark = True
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    train, val, test, bld = (load(s, dev) for s in ("train", "val", "test", "building"))
    t0, model = time.time(), Teacher().to(dev)
    fit(model, train, val, size=None, epochs=24, lr=4e-3, wd=5e-3, log="professeur")
    ARTIFACTS.mkdir(exist_ok=True)
    torch.save(model.state_dict(), ARTIFACTS / "teacher.pt")
    for name, s in (("test", test), ("bâtiment inconnu", bld)):
        print(name, {k: round(v, 1) for k, v in score(predict(model, s, None), s).items()})
    print(f"{time.time() - t0:.0f} s")
