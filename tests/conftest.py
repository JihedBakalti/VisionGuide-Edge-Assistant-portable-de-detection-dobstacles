"""Outils communs. Les tests travaillent sur une copie figée du modèle et du firmware :
un entraînement peut donc réécrire ces fichiers pendant qu'ils tournent."""
from __future__ import annotations

import copy
import shutil
import sys
import tempfile
import threading
import time
from pathlib import Path

import numpy as np
import pytest

PROJET = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(PROJET), str(PROJET / "ml")]
COPIES = ["ml/artifacts/model_int8.npz", "ml/artifacts/metrics.json", "ml/artifacts/esp32_profile.json",
          *(f"firmware/visionguide/{n}" for n in ("visionguide.ino", "model_inference.h", "model_weights.h"))]


def figer() -> Path:
    """Copie cohérente des fichiers du modèle : on attend qu'aucun ne soit en cours d'écriture."""
    racine = Path(tempfile.mkdtemp(prefix="vg_tests_"))
    dates = lambda: [(PROJET / f).stat().st_mtime_ns if (PROJET / f).exists() else 0 for f in COPIES]  # noqa: E731
    for _ in range(60):
        avant = dates()
        if time.time_ns() - max(avant) > 3e9:
            for f in COPIES:
                if (PROJET / f).exists():
                    (racine / f).parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(PROJET / f, racine / f)
            if dates() == avant:
                return racine
        time.sleep(0.5)
    raise RuntimeError("les fichiers du modèle changent sans arrêt")


RACINE = figer()

# Redirigé avant l'import de server.app : ni logs, ni data/real, ni build du projet ne sont touchés.
import server.board as board  # noqa: E402
import server.lab as labo  # noqa: E402

board.ROOT = labo.ROOT = RACINE
board.FIRMWARE, board.BUILD = RACINE / "firmware" / "visionguide", RACINE / "build"

from server.gateway import ModelQ, packet, parse  # noqa: E402


def pytest_sessionfinish() -> None:
    for _ in range(10):                  # Windows garde un instant le .exe d'une carte qu'on vient d'éteindre
        shutil.rmtree(RACINE, ignore_errors=True)
        if not RACINE.exists():
            return
        time.sleep(0.2)


# ---------------------------------------------------------------- circuit
def _reference() -> dict:
    """Même câblage que reference() dans web/src/bench/circuit.ts."""
    pose = lambda **legs: {k: f"bb:{v}" for k, v in legs.items()}  # noqa: E731
    parts = [{"id": "esp", "type": "esp32"}, {"id": "bb", "type": "breadboard"}, {"id": "sonar", "type": "hcsr04"}, {"id": "vib", "type": "vibrator"}]
    for k, couleur, a, c, r1 in (("v", "green", 5, 6, 1), ("o", "orange", 11, 12, 7), ("r", "red", 17, 18, 13)):
        parts += [{"id": f"led_{k}", "type": "led", "color": couleur, "plugs": pose(A=f"d{a}", K=f"d{c}")},
                  {"id": f"r_{k}", "type": "resistor", "ohms": 220, "plugs": {"1": f"bb:b{r1}", "2": f"bb:b{a}"}}]
    parts += [{"id": "buz", "type": "buzzer", "plugs": {"+": "bb:g5", "-": "bb:g8"}},
              {"id": "r_e1", "type": "resistor", "ohms": 1000, "plugs": {"1": "bb:g20", "2": "bb:g24"}},
              {"id": "r_e2", "type": "resistor", "ohms": 2000, "plugs": {"1": "bb:i24", "2": "bb:i28"}}]
    fils = """esp:5V bb:b+1|esp:GND.1 bb:b-1|bb:b-25 bb:t-25|sonar:VCC bb:b+19|sonar:GND bb:t-20|sonar:TRIG esp:5|sonar:ECHO bb:f20
bb:j24 esp:18|bb:j28 bb:b-22|esp:26 bb:a1|esp:27 bb:a7|esp:14 bb:a13|bb:a6 bb:t-5|bb:a12 bb:t-10|bb:a18 bb:t-15
esp:25 bb:j5|bb:j8 bb:b-7|vib:VCC bb:b+25|vib:GND bb:b-24|vib:IN esp:33""".replace("\n", "|").split("|")
    return {"parts": parts, "wires": [dict(zip(("id", "a", "b"), (f"w{i + 1}", *f.split()))) for i, f in enumerate(fils)]}


@pytest.fixture
def reference() -> dict:
    return copy.deepcopy(_reference())


# ---------------------------------------------------------------- modèle et images
@pytest.fixture(scope="session")
def modele() -> ModelQ:
    return ModelQ.load(RACINE / "ml/artifacts/model_int8.npz")


@pytest.fixture(scope="session")
def images(modele) -> dict[int, np.ndarray]:
    """Images 16x16 inventées, rangées par classe que le modèle reconnaît avec confiance (distance : pas d'écho)."""
    r, n = np.random.default_rng(4), 2500
    grille = r.choice([2, 4, 8, 16], n)
    x = np.stack([np.kron(r.integers(0, 128, (g, g)), np.ones((16 // g, 16 // g), int)) for g in grille]).astype(np.uint8)
    pente = np.linspace(0, 1, 16)[None, :, None] * r.uniform(-80, 80, (n, 1, 1)) + r.uniform(20, 108, (n, 1, 1))
    x = np.where((np.arange(n) % 2 == 0)[:, None, None], x, np.clip(x * 0.25 + pente, 0, 127).astype(np.uint8))
    z = modele.infer(x, np.full(n, 127))
    c, p = z.argmax(1), modele.confidence(z)
    return {k: x[(c == k) & (p > 0.85)] for k in range(5) if ((c == k) & (p > 0.85)).any()}


# ---------------------------------------------------------------- carte virtuelle
class Banc:
    """Une carte virtuelle dont on garde tous les évènements."""

    def __init__(self, exe: str, *lignes: str) -> None:
        self.evts: list[tuple[str, float, object]] = []
        self.nouveau = threading.Condition()
        self.carte = board.Board(self._noter)
        self.carte.start(exe)
        self.carte.send("U 115200", *lignes)

    def _noter(self, *e) -> None:
        with self.nouveau:
            self.evts.append(e)
            self.nouveau.notify_all()

    def texte(self) -> str:
        return b"".join(e[2] for e in self.evts if e[0] == "uart").decode("utf-8", "replace")

    def trames(self) -> list:
        return [t for t in map(parse, self.texte().splitlines(keepends=False)[: self.texte().count("\n")]) if t]

    def attendre(self, condition, s: float = 5.0) -> bool:
        with self.nouveau:
            return self.nouveau.wait_for(condition, s)

    def envoyer(self, image: np.ndarray, s: float = 3.0):
        """Envoie une image et rend la réponse de la carte (None si elle ne répond pas)."""
        n = len(self.trames())
        self.carte.uart(packet(image))
        return self.trames()[n] if self.attendre(lambda: len(self.trames()) > n, s) else None

    def niveau(self, broche: int) -> int:
        """Dernier niveau logique connu d'une broche."""
        return next((e[2][2] for e in reversed(self.evts) if e[0] == "gpio" and e[2][0] == broche), 0)


@pytest.fixture(scope="session")
def exe() -> str:
    r = board.compile_sketch(board.original_files())      # même cache que le serveur : une seule compilation
    assert r["ok"], r["log"]
    return r["exe"]


@pytest.fixture
def banc(exe):
    b = Banc(exe, "D 0", "P 5 18")
    assert b.attendre(lambda: "auto-test" in b.texte()), "la carte ne démarre pas"
    yield b
    b.carte.stop()
