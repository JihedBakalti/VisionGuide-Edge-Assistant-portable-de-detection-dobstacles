"""Câblage : ce que le calcul électrique dit des montages justes et des erreurs classiques."""
import re

import pytest
from conftest import PROJET

from server.circuit import Circuit, PinState, strip_of

HAUT = PinState(mode=3, level=1)


def piece(d, k):
    return next(p for p in d["parts"] if p["id"] == k)


def retirer(d, *bornes):
    d["wires"] = [w for w in d["wires"] if not {w["a"], w["b"]} & set(bornes)]


def fil(d, a, b):
    d["wires"].append({"id": f"x{len(d['wires'])}", "a": a, "b": b})


def graves(d):
    return [i for i in Circuit(d).analyse()["issues"] if i["level"] != "info"]


def test_reference(reference):
    """Le câblage fourni relie les 7 fonctions aux bonnes broches, sans aucun avertissement."""
    a = Circuit(reference).analyse()
    assert a["powered"] and a["issues"] == [] and a["sonar"] == {"part": "sonar", "trig": 5, "echo": 18}
    assert {(l["gpio"], l["part"]) for l in a["links"]} == {(5, "sonar"), (18, "sonar"), (25, "buz"), (33, "vib"), (26, "led_v"), (27, "led_o"), (14, "led_r")}


def test_fixture_identique_a_l_interface(reference):
    """La référence Python et celle de l'interface web ne doivent pas diverger."""
    ts = (PROJET / "web/src/bench/circuit.ts").read_text(encoding="utf-8")
    ts = ts[ts.index("export function reference"):ts.index("export function unplugged")]
    assert re.findall(r"\['([^']+)', '([^']+)', [A-Z]+\]", ts) == [(w["a"], w["b"]) for w in reference["wires"]]


@pytest.mark.parametrize("led,broche", [("led_v", 26), ("led_o", 27), ("led_r", 14)])
def test_une_led_a_la_fois(reference, led, broche):
    """Chaque broche n'allume que sa LED, avec un courant raisonnable."""
    s = Circuit(reference).solve({broche: HAUT})
    assert 0.003 < s.led[led] < 0.010 and [k for k, a in s.led.items() if a > 1e-4] == [led]


def test_buzzer_et_vibreur(reference):
    s = Circuit(reference).solve({25: PinState(3, 0, 2200, 0.5), 33: HAUT})
    assert s.buzzer["buz"]["hz"] == 2200 and s.buzzer["buz"]["volume"] > 0.8 and s.vibrator["vib"] == 1


def test_led_a_l_envers(reference):
    p = piece(reference, "led_v")["plugs"]
    p["A"], p["K"] = p["K"], p["A"]
    assert Circuit(reference).solve({26: HAUT}).led["led_v"] == 0
    assert [i["part"] for i in graves(reference)] == ["led_v"] and "envers" in graves(reference)[0]["text"]


def test_led_sans_resistance(reference):
    """GPIO relié directement à l'anode : la LED s'allume trop fort et l'atelier prévient."""
    retirer(reference, "esp:26")
    fil(reference, "esp:26", "bb:a5")
    assert Circuit(reference).solve({26: HAUT}).led["led_v"] > 0.016
    assert any(i["part"] == "led_v" and i["level"] == "warn" and "220" in i["text"] for i in graves(reference))


def test_led_grillee_reste_grillee(reference):
    fil(reference, "esp:5V", "bb:a5")
    c = Circuit(reference)
    assert any(i["part"] == "led_v" and i["level"] == "error" for i in c.analyse()["issues"])
    assert c.burn(c.solve()) == ["led_v"]
    s = c.solve({26: HAUT})
    assert s.led["led_v"] == 0 and c.burn(s) == [] and c.burnt == {"led_v"}


@pytest.mark.parametrize("a,b", [("bb:b+3", "bb:b-3"), ("esp:3V3", "esp:GND.2")])
def test_court_circuit(reference, a, b):
    """5 V ou 3V3 sur GND : l'alimentation se coupe et plus rien n'est relié."""
    fil(reference, a, b)
    r = Circuit(reference).analyse()
    assert not r["powered"] and r["links"] == [] and r["sonar"] is None and "ourt-circuit" in r["issues"][0]["text"]


def volts_echo(d):
    return float(next(l["detail"] for l in Circuit(d).analyse()["links"] if "ECHO" in l["text"]).split()[0])


def test_pont_diviseur(reference):
    """Avec 1 k / 2 k, GPIO18 reçoit ~3,3 V ; en direct il reçoit 5 V et l'atelier prévient."""
    assert volts_echo(reference) == pytest.approx(3.3, abs=0.2)
    retirer(reference, "sonar:ECHO", "esp:18")
    fil(reference, "sonar:ECHO", "esp:18")
    assert volts_echo(reference) > 4.5
    assert [i["part"] for i in graves(reference)] == ["sonar"] and "diviseur" in graves(reference)[0]["text"]


def test_etabli_debranche(reference):
    r = Circuit(reference | {"wires": []}).analyse()
    assert r["powered"] and r["links"] == [] and r["sonar"] is None


def test_plaque_d_essai():
    """a-e et f-j sont deux bandes séparées ; les rails courent sur toute la longueur."""
    assert strip_of("a7") == strip_of("e7") != strip_of("f7") == strip_of("j7") != strip_of("a8")
    assert strip_of("t+1") == strip_of("t+25") != strip_of("b+1") and strip_of("t+1") != strip_of("t-1")
    for faux in ("k1", "a31", "a0", "zz"):
        with pytest.raises(ValueError):
            strip_of(faux)


def test_borne_inconnue(reference):
    fil(reference, "esp:99", "bb:a1")
    with pytest.raises(ValueError):
        Circuit(reference)
