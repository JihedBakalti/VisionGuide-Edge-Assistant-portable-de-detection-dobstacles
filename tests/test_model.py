"""Le modèle : le C de la carte et Python donnent les mêmes entiers, dans le budget du cahier des charges."""
import json

import numpy as np
import pytest
from conftest import RACINE


def test_c_egal_python(modele):
    from verify_c import run_c
    r = np.random.default_rng(2)
    x = np.concatenate([r.integers(0, 128, (400, 16, 16)), np.kron(r.integers(0, 2, (96, 4, 4)) * 127, np.ones((1, 4, 4), int)), np.zeros((2, 16, 16), int), np.full((2, 16, 16), 127)]).astype(np.uint8)
    d = np.concatenate([r.integers(0, 128, 496), [0, 127, 0, 127]])
    assert np.array_equal(run_c(x, d, RACINE / "firmware/visionguide"), modele.infer(x, d))


def test_budget(modele):
    assert modele.flash_bytes <= 500 * 1024 and modele.size == 16


def test_justesse():
    """Objectif O1 (≥ 85 %), mesuré sur les scènes de test de synthèse."""
    f = RACINE / "ml/artifacts/metrics.json"
    if not f.exists():
        pytest.skip("modèle pas encore évalué")
    m = json.loads(f.read_text(encoding="utf-8"))
    assert m["int8"]["test"]["accuracy"] >= 85 and m["c_vs_python"]["max_abs_error"] == 0
    for jeu in ("test", "building"):          # la quantification ne doit presque rien coûter
        assert m["int8"][jeu]["accuracy"] >= m["float"][jeu]["strict"] - 3
