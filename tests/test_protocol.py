"""Le câble : trames, débit, télémétrie et réduction 64x64 -> 16x16."""
import numpy as np
import pytest

from server.gateway import Pending, Sent, gateway_16, packet, parse, wire_ms

BONNE = "$VG,7,113,3,4,935,1229,39,8776,14,-30,-7,26,-29"


def test_trame():
    px = np.random.default_rng(0).integers(0, 128, (16, 16)).astype(np.uint8)
    b = packet(px)
    assert len(b) == 259 and b[:2] == b"\xaa\x55" and b[2:258] == px.tobytes() and b[258] == np.bitwise_xor.reduce(px.ravel())


@pytest.mark.parametrize("px", [np.zeros(255, np.uint8), np.full(256, 128, np.uint8)])
def test_trame_refusee(px):
    with pytest.raises(ValueError):
        packet(px)


def test_debit():
    assert wire_ms(259) == pytest.approx(22.5, abs=0.05) and wire_ms(259, 9600) > 250


def test_telemetrie():
    t = parse(BONNE)
    assert (t.n, t.xor, t.raw, t.decision, t.confidence, t.distance_q, t.inference_us) == (7, 113, 3, 4, 0.935, 39, 8776)
    assert t.distance_cm == pytest.approx(122.9) and t.logits == [14, -30, -7, 26, -29]


@pytest.mark.parametrize("ligne", ["", "bonjour", BONNE[1:], BONNE + ",1", BONNE.rsplit(",", 1)[0], BONNE.replace("935", "9x5"), "$VG,7,113,9,4,935,1229,39,1,1,2,3,4,5"])
def test_telemetrie_abimee(ligne):
    assert parse(ligne) is None


def test_reponse_retrouvee_apres_une_perte():
    """Si la carte saute une trame, la réponse suivante est rattachée à la bonne image."""
    p = Pending()
    for k in (11, 22, 33):
        p.push(Sent(k, np.zeros(256), k, 0.0, {}))
    assert p.match(22).seq == 22 and p.lost == 1 and p.match(11) is None and p.match(33).seq == 33


def test_reduction():
    """L'arithmétique entière de la passerelle donne exactement le prétraitement de l'entraînement."""
    torch = pytest.importorskip("torch")
    from common import gateway
    x = np.random.default_rng(1).integers(0, 256, (300, 64, 64)).astype(np.uint8)
    x[0], x[1] = 0, 255
    q = gateway_16(x)
    assert q.shape == (300, 16, 16) and q[0].max() == 0 and q[1].min() == 127 and q.max() <= 127
    assert np.array_equal(q, gateway(torch.from_numpy(x)).squeeze(1).numpy().astype(np.uint8))
