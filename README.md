![VisionGuide](web/src/brand/visionguide-full.svg)

# VisionGuide Edge : laboratoire virtuel

Assistant visuel portable pour personnes malvoyantes, groupe **INTERCON** (4IA5, ESPRIT).
Une caméra portée sur la poitrine regarde devant, un ESP32 reconnaît le danger et prévient par un buzzer, un vibreur et trois LED.

Ce dépôt remplace tout le matériel par une simulation qui se comporte comme lui : on câble les pièces en 3D, on modifie le programme de la carte, on voit passer chaque octet entre le PC et l'ESP32, et on teste l'ensemble en marchant dans un bâtiment virtuel.

![Le monde de test pendant la démonstration, avec l'établi en petite fenêtre](docs/monde.png)

## Démarrer

Double-cliquer sur `start.bat`, ou :

```powershell
python -m pip install -r requirements.txt
python lancer.py
```

La page s'ouvre sur `http://127.0.0.1:8321`. Il faut Python 3.11+ et `g++` (MinGW-w64), qui compile le firmware pour la carte virtuelle. L'interface est déjà construite dans `web/dist`, et le modèle est déjà entraîné. Rien ne sort du PC.

Cliquer sur **Lancer la démonstration** : un piéton guidé uniquement par le buzzer et le vibreur traverse le bâtiment en six étapes (personne, carton, porte, escalier qui monte, escalier qui descend, objectif masqué). Un bilan s'affiche à la fin.

## Ce qu'on peut faire

La bande jaune en haut de l'écran suit le trajet d'une image, de la caméra à l'alerte. Chaque arrêt affiche son temps en direct ; les touches `1` à `5` y mènent aussi.

| Arrêt | Actions |
|---|---|
| **Monde** | Marcher (ZQSD ou flèches), salir, masquer ou éblouir l'objectif, lancer la démonstration. Ou remplacer le monde par une **vidéo** ou la **webcam**. |
| **Liaison** | Chaque trame PC → carte et carte → PC, octet par octet, avec son contrôle XOR et le temps passé à chaque étape. Changer le débit du câble. |
| **Carte** | Tirer un câble d'une borne à l'autre, débrancher, déplacer ou ajouter une pièce, annuler (Ctrl+Z). La liste de câblage dit ce qui manque ou ce qui est sur la mauvaise broche. Un court-circuit coupe l'USB, une LED sans résistance grille. Modifier `visionguide.ino`, compiler, téléverser ; les erreurs s'affichent sur la bonne ligne. Moniteur série. |
| **Modèle** | Les couches du réseau, leurs activations en direct, les sorties et le vote. |
| **Mesures** | Objectifs du cahier des charges, matrice de confusion, dérive, comparaison d'architectures. |

| | |
|---|---|
| ![Carte](docs/carte.png) | ![Modèle](docs/modele.png) |
| ![Liaison](docs/liaison.png) | ![Mesures](docs/mesures.png) |

## Architecture

```mermaid
flowchart LR
  subgraph PC
    W[Monde 3D, vidéo ou webcam<br/>image 64×64] --> G[Passerelle Python<br/>16×16, 0..127]
  end
  G -- "UART 115200 bauds<br/>259 octets, 22 ms" --> F
  subgraph ESP32[ESP32 virtuel]
    F[visionguide.ino] --> M[CNN int8 en C99] --> V[seuil 0,75<br/>vote sur 3]
  end
  S[HC-SR04] --> F
  V --> A[buzzer, vibreur, 3 LED]
  V -- "ligne $VG" --> G
```

**Le modèle tourne sur la carte, pas sur le PC**, comme l'impose le cahier des charges. Le PC sert de caméra et de passerelle. Il recalcule aussi chaque réponse avec le moteur Python de référence, uniquement pour vérifier que la carte donne exactement les mêmes nombres.

### Qu'est-ce qui est réel, qu'est-ce qui est simulé ?

| Élément | Dans ce projet |
|---|---|
| Programme de la carte | **Réel** : le même `.ino` se compile pour un vrai ESP32 (cœur Arduino officiel) et pour la carte virtuelle. |
| Calcul du modèle | **Réel** : même code C99 entier, mêmes résultats au bit près. |
| Taille Flash et RAM | **Réelle** : mesurée sur le binaire produit par le compilateur ESP32. |
| Temps d'inférence | **Estimé** : le code machine Xtensa est exécuté instruction par instruction par `tools/xtensa.py`, qui compte les cycles sans défaut de cache. À confirmer avec `micros()` sur une vraie carte. |
| Liaison série | Simulée à la bonne vitesse : 10 bits par octet, tampon de réception limité, octets perdus s'il déborde. |
| Circuit | Simulé par analyse nodale : tensions et courants calculés à partir des câbles posés. |
| HC-SR04 | Simulé : impulsion TRIG, durée d'ECHO, cône, surfaces obliques qui ne renvoient rien. |
| Images | Rendu 3D passé dans un modèle de capteur (exposition, bruit, flou, vignettage), ou vraie webcam. |

## Documentation

- [Les données](docs/1-donnees.md) : fabrication, étiquetage, versions, collecte réelle
- [Le modèle et ses mesures](docs/2-modele-et-mesures.md) : méthode, comparaisons, matrices de confusion, limites
- [Journal du projet](docs/3-journal.md) : approches, pannes, corrections, pistes abandonnées
- [L'interface](docs/4-interface.md) : direction artistique, navigation, logo

## Le modèle

`TinyCNN-v2-l`, 30 829 paramètres, 1 591 488 multiplications par image : quatre convolutions 3×3 (16, 24, 32, 48 canaux), une couche de 32 neurones qui reçoit aussi la distance du sonar, cinq sorties.

1. **Données** : 96 000 images rendues dans des décors tirés au hasard. Le bâtiment de la démonstration n'y figure jamais.
2. **Distillation** : un réseau plus gros, qui voit l'image 64×64, enseigne au petit, qui ne voit que 16×16.
3. **Quantification** : réentraînement en int8 (QAT), puis export en C99 sans virgule flottante dans les couches.
4. **Vérification** : le C et Python sont comparés sur 8 502 entrées, sorties identiques exigées.

### Résultats

| | Scènes de test | Bâtiment inconnu |
|---|---:|---:|
| **Modèle sur la carte (int8), strict** | **90,9 %** | **85,5 %** |
| Modèle sur la carte (int8), tolérant | 93,2 % | 91,9 % |
| Quand il est sûr de lui (confiance ≥ 75 %), tolérant | 97,0 % | 96,1 % |
| Part des images où il est sûr de lui | 84,9 % | 81,8 % |
| Danger annoncé « voie libre » (hors transitions) | 0,9 % | 2,9 % |
| Même réseau en virgule flottante, strict | 90,9 % | 85,5 % |
| Référence linéaire, strict | 50,6 % | 42,9 % |
| Professeur 64×64 (trop gros pour la carte), strict | 93,7 % | 88,8 % |

- *Strict* : une seule réponse est acceptée. *Tolérant* : aux frontières entre deux situations (par exemple un escalier juste au-delà de la distance d'alerte), les deux réponses voisines le sont.
- Le bâtiment inconnu est le chiffre le plus honnête : décor, textures et disposition que le modèle n'a jamais vus.
- **Ces mesures portent sur des images de synthèse.** L'objectif O1 (85 % sur données réelles) reste à démontrer avec la collecte S5 ci-dessous.

### Objectifs du cahier des charges

| Exigence | Cible | Mesuré | |
|---|---|---|---|
| Justesse, scènes de test | ≥ 85 % | 90,9 % | atteint |
| Justesse, bâtiment inconnu | ≥ 85 % | 85,5 % | atteint |
| Tables du modèle | ≤ 500 Ko | 31,3 Ko | atteint |
| Programme complet en Flash | ≤ 500 Ko | 326 Ko | atteint |
| RAM globale | ≤ 240 Ko | 91 Ko | atteint |
| Inférence sur ESP32 (estimée) | ≤ 50 ms | 33,4 ms | atteint |
| Capteur → alerte, par image (p95, sur ce PC) | ≤ 300 ms | 64 ms | atteint |
| Danger vu → alerte, vote compris (médiane) | ≤ 300 ms | 197 ms | atteint |
| C identique à Python | 100 % | 8502 / 8502 | atteint |

## Données réelles (S5)

1. Source **Webcam**, choisir la classe, la personne et le lieu, puis **Enregistrer l'image**. Les fichiers vont dans `data/real`, jamais sur Internet.
2. `python ml/real_data.py --test etudiant6` met une personne entière de côté et mesure le modèle actuel sur elle.
3. `python pipeline.py --real` réentraîne avec ces images et refait toutes les vérifications.

Il faut au moins 200 images par classe et l'accord des personnes filmées.

## Pipeline et tests

```powershell
python pipeline.py
```

enchaîne entraînement, quantification, export C99, vérification C = Python, mesure du binaire ESP32 et tests ; il s'arrête à la première erreur. Compter dix minutes sur une RTX 3050. `--tout` refait aussi le rendu des images. Il faut en plus `requirements-dev.txt`, un GPU NVIDIA de préférence, et `arduino-cli` avec le cœur `esp32:esp32` (sinon `--sans-esp32`).

```powershell
python -X utf8 -m pytest -q tests
```

```powershell
node tests/e2e.mjs parcours
```

Le premier teste circuit, protocole, carte, serveur et modèle. Le second pilote un vrai navigateur ; scénarios : `navigation`, `accessibilite`, `parcours`, `cablage`, `code`, `sources`, `departs`.

## Passer à une vraie carte

Le câblage de référence de l'établi est celui à reproduire. ECHO sort en 5 V : garder le pont diviseur 1 kΩ / 2 kΩ. Puis :

```powershell
arduino-cli compile --upload -b esp32:esp32:esp32 -p COM3 firmware/visionguide
```

La passerelle ne parle pour l'instant qu'à la carte virtuelle : brancher une vraie carte demande de remplacer `server/board.py` par un port série (même protocole, mêmes trames).

**À corriger dans le firmware S4** : il attend 259 octets alors que le tampon de réception de l'ESP32 en contient 256 par défaut, donc aucune image du PC n'est jamais acceptée. Ici, `Serial.setRxBufferSize(1024)` est appelé avant `Serial.begin`. Le test `tests/test_board.py` reproduit le défaut.

## Limites connues

- Mesures sur images de synthèse uniquement (voir plus haut).
- Les escaliers qui descendent restent le point faible : à 16×16 pixels, leurs marches se voient à peine, surtout de biais. Dans le bâtiment inconnu, 67 % des images d'escalier sont reconnues du premier coup, sans compter le vote.
- Le sonar regarde droit devant : il ne voit pas une marche qui descend. Un second capteur de distance orienté vers le sol serait l'amélioration la plus utile.
- C'est un prototype pédagogique. Il ne remplace ni la canne ni un dispositif médical.

## Organisation

```
firmware/visionguide/   programme de la carte, moteur int8 et poids (générés)
virtual_esp32/          cœur Arduino pour PC : horloge, UART, GPIO, PWM, HC-SR04
server/                 passerelle, circuit, carte, mesures, API
web/                    interface 3D (three.js, TypeScript)
ml/                     rendu des données, entraînement, quantification, export C99
tools/                  mesure du binaire ESP32, interpréteur Xtensa
tests/                  pytest et essais dans le navigateur
docs/                   données, mesures, journal, interface
```
