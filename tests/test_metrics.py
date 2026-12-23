"""Mesures en direct : temps de réaction, fausses alertes et dérive, avec une horloge simulée."""
import pytest

import server.metrics as mesures


@pytest.fixture
def horloge(monkeypatch):
    t = [100.0]
    monkeypatch.setattr(mesures.time, "perf_counter", lambda: t[0])
    return t


def envoyer(m, t, suite):
    """Une image toutes les 50 ms ; la réponse arrive 40 ms après la capture."""
    for verite, brute, decision, transition in suite:
        t[0] += 0.05
        m.add(label=verite, alt=0, ambiguous=transition, raw=brute, decision=decision, latency_ms=40, seen_at=t[0] - 0.04, identical=True)


def test_temps_de_reaction_vote_compris(horloge):
    m = mesures.Metrics()
    # personne en zone de transition : le réseau la voit à la 2e image, le vote la confirme à la 4e
    envoyer(m, horloge, [(0, 0, 0, False), (3, 0, 0, True), (3, 3, 0, True), (3, 3, 3, True), (3, 3, 3, False)])
    assert list(m.alert_delay) == pytest.approx([90.0])       # une période (50 ms) + 40 ms


def test_alerte_deja_en_cours_non_comptee(horloge):
    m = mesures.Metrics()
    envoyer(m, horloge, [(3, 3, 3, False), (0, 3, 3, True), (3, 3, 3, False)])
    assert len(m.alert_delay) == 1


def test_fausse_alerte_comptee_une_fois(horloge):
    m = mesures.Metrics()
    envoyer(m, horloge, [(0, 0, 0, False)] * 5 + [(0, 2, 2, False)] * 4 + [(0, 0, 0, False)] * 2)
    assert m.false_alarms == 1


def test_derive_signalee_au_dela_de_20_pour_cent(horloge):
    m = mesures.Metrics()
    envoyer(m, horloge, [(0, 0, 0, False)] * 70)
    assert not m.drift()["alarm"]
    envoyer(m, horloge, [(0, 4, 4, False)] * 30)
    assert m.drift()["alarm"]
