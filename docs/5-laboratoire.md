# Le laboratoire : établi, circuit, carte et programme

Le laboratoire remplace le matériel. Il se compose de quatre morceaux qui s'enchaînent : on **câble** des pièces en 3D, un **circuit** calcule les tensions, une **carte virtuelle** exécute le programme, et le **programme** est celui d'un vrai ESP32.

![L'établi et l'éditeur de programme](carte.png)

## L'établi en 3D

**Technologies** : three.js, TypeScript. **Code** : `web/src/bench/`

| Fichier | Rôle |
|---|---|
| `circuit.ts` | les pièces, les bornes, les trous de la plaque, le câblage de référence, annuler et rétablir |
| `meshes.ts` | la forme 3D de chaque pièce, sérigraphie comprise |
| `view.ts` | la caméra, la souris, les câbles souples, les repères d'erreur |

Pièces disponibles : carte ESP32 à 38 broches, plaque d'essai de 30 colonnes avec ses rails, capteur HC-SR04, LED, résistances, buzzer piézo, vibreur à transistor. Les dimensions sont en centimètres et le pas des broches est le vrai : 2,54 mm.

Le câblage est enregistré dans le navigateur ; on retrouve son établi en revenant.

### Câblage de référence

| Broche | Relié à | Remarque |
|---|---|---|
| GPIO 5 | HC-SR04 TRIG | déclenche la mesure |
| GPIO 18 | HC-SR04 ECHO | par un pont diviseur 1 kΩ / 2 kΩ : ECHO sort en 5 V, la broche n'en supporte que 3,6 |
| GPIO 25 | buzzer | signal carré, une fréquence par danger |
| GPIO 33 | vibreur, entrée IN | le module a son propre transistor |
| GPIO 26, 27, 14 | LED verte, orange, rouge | 220 Ω en série chacune |
| 5V, GND | rails de la plaque | alimentation du capteur et du vibreur |

## Le circuit

**Technologies** : Python, NumPy. **Code** : `server/circuit.py`

Rien n'est comparé à un schéma « juste ». À chaque changement :

1. Les bornes reliées par un câble ou une bande de la plaque sont regroupées en **nœuds**.
2. Chaque pièce devient un petit modèle électrique : une résistance, une source de tension, une diode avec son seuil.
3. On résout le système `G · v = i` (**analyse nodale**) : on obtient la tension de chaque nœud et le courant de chaque pièce.
4. Les LED et le transistor changent d'état selon le résultat ; on recommence jusqu'à ce que plus rien ne bouge.

Les comportements réels en découlent :

| Situation | Conséquence |
|---|---|
| LED traversée par plus de 30 mA | elle grille, et reste grillée jusqu'à son remplacement |
| Plus de 0,5 A sur le 5 V | le port USB coupe l'alimentation, la carte s'éteint |
| Plus de 0,6 A sur le 3,3 V | le régulateur se met en sécurité |
| LED à l'envers | elle ne s'allume pas, et l'établi dit pourquoi |
| ECHO relié sans pont diviseur | avertissement : tension trop forte pour la broche |

Pour savoir **quelle broche commande quoi**, le programme active chaque broche une par une et regarde ce qui réagit. La liste de câblage affichée vient de là.

## La carte virtuelle

**Technologies** : C++20, `g++`. **Code** : `virtual_esp32/`, `server/board.py`

Une carte = un processus du PC. `Arduino.h` et `core.cpp` fournissent les mêmes fonctions que le cœur Arduino officiel (`digitalWrite`, `millis`, `Serial`, `tone`, `attachInterrupt`...), mais elles agissent sur une carte simulée.

| Élément | Comment il est imité |
|---|---|
| **Temps** | une horloge virtuelle en microsecondes. Elle ne va jamais plus vite que le temps réel, et rattrape son retard si Windows suspend le processus |
| **Calcul du réseau** | le PC le fait bien plus vite qu'un ESP32 : l'horloge avance donc du nombre de cycles mesuré sur le vrai binaire (8 025 080 cycles, à 240 MHz) |
| **Port série** | chaque octet arrive après ses 10 bits. Le tampon a une taille limitée et perd des octets s'il déborde. Deux vitesses différentes aux deux bouts donnent des octets faux |
| **HC-SR04** | une impulsion TRIG d'au moins 10 µs lance l'écho ; ECHO reste haut le temps de l'aller-retour du son, ou 38 ms sans obstacle |
| **Interruptions** | déclenchées à l'instant exact des fronts d'ECHO |
| **Plantage** | message « Guru Meditation Error », puis redémarrage ; arrêt après trois redémarrages de suite |

La carte et le serveur échangent des lignes de texte : `R` pour des octets reçus, `D` pour la distance, `G` pour une broche qui change, `T` pour des octets envoyés... La liste complète est en tête de `core.cpp`.

### Du code à la carte

Quand on clique sur **Compiler et téléverser** (ou Ctrl+S) :

1. `board.py` prépare le fichier `.ino` comme l'IDE Arduino : ajout de `Arduino.h` et des prototypes de fonctions.
2. `g++` compile. Les erreurs reviennent dans l'éditeur, sur la bonne ligne.
3. Le binaire remplace celui qui tournait, et la carte redémarre.

Une compilation déjà faite est réutilisée.

## Le programme embarqué

**Technologies** : Arduino (C++), C99. **Code** : `firmware/visionguide/`

| Fichier | Rôle |
|---|---|
| `visionguide.ino` | le programme, écrit à la main |
| `model_inference.h` | le calcul du réseau, généré par `ml/export_c.py` |
| `model_weights.h` | les poids du réseau, générés eux aussi |

Au démarrage, la carte fait un **auto-test** : elle calcule une image connue et compare au résultat de Python. Si un seul nombre diffère, la LED rouge clignote et rien d'autre ne démarre.

Ensuite, la boucle ne se bloque jamais. Elle fait tourner quatre tâches :

1. **Recevoir** les octets et reconstituer la trame. Une trame abîmée est jetée.
2. **Mesurer** la distance toutes les 60 ms. L'écho est chronométré par interruption, car `pulseIn()` figerait la carte jusqu'à 25 ms.
3. **Décider**, à chaque trame valide :
   - le réseau donne une réponse et une confiance ;
   - sous **75 %** de confiance, la réponse devient AUTRE ;
   - la décision est celle de **deux images sur trois** ; trois avis différents donnent AUTRE ;
   - à **moins de 50 cm** d'un obstacle, jamais « voie libre ».
4. **Prévenir**, avec un rythme différent par danger :

| Décision | LED | Son | Rythme | Vibreur |
|---|---|---|---|---|
| Voie libre | verte | aucun | | non |
| Escalier | rouge | 2 200 Hz | aigu et rapide | oui |
| Mur / Porte | orange | 900 Hz | grave et lent | oui |
| Personne / Obstacle | orange | 1 500 Hz | double bip | oui |
| AUTRE | aucune | 600 Hz | un rappel par seconde | non |

**Si la caméra se tait** plus d'une seconde, le sonar assure seul la protection de base : il signale un obstacle à moins de 1,20 m.

## Vérifier

```powershell
python -X utf8 -m pytest -q tests/test_circuit.py tests/test_board.py
```

```powershell
node tests/e2e.mjs cablage
```

## Limites

- Le circuit ne simule ni condensateur ni bruit électrique : il calcule des états stables.
- Seules les fonctions Arduino utiles au projet existent. Ni Wi-Fi, ni Bluetooth, ni seconde unité de calcul.
- Le temps du réseau est mesuré sur le code machine, sans les défauts de cache d'une vraie carte.
