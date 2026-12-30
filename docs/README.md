# Guide du projet, partie par partie

VisionGuide Edge est un assistant pour personnes malvoyantes : une caméra et un sonar portés sur la poitrine, un ESP32 qui reconnaît le danger, un buzzer, un vibreur et trois LED qui préviennent. **Ce dépôt contient tout le système, avec un matériel simulé** : on peut le câbler, le programmer, le tester et le mesurer sans acheter une seule pièce.

Ce guide explique à quoi sert chaque partie, avec quoi elle est construite et où la trouver. Chaque partie a ensuite son document détaillé.

## Vue d'ensemble

```mermaid
flowchart TB
  subgraph NAV["Navigateur (TypeScript, three.js)"]
    MONDE["Monde 3D<br/>marcheur, caméra, sonar"]
    ETABLI["Établi 3D<br/>pièces, câbles, éditeur de code"]
    ECRANS["Panneaux<br/>liaison, modèle, mesures"]
  end
  subgraph SRV["Serveur local (Python, FastAPI)"]
    PASS["Passerelle<br/>64x64 vers 16x16, trame"]
    CIRC["Circuit<br/>tensions et courants"]
    COMP["Compilation<br/>g++"]
    MES["Mesures et journal"]
  end
  subgraph CARTE["Carte virtuelle (C++, un processus)"]
    COEUR["Coeur Arduino simulé<br/>horloge, UART, broches"]
    INO["visionguide.ino"]
    CNN["Réseau int8 en C99"]
  end
  subgraph ML["Entraînement (Python, PyTorch)"]
    DATA["96 000 images rendues en 3D"]
    TRAIN["Professeur, élève, int8"]
  end
  MONDE -->|"image, distance"| PASS
  ETABLI -->|"câblage"| CIRC
  ETABLI -->|"programme"| COMP
  COMP -->|"firmware"| CARTE
  PASS -->|"UART, 259 octets"| COEUR
  COEUR --- INO
  INO --- CNN
  COEUR -->|"ligne $VG"| MES
  COEUR -->|"état des broches"| CIRC
  CIRC -->|"LED, buzzer, vibreur"| ETABLI
  MES --> ECRANS
  DATA --> TRAIN
  TRAIN -->|"poids exportés"| CNN
  MONDE -.->|"même moteur 3D"| DATA
```

Tout tourne sur le PC, sans Internet. Mais **le réseau de neurones est exécuté par le programme de la carte**, pas par le serveur : c'est la règle du cahier des charges.

## Le voyage d'une image

Quinze fois par seconde :

| # | Où | Ce qui se passe | Durée typique |
|---|---|---|---:|
| 1 | Monde | La caméra de poitrine rend ce qu'elle voit ; un modèle de capteur l'abîme comme une vraie webcam. Image 64×64 en gris. Le sonar mesure la distance. | 5 ms |
| 2 | Passerelle | Moyenne par blocs de 4×4 : 16×16 pixels, valeurs de 0 à 127. Ajout d'un en-tête et d'un contrôle. | 0,2 ms |
| 3 | Câble | 259 octets à 115 200 bauds, 10 bits par octet. | 22,5 ms |
| 4 | Carte | Le programme lit les octets au fil de l'eau et vérifie le contrôle. | 2 ms |
| 5 | Modèle | Le réseau calcule cinq scores. | 33,4 ms |
| 6 | Carte | Seuil de confiance, vote sur trois images, règle de sécurité, puis LED, buzzer et vibreur. | immédiat |
| 7 | Retour | La carte envoie une ligne `$VG,...` ; le PC refait le calcul et vérifie que les nombres sont identiques. | |

Au total **64 ms** de la caméra à l'alerte pour 95 % des images. La durée du réseau sur l'ESP32 est **estimée** (voir [le modèle](2-modele-et-mesures.md)).

## Les parties

### 1. Le monde 3D : là où l'on teste
Un bâtiment virtuel avec couloir, hall, portes, deux escaliers, des passants et un marcheur équipé. Il remplace la rue : on y vérifie que le système prévient à temps, toujours dans les mêmes conditions.
**Construit avec** three.js (WebGL) et TypeScript. **Code** : `web/src/world/`. **Détails** : [Le monde 3D](6-monde-3d.md)

### 2. L'établi : le laboratoire d'électronique
Une carte ESP32, une plaque d'essai et des composants en 3D. On tire les câbles à la souris ; le courant est vraiment calculé, donc une LED mal branchée grille et un court-circuit coupe l'USB.
**Construit avec** three.js pour la vue, NumPy pour le calcul des tensions. **Code** : `web/src/bench/`, `server/circuit.py`. **Détails** : [Le laboratoire](5-laboratoire.md)

### 3. La carte virtuelle : un ESP32 sans ESP32
Un programme C++ qui imite la carte : son horloge, son port série, ses broches, ses interruptions. Le **même fichier** `visionguide.ino` se compile pour elle et pour une vraie carte.
**Construit avec** C++20 et `g++`. **Code** : `virtual_esp32/`, `server/board.py`. **Détails** : [Le laboratoire](5-laboratoire.md#la-carte-virtuelle)

### 4. Le programme embarqué
Il reçoit les images, mesure la distance, lance le réseau, vote et déclenche les alertes. On peut le modifier et le téléverser depuis la page.
**Construit avec** Arduino (C++) et C99. **Code** : `firmware/visionguide/`. **Détails** : [Le laboratoire](5-laboratoire.md#le-programme-embarqué)

### 5. Le modèle : ce qui reconnaît le danger
Un petit réseau de convolution, 30 829 paramètres, tout en entiers de 8 bits. Cinq réponses : voie libre, escalier, mur ou porte, personne ou obstacle, et « AUTRE » quand l'image est inutilisable.
**Construit avec** PyTorch, puis exporté en C99 sans aucune bibliothèque. **Code** : `ml/`. **Détails** : [Le modèle et ses mesures](2-modele-et-mesures.md)

### 6. Les données : ce sur quoi il a appris
96 000 images fabriquées par le même moteur 3D, dans des décors tirés au hasard, étiquetées par la géométrie. Le bâtiment de test n'y figure jamais.
**Construit avec** three.js dans des navigateurs sans fenêtre, pilotés par Python. **Code** : `ml/render_dataset.py`, `web/src/datagen.ts`. **Détails** : [Les données](1-donnees.md)

### 7. Le serveur : le PC qui relie tout
Il réduit les images, parle à la carte, résout le circuit, compile le programme, mesure et enregistre.
**Construit avec** Python, FastAPI et WebSocket. **Code** : `server/`. **Détails** : [Le serveur et la liaison](7-serveur-et-liaison.md)

### 8. L'interface
Une bande jaune, inspirée des bandes de guidage pour aveugles, suit le trajet de l'image en cinq arrêts : Monde, Liaison, Carte, Modèle, Mesures.
**Construit avec** TypeScript et CSS, sans framework ; CodeMirror pour l'éditeur. **Code** : `web/src/`. **Détails** : [L'interface](4-interface.md)

### 9. Les essais
82 tests Python (circuit, protocole, carte, serveur, modèle) et 10 scénarios joués dans un vrai navigateur, à la souris.
**Construit avec** pytest et Node.js. **Code** : `tests/`.

### 10. Le film
2 min 20 pour présenter le projet, monté et sonorisé par programme. **[Le voir sur YouTube](https://youtu.be/bqCBvHKB0Ps)**
**Code** : `video/`. **Détails** : [Direction du film](../video/DIRECTION.md)

## Les technologies, et pourquoi

| Technologie | Sert à | Pourquoi celle-ci |
|---|---|---|
| **Arduino / C++** | programme de la carte | celui d'un vrai ESP32, réutilisable tel quel |
| **C99** | calcul du réseau | aucune bibliothèque, aucune mémoire allouée : lisible et portable |
| **C++20, g++ (MinGW-w64)** | carte virtuelle | exécute le programme non modifié, à vitesse réelle |
| **Python 3.11+** | serveur et entraînement | un seul langage pour la passerelle, les mesures et le modèle |
| **FastAPI, Uvicorn, WebSocket** | dialogue navigateur ↔ PC | images et mesures en continu, dans les deux sens |
| **NumPy** | circuit, moteur int8 de référence | calcul exact, facile à comparer au C |
| **PyTorch** | entraînement | distillation et quantification simulée ; inutile pour lancer le laboratoire |
| **TypeScript, three.js, Vite** | monde 3D, établi, interface | 3D dans le navigateur, sans rien installer |
| **CodeMirror 6** | éditeur du programme | couleurs, erreurs affichées sur la bonne ligne |
| **Atkinson Hyperlegible** | caractères | dessinés pour les lecteurs malvoyants |
| **arduino-cli, interpréteur Xtensa maison** | taille et cycles sur ESP32 | mesurer le vrai binaire sans avoir la carte |
| **pytest, Chrome piloté par Node.js** | essais | vérifier le système entier, clics compris |

## Par où commencer

| Vous voulez | Lisez ou faites |
|---|---|
| Voir le projet marcher | double-clic sur `start.bat`, puis **Lancer la démonstration** |
| Comprendre l'électronique | [Le laboratoire](5-laboratoire.md) |
| Comprendre l'intelligence artificielle | [Les données](1-donnees.md), puis [Le modèle](2-modele-et-mesures.md) |
| Modifier le bâtiment ou le parcours | [Le monde 3D](6-monde-3d.md) |
| Suivre un octet du PC à la carte | [Le serveur et la liaison](7-serveur-et-liaison.md) |
| Savoir ce qui a échoué et pourquoi | [Le journal](3-journal.md) |
| Passer à une vraie carte | [README](../README.md#passer-à-une-vraie-carte) |

## Mots utiles

| Mot | Sens |
|---|---|
| **Trame** | un paquet d'octets avec un début, un contenu et un contrôle |
| **XOR** | contrôle d'un octet : s'il ne correspond pas, la trame est jetée |
| **int8** | nombre entier sur 8 bits, de −128 à 127 : quatre fois plus petit qu'un nombre à virgule |
| **Quantification** | passer un réseau de la virgule flottante à l'int8 |
| **Distillation** | un gros réseau enseigne à un petit |
| **Inférence** | un calcul du réseau, pour une image |
| **Vérité terrain** | la bonne réponse, connue parce que le monde est virtuel |
| **p95** | valeur que 95 % des mesures ne dépassent pas |
| **Vote** | la décision est celle de deux images sur les trois dernières |

## Ce qui reste à prouver

Le modèle n'a vu que des images de synthèse, et la carte est virtuelle. Les deux prochaines étapes sont une collecte d'images réelles (S5) et un essai sur un vrai ESP32. Les limites sont détaillées dans le [README](../README.md#limites-connues).
