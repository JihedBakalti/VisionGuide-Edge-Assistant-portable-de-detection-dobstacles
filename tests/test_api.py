"""Le serveur du PC : accès réservé à cette machine, et une image qui fait l'aller-retour complet."""
import json
import time
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pytest
from conftest import RACINE
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from server.app import app, lab
from server.gateway import FRAME_BYTES
from server.lab import HEADER

HOTE = "127.0.0.1:8321"
URL = f"http://{HOTE}"


@pytest.fixture(scope="module")
def client():
    with TestClient(app, base_url=URL) as c:
        fin = time.time() + 40
        while c.get("/api/health").json()["board"] != "on":
            assert time.time() < fin, "la carte ne démarre pas"
            time.sleep(0.1)
        yield c
    if lab.journal.file:
        lab.journal.file.close()


def lire(ws, condition, s=15.0):
    """Lit les messages jusqu'à celui qui convient, sans jamais bloquer la suite des tests."""
    def boucle():
        while True:
            m = ws.receive_json()
            if condition(m):
                return m
    ex = ThreadPoolExecutor(1)
    try:
        return ex.submit(boucle).result(s)
    finally:
        ex.shutdown(wait=False)


def trame(seq, image, cm=100.0, verite=255):
    return HEADER.pack(1, verite, verite, 0, seq, cm, 3.0) + image.astype(np.uint8).tobytes()


def test_sante(client):
    r = client.get("/api/health").json()
    assert r["ok"] and r["board"] == "on" and r["model"] == lab.model.version


def test_fichiers_du_firmware(client):
    assert set(client.get("/api/firmware/original").json()) == {"visionguide.ino", "model_inference.h", "model_weights.h"}


@pytest.mark.parametrize("entetes,code", [({}, 200), ({"origin": URL}, 200), ({"origin": "http://localhost:5173"}, 200), ({"origin": "https://exemple.com"}, 403),
                                          ({"origin": "http://127.0.0.1.exemple.com:80"}, 403), ({"origin": "null"}, 403), ({"host": "exemple.com:8321"}, 403)])
def test_origines(client, entetes, code):
    """Une page web étrangère ne doit pas pouvoir compiler ni exécuter du code sur ce PC."""
    assert client.get("/api/health", headers=entetes).status_code == code


@pytest.mark.parametrize("entetes", [{"host": HOTE, "origin": "https://exemple.com"}, {"host": "exemple.com"}])
def test_websocket_etranger(client, entetes):
    with pytest.raises(WebSocketDisconnect) as e, client.websocket_connect("/ws", headers=entetes):
        pass
    assert e.value.code == 1008


def test_aller_retour(client, reference):
    """Accueil, câblage, image, puis réponse de la carte identique au calcul de Python."""
    img = np.random.default_rng(6).integers(0, 256, (64, 64))
    with client.websocket_connect("/ws", headers={"host": HOTE, "origin": URL}) as ws:
        accueil = lire(ws, lambda m: m["t"] == "hello")
        assert accueil["model"]["params"] == lab.model.params and accueil["baud"] == 115200
        ws.send_json({"t": "circuit", "data": reference})
        c = lire(ws, lambda m: m["t"] == "circuit" and m["links"])
        assert len(c["links"]) == 7 and c["sonar"]["echo"] == 18 and c["burnt"] == []
        time.sleep(0.2)                                    # le firmware relit la distance toutes les 60 ms
        for seq in range(1, 5):
            ws.send_bytes(trame(seq, img, verite=0))
            t = lire(ws, lambda m: m["t"] == "telemetry")
            assert t["seq"] == seq and t["same"] and t["truth"] == 0
        assert t["distance"] == pytest.approx(100, abs=1) and len(t["logits"]) == 5 and sum(t["probs"]) == pytest.approx(1, abs=0.01)
        assert t["stages"]["uart"] == pytest.approx(FRAME_BYTES * 10_000 / 115200, abs=0.01) and 20 < t["total"] < 300
        assert lab.metrics.checked == lab.metrics.identical >= 4


def test_vitesse_du_cable(client):
    """La page doit apprendre la vitesse retenue : sans réponse, le bouton semble ne rien faire."""
    with client.websocket_connect("/ws", headers={"host": HOTE, "origin": URL}) as ws:
        for v in (921600, 115200):
            ws.send_json({"t": "baud", "value": v})
            assert lire(ws, lambda m: m["t"] == "baud")["value"] == v == lab.baud
        ws.send_json({"t": "baud", "value": 1234})             # vitesse inconnue : ignorée
        ws.send_json({"t": "metrics.reset"})
        lire(ws, lambda m: m["t"] == "metrics" and m["frames"] == 0)
        assert lab.baud == 115200


def test_video_de_demonstration():
    """Le film et sa bande de vérité vont ensemble : une distance et une bonne réponse par image, six situations."""
    dossier = Path(__file__).resolve().parents[1] / "web" / "dist" / "demo"
    b = json.loads((dossier / "parcours.json").read_text(encoding="utf-8"))
    assert (dossier / "parcours.mp4").stat().st_size > 1e6
    assert len(b["cm"]) == len(b["truth"]) > 60 * b["fps"] and len(b["chapters"]) == 6
    assert all(0 <= c <= 400 for c in b["cm"]) and {t[0] for t in b["truth"]} == {0, 1, 2, 3, 4}


def test_message_invalide(client):
    """Un message mal formé est refusé sans couper la connexion."""
    with client.websocket_connect("/ws", headers={"host": HOTE}) as ws:
        ws.send_text("{pas du json")
        assert lire(ws, lambda m: m["t"] == "refused")
        ws.send_json({"t": "circuit", "data": {"parts": [], "wires": [{"id": "w", "a": "x:1", "b": "y:2"}]}})
        assert "x:1" in lire(ws, lambda m: m["t"] == "refused")["text"]
        ws.send_bytes(b"\x01trop court")
        ws.send_json({"t": "metrics.reset"})
        assert lire(ws, lambda m: m["t"] == "metrics" and m["frames"] == 0)


def test_collecte(client):
    """Une image étiquetée est rangée dans sa classe ; une étiquette ou une taille fausse est refusée."""
    image = bytes(range(256)) * 16
    assert client.post("/api/samples?label=9", content=image).status_code == 422
    assert client.post("/api/samples?label=1", content=image[:-1]).status_code == 422
    assert client.post("/api/samples?label=2&person=../../moi&place=B 12&distance=90", content=image).json()["counts"] == [0, 0, 1, 0, 0]
    fichiers = [p for p in RACINE.rglob("*.png")]
    assert len(fichiers) == 1 and fichiers[0].parent == RACINE / "data" / "real" / "2"


def test_compilation_refusee(client):
    assert client.post("/api/build", json={"files": {"visionguide.ino": 3}}).status_code == 422
    assert not client.post("/api/build", json={"files": {"autre.cpp": ""}}).json()["ok"]


def test_mauvaises_entrees_refusees(client):
    """Un corps qui n'est pas {"files": {...}} donne 422, jamais une erreur 500."""
    for body in (b"pas du json", b"[]", b"{}", b'{"files": []}', b'{"files": {"a": 1}}'):
        assert client.post("/api/build", content=body).status_code == 422
