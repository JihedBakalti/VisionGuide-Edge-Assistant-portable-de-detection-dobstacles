# Le serveur et la liaison

Le serveur est le PC de l'utilisateur. Il relie la page web, le circuit, la carte virtuelle et les mesures.

![Une trame, octet par octet](liaison.png)

**Technologies** : Python 3.11+, FastAPI, Uvicorn, WebSocket, NumPy. **Code** : `server/`

| Fichier | Rôle |
|---|---|
| `app.py` | les adresses web, le WebSocket, la sécurité |
| `lab.py` | le chef d'orchestre : reçoit une image, l'envoie à la carte, distribue la réponse |
| `gateway.py` | la réduction de l'image et le format des trames |
| `circuit.py` | le calcul électrique ([détails](5-laboratoire.md#le-circuit)) |
| `board.py` | la compilation et le processus de la carte ([détails](5-laboratoire.md#la-carte-virtuelle)) |
| `metrics.py` | les mesures en direct et le journal |

## Le câble : PC vers carte

259 octets par image :

| Octets | Contenu | Pourquoi |
|---|---|---|
| 0 et 1 | `0xAA 0x55` | marquent le début. Un pixel ne dépasse jamais 127 (`0x7F`), donc `0xAA` ne peut pas être un pixel |
| 2 à 257 | 256 pixels, de 0 à 127, ligne par ligne | l'image 16×16 |
| 258 | XOR des 256 pixels | détecte une image abîmée |

À 115 200 bauds, un octet prend 10 bits : 259 × 10 / 115 200 = **22,5 ms**. Si le câble est encore occupé quand une nouvelle image arrive, elle est abandonnée : mieux vaut une image fraîche qu'une file d'attente.

> **Un piège réel.** Le tampon de réception de l'ESP32 contient 256 octets par défaut, soit moins qu'une trame. Le programme l'agrandit avec `Serial.setRxBufferSize(1024)` **avant** `Serial.begin`.

## Le câble : carte vers PC

Une ligne de texte par image, lisible dans le moniteur série :

```
$VG,n,xor,brute,decision,confiance,distance_mm,distance_q,inference_us,l0,l1,l2,l3,l4
```

| Champ | Sens |
|---|---|
| `n` | numéro de la trame |
| `xor` | contrôle de l'image reçue : permet de savoir à quelle image répond la carte |
| `brute` | réponse du réseau, de 0 à 4 |
| `decision` | réponse après seuil, vote et règle de sécurité |
| `confiance` | en millièmes |
| `distance_mm` | distance du sonar |
| `distance_q` | la même, telle que le réseau la voit : 0 à 127, et 127 sans écho |
| `inference_us` | durée du calcul |
| `l0` à `l4` | les cinq scores du réseau |

Classes : 0 voie libre, 1 escalier, 2 mur ou porte, 3 personne ou obstacle, 4 AUTRE.

## Le contrôle « C = Python »

À chaque réponse, le serveur recalcule l'image avec le moteur de référence (`ml/int8_engine.py`) et compare les cinq scores. Ils doivent être **identiques**, pas seulement proches. Ce calcul ne sert qu'à vérifier : la décision reste celle de la carte.

## Le navigateur et le serveur

Un seul WebSocket, `/ws`.

| Sens | Message | Contenu |
|---|---|---|
| page → PC | image (binaire) | en-tête de 16 octets (bonne réponse, distance, temps de capture), puis 64×64 pixels |
| page → PC | `circuit` | les pièces et les câbles |
| page → PC | `power`, `reset`, `baud`, `replace` | interrupteur, redémarrage, vitesse du câble, LED à remplacer |
| PC → page | `packet` | l'image 16×16 envoyée à la carte |
| PC → page | `telemetry` | la réponse, les durées, les activations du réseau |
| PC → page | `io` | courant des LED, son du buzzer, vibreur, état des broches |
| PC → page | `circuit` | erreurs de câblage et liaisons trouvées |
| PC → page | `serial` | lignes du moniteur série |
| PC → page | `metrics` | les mesures en direct |

Si deux pages sont ouvertes, **une seule pilote** la carte ; l'autre regarde et peut prendre la main.

Adresses web :

| Adresse | Rôle |
|---|---|
| `GET /api/health` | état du serveur et de la carte |
| `GET /api/report` | résultats de l'entraînement et mesures ESP32 |
| `GET /api/firmware/original` | le programme d'origine |
| `POST /api/build` | compile et téléverse un programme |
| `POST /api/samples` | enregistre une image réelle (S5) |

## Les mesures

| Mesure | Comment |
|---|---|
| Latence | capture + passerelle + câble + attente + calcul, image par image ; médiane et p95 sur les 600 dernières |
| Justesse | avant et après vote, comparée à la bonne réponse du monde 3D |
| Danger vu → alerte | de la première image où le réseau reconnaît le danger jusqu'à la décision |
| Fausses alertes | par tranche de 10 minutes de marche |
| Dérive | alarme si plus de 20 % de réponses AUTRE sur 5 minutes |

Chaque image laisse une ligne dans `logs/session-<date>.csv`. Ce dossier reste sur le PC et n'est pas dans le dépôt.

## Sécurité

Ce serveur **compile et exécute du code**. Il n'écoute donc que sur `127.0.0.1`, et refuse toute page qui ne vient pas de ce PC (en-têtes `Host` et `Origin` vérifiés). Ne pas l'exposer sur un réseau.

## Vérifier

```powershell
python -X utf8 -m pytest -q tests/test_protocol.py tests/test_api.py tests/test_metrics.py
```
