"""Quantification : avant tout réentraînement, la version int8 doit déjà imiter le réseau flottant."""
import numpy as np
import pytest

torch = pytest.importorskip("torch")

from common import ARCHS, Split, Student, gateway  # noqa: E402
from qat import QATStudent  # noqa: E402


@pytest.fixture(scope="module", params=["v1", "v2-m", "v2-l"])
def paire(request):
    """Un petit réseau aux statistiques réalistes et sa version quantifiée."""
    torch.manual_seed(0)
    r = np.random.default_rng(0)
    n = 1200
    x = torch.tensor(np.stack([np.kron(r.integers(0, 256, (g, g)), np.ones((64 // g, 64 // g))) for g in r.choice([4, 8, 16], n)]), dtype=torch.uint8)
    d, z = torch.tensor(r.integers(1, 128, n)), torch.zeros(n, dtype=torch.long)
    m = Student(ARCHS[request.param])
    for b in m.norms:
        b.momentum = None                     # moyenne exacte des statistiques
    m.train()
    with torch.no_grad():
        for k in range(0, n, 300):
            m(gateway(x[k:k + 300]), d[k:k + 300])
    return m.eval(), QATStudent(m, Split(x, d, z, z, z.bool(), z)), x, d


def test_int8_imite_le_reseau_flottant(paire):
    m, q, x, d = paire
    with torch.no_grad():
        a, b = m(gateway(x), d), q(gateway(x), d)
    assert np.corrcoef(a.flatten(), b.flatten())[0, 1] > 0.99


def test_poids_en_unite_naturelle(paire):
    """Les poids appris ne sont pas pré-multipliés : un pas d'Adam reste petit devant eux."""
    m, q, _, _ = paire
    for conv, bn, w in zip(m.convs, m.norms, q.w):
        k = bn.weight / torch.sqrt(bn.running_var + bn.eps)
        assert torch.allclose(w, conv.weight * k.view(-1, 1, 1, 1))
    assert torch.equal(q.w[-2], m.fc1.weight) and torch.equal(q.w[-1], m.fc2.weight)


def test_export_entier_identique(paire):
    """Le moteur entier rend la même chose que la simulation de l'entraînement, à un niveau près."""
    _, q, x, d = paire
    e = q.export("essai")
    with torch.no_grad():
        attendu = (q(gateway(x), d) / q.scales[-1]).round().numpy()
    obtenu = e.infer(gateway(x).numpy()[:, 0].astype(np.uint8), d.numpy())
    assert np.abs(obtenu - attendu).max() <= 1 and (obtenu == attendu).mean() > 0.99
