"""La carte virtuelle : le vrai firmware compilé, en marche, avec ses temps et ses pannes."""
import asyncio
import shutil
import time

import numpy as np
import pytest
from conftest import PROJET, Banc

import server.board as board
from server.gateway import packet
from server.lab import Lab

LIBRE, AUTRE, ORANGE = 0, 4, 27
S4 = PROJET.parent / "VisionGuide-Edge" / "firmware"


def test_auto_test(banc):
    assert "auto-test OK (C == Python)" in banc.texte()
    assert next(e[2] for e in banc.evts if e[0] == "begin") == (115200, 1024)


def test_logits_identiques_a_python(banc, modele):
    """Chaque trame reçue par la carte rend exactement les logits du moteur Python."""
    x = np.random.default_rng(3).integers(0, 128, (25, 16, 16)).astype(np.uint8)
    for k, img in enumerate(x):
        t = banc.envoyer(img)
        assert t and t.n == k + 1 and t.xor == packet(img)[-1]
        assert t.logits == modele.infer(img[None], np.array([t.distance_q]))[0].tolist()


def test_trame_corrompue(banc):
    """Un octet abîmé en route : la trame est ignorée et la suivante est acceptée."""
    img = np.full((16, 16), 60, np.uint8)
    mauvais = bytearray(packet(img))
    mauvais[100] ^= 1
    banc.carte.uart(bytes(mauvais))
    assert not banc.attendre(lambda: banc.trames(), 0.3)
    assert banc.envoyer(img).n == 1


def test_octets_parasites(banc):
    """Des octets quelconques avant une trame ne désynchronisent pas la carte."""
    banc.carte.uart(bytes([0, 0x55, 0xAA, 0xAA]))
    assert banc.envoyer(np.full((16, 16), 60, np.uint8)).n == 1


@pytest.mark.parametrize("cm", [10, 75.5, 210, 395])
def test_distance(banc, cm):
    """Le firmware mesure l'écho du HC-SR04 au centimètre près."""
    banc.carte.send(f"D {cm}")
    time.sleep(0.2)
    t = banc.envoyer(np.zeros((16, 16), np.uint8))
    assert t.distance_cm == pytest.approx(cm, abs=1) and t.distance_q == int(t.distance_cm * 127 / 400)


def test_sans_echo(banc):
    t = banc.envoyer(np.zeros((16, 16), np.uint8))
    assert t.distance_cm == 0 and t.distance_q == 127


def test_capteur_debranche(banc):
    """Si les fils du HC-SR04 sont retirés, l'ancienne distance n'est pas gardée."""
    img = np.zeros((16, 16), np.uint8)
    banc.carte.send("D 100")
    time.sleep(0.2)
    assert banc.envoyer(img).distance_cm == pytest.approx(100, abs=1)
    banc.carte.send("P - -")
    time.sleep(0.25)
    assert banc.envoyer(img).distance_cm == 0


def test_pulsein_et_interruption_concordent():
    """Les deux façons classiques de lire le HC-SR04 donnent la même durée."""
    r = board.compile_sketch({"visionguide.ino": """
volatile uint32_t debut = 0, duree = 0;
void IRAM_ATTR front() { if (digitalRead(18)) debut = micros(); else duree = micros() - debut; }
void tir() { digitalWrite(5, HIGH); delayMicroseconds(10); digitalWrite(5, LOW); }
void setup() {
  Serial.begin(115200); pinMode(5, OUTPUT); pinMode(18, INPUT);
  delay(300); tir(); const unsigned long a = pulseIn(18, HIGH, 30000);
  attachInterrupt(digitalPinToInterrupt(18), front, CHANGE);
  delay(60); tir(); delay(60);
  Serial.printf("pulseIn %lu interruption %lu\\n", a, (unsigned long)duree);
}
void loop() { delay(10); }
"""}, "test_echo")
    assert r["ok"], r["log"]
    b = Banc(r["exe"], "D 200", "P 5 18")
    try:
        assert b.attendre(lambda: "interruption" in b.texte() and b.texte().endswith("\n"), 5)
        _, a, _, i = b.texte().split()
        assert int(a) == pytest.approx(200 * 2 / 0.0343, abs=3) and int(i) == pytest.approx(int(a), abs=3)
    finally:
        b.carte.stop()


def test_cadence_soutenue(banc):
    """15 images par seconde pendant 3 s, sans écho (le cas le plus lent) : tout est traité, rien ne déborde."""
    r = np.random.default_rng(8)
    for k in range(45):
        banc.carte.uart(packet(r.integers(0, 128, (16, 16)).astype(np.uint8)))
        time.sleep(1 / 15)
    assert banc.attendre(lambda: len(banc.trames()) == 45, 2)
    assert not any(e[0] == "overflow" for e in banc.evts)


def test_vote_sur_trois_trames(banc, images):
    """La décision suit le vote 2 sur 3, avec AUTRE sous 75 % de confiance ou en cas de désaccord."""
    r, votes, tour, vues = np.random.default_rng(5), [AUTRE] * 3, 0, set()
    classes = sorted(images)
    assert len(classes) >= 3, "pas assez de classes différentes pour éprouver le vote"
    suite = [c for _ in range(12) for c in [r.choice(classes)] * r.integers(1, 5)]
    for c in suite:
        t = banc.envoyer(images[c][r.integers(len(images[c]))])
        votes[tour] = t.raw if t.confidence >= 0.75 else AUTRE
        tour = (tour + 1) % 3
        attendu = next((v for v in votes if votes.count(v) >= 2), AUTRE)
        assert t.decision == attendu
        vues.add(attendu)
    assert len(vues) >= 3


def test_obstacle_tout_proche(banc, images):
    """À moins de 50 cm la carte n'annonce jamais « voie libre », quoi que dise l'image."""
    if LIBRE not in images:
        pytest.skip("aucune image inventée n'est reconnue « voie libre »")
    assert [banc.envoyer(images[LIBRE][0]).decision for _ in range(3)][-1] == LIBRE
    banc.carte.send("D 30")
    time.sleep(0.2)
    assert LIBRE not in [banc.envoyer(images[LIBRE][0]).decision for _ in range(4)]


def test_camera_perdue(banc):
    """Sans image depuis 1 s, le sonar garde seul la protection de base (LED orange sous 120 cm)."""
    banc.envoyer(np.zeros((16, 16), np.uint8))
    banc.carte.send("D 80")
    assert banc.attendre(lambda: banc.niveau(ORANGE) == 1, 2.5)
    time.sleep(1.2)
    assert banc.niveau(ORANGE) == 1
    banc.carte.send("D 300")
    assert banc.attendre(lambda: banc.niveau(ORANGE) == 0, 2.5)


def test_erreur_de_compilation():
    """L'éditeur reçoit la bonne ligne, malgré les prototypes ajoutés automatiquement."""
    src = board.original_files()["visionguide.ino"].replace("void loop() {", "void loop() {\n  int x = inconnue;")
    ligne = src[:src.index("inconnue")].count("\n") + 1
    r = board.compile_sketch({"visionguide.ino": src}, "test")
    erreur = next(d for d in r["diagnostics"] if d["kind"] == "error")
    assert not r["ok"] and (erreur["file"], erreur["line"]) == ("visionguide.ino", ligne) and "inconnue" in erreur["message"]


def test_fichier_inattendu():
    assert not board.compile_sketch({"../autre.h": ""}, "test")["ok"]


def test_plantage_en_boucle():
    """Un programme qui plante à chaque démarrage est relancé trois fois, puis arrêté et signalé."""
    async def essai() -> tuple[list[str], Lab]:
        lab = Lab()
        lab.loop = asyncio.get_running_loop()
        etats: list[str] = []
        lab.set_state, suite = lambda e, d="": (etats.append(e), suite(e, d))[0], lab.set_state
        assert (await lab.build({"visionguide.ino": "void setup() { Serial.begin(115200); }\nvoid loop() { abort(); }\n"}))["ok"]
        fin = time.time() + 12
        while time.time() < fin and "boucle" not in lab.detail:
            await asyncio.sleep(0.05)
        lab.board.stop()
        return etats, lab
    etats, lab = asyncio.run(essai())
    assert lab.state == "crash" and "boucle" in lab.detail and etats.count("on") == 4


@pytest.mark.skipif(not (S4 / "visionguide_esp32_wokwi.ino").exists(), reason="dépôt S4 absent")
def test_firmware_s4_ne_recoit_jamais_le_pc(tmp_path, banc):
    """S4 attend 259 octets dans un tampon qui n'en contient que 256 : aucune image du PC n'est lue."""
    shutil.copytree(S4, tmp_path / "s4")
    lire = lambda n: (tmp_path / "s4" / n).read_text(encoding="utf-8")  # noqa: E731
    r = board.compile_sketch({"visionguide.ino": lire("visionguide_esp32_wokwi.ino"), "model_inference.h": lire("model_inference.h"), "model_weights.h": lire("model_weights.h")}, "test_s4")
    assert r["ok"], r["log"]
    s4, img = Banc(r["exe"], "D 100", "P 5 18"), np.full((16, 16), 60, np.uint8)
    try:
        assert s4.attendre(lambda: "[SIM]" in s4.texte()), "le firmware S4 ne démarre pas"
        for _ in range(4):
            s4.carte.uart(packet(img))
            time.sleep(0.25)
        assert s4.attendre(lambda: any(e[0] == "overflow" for e in s4.evts), 2)
        assert next(e[2] for e in s4.evts if e[0] == "begin")[1] == 256 and "[PC]" not in s4.texte()
    finally:
        s4.carte.stop()
    assert banc.envoyer(img) is not None and not any(e[0] == "overflow" for e in banc.evts)
