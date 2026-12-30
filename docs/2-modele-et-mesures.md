# Le modèle et ses mesures

Modèle retenu : **TinyCNN-v2-l-int8**, 30 829 paramètres, 1 591 488 multiplications par image. Les chiffres viennent de `ml/artifacts/metrics.json` et `esp32_profile.json` ; ceux du modèle précédent sont gardés dans `ml/artifacts/historique/v2-m/`.

> Toutes ces mesures portent sur des images de synthèse. Elles ne disent pas encore ce que vaut le modèle sur de vraies photos.

## Le réseau, couche par couche

![Les couches du réseau et leurs réponses](modele.png)

**Entrées** : une image 16×16 (valeurs de 0 à 127) et la distance du sonar (0 à 127 ; 127 = pas d'écho).

| Couche | Sortie | Paramètres | Multiplications | Rôle |
|---|---|---:|---:|---|
| Convolution 3×3, 16 filtres | 16×16×16 | 160 | 36 864 | contours simples |
| Convolution 3×3, 24 filtres, puis réduction par 2 | 8×8×24 | 3 480 | 884 736 | angles, marches |
| Convolution 3×3, 32 filtres, puis réduction par 2 | 4×4×32 | 6 944 | 442 368 | formes |
| Convolution 3×3, 48 filtres, puis réduction par 2 | 2×2×48 | 13 872 | 221 184 | ensembles |
| Mise à plat **+ distance** | 193 | | | l'image et le sonar se rejoignent |
| Couche dense | 32 | 6 208 | 6 176 | combine |
| Couche dense | 5 | 165 | 160 | un score par classe |
| **Total** | | **30 829** | **1 591 488** | |

La colonne « rôle » est une façon de lire le réseau, pas une mesure. Chaque convolution est suivie d'une ReLU. La confiance vient d'un softmax sur les cinq scores.

**Sur la carte, tout est entier** : poids sur 8 bits, sommes sur 32 bits. `model_inference.h` calcule deux produits en une seule multiplication, et déplie les poids en RAM au premier appel pour ne pas attendre la mémoire Flash.

**Technologies** : PyTorch pour apprendre, NumPy pour le moteur de référence, C99 pour la carte.

| Fichier (`ml/`) | Étape |
|---|---|
| `render_dataset.py` | fabriquer les images |
| `train_teacher.py` | entraîner le professeur |
| `train.py` | entraîner l'élève, enchaîner les étapes suivantes |
| `qat.py` | passer en int8 |
| `export_c.py` | écrire le C de la carte |
| `verify_c.py` | comparer C et Python |
| `../tools/measure_esp32.py`, `../tools/xtensa.py` | mesurer taille et cycles sur le vrai binaire |

## Méthode

1. **Professeur** : un réseau convolutif qui voit l'image 64×64 complète. Trop gros pour la carte, il sert à enseigner.
2. **Distillation** : l'élève, qui ne voit que 16×16, apprend à 30 % sur les étiquettes et à 70 % sur les réponses nuancées du professeur. 40 époques, graine 42.
3. **Cibles partagées** dans les zones de transition : 60 % pour la classe exacte, 40 % pour la voisine.
4. **Quantification** : normalisation fusionnée dans les convolutions, une échelle par filtre, puis 10 époques de réentraînement en arithmétique int8 simulée.
5. **Calibration** : une température, réglée sur `val`, pour que « 75 % de confiance » veuille dire quelque chose.
6. **Export C99** et comparaison bit à bit avec Python sur 8 502 entrées : 8 502 identiques.

## Résultats comparés

| Strict | Scènes de test | Bâtiment inconnu |
|---|---:|---:|
| Régression linéaire (référence, 1 290 paramètres) | 50,6 % | 42,9 % |
| Élève en virgule flottante | 90,9 % | 85,5 % |
| **Élève int8, sur la carte** | **90,9 %** | **85,5 %** |
| Professeur 64×64 | 93,7 % | 88,8 % |

La quantification ne coûte pratiquement rien. L'écart avec le professeur est surtout le prix de l'image 16×16.

### Matrices de confusion du modèle embarqué

Scènes de test :

| Vérité ↓ / réponse → | Voie libre | Escalier | Mur/Porte | Personne/Obstacle | AUTRE | Rappel | Précision |
|---|---:|---:|---:|---:|---:|---:|---:|
| Voie libre | **704** | 39 | 23 | 34 | 0 | 88,0 % | 84,6 % |
| Escalier | 57 | **726** | 10 | 7 | 0 | 90,8 % | 93,7 % |
| Mur/Porte | 21 | 4 | **727** | 41 | 7 | 90,9 % | 88,8 % |
| Personne/Obstacle | 47 | 4 | 42 | **706** | 1 | 88,2 % | 89,0 % |
| AUTRE | 3 | 2 | 17 | 5 | **773** | 96,6 % | 99,0 % |

Bâtiment inconnu :

| Vérité ↓ / réponse → | Voie libre | Escalier | Mur/Porte | Personne/Obstacle | AUTRE | Rappel | Précision |
|---|---:|---:|---:|---:|---:|---:|---:|
| Voie libre | **768** | 7 | 12 | 13 | 0 | 96,0 % | 69,3 % |
| Escalier | 147 | **537** | 58 | 58 | 0 | 67,1 % | 96,9 % |
| Mur/Porte | 28 | 4 | **750** | 18 | 0 | 93,8 % | 85,2 % |
| Personne/Obstacle | 161 | 1 | 35 | **602** | 1 | 75,2 % | 87,0 % |
| AUTRE | 5 | 5 | 25 | 1 | **764** | 95,5 % | 99,9 % |

## Choix de l'architecture

Même durée pour toutes (13 époques sur les 96 000 images), avant quantification :

| Réseau | Description | Paramètres | MAC | Test | Bâtiment | Bâtiment, tolérant |
|---|---|---:|---:|---:|---:|---:|
| v1 | architecture S4 : 2 convolutions (8, 12) | 1 841 | 37 k | 80,7 % | 77,8 % | 83,5 % |
| v2-ds | convolutions séparables | 9 141 | 114 k | 84,2 % | 79,4 % | 85,8 % |
| v2-s | 3 convolutions (12, 20, 24) | 9 121 | 237 k | 86,0 % | 81,0 % | 88,2 % |
| v2-m | 3 convolutions (16, 24, 32) | 14 909 | 373 k | 86,1 % | 81,8 % | 88,6 % |
| v2-m32 | v2-m avec une image 32×32 | 27 197 | 1 491 k | 86,8 % | 82,8 % | 89,9 % |
| **v2-l** | 4 convolutions (16, 24, 32, 48) | 30 829 | 1 591 k | 89,0 % | 84,9 % | 91,0 % |

Une première comparaison, sur la version 1 des données (25 époques), donnait déjà le même ordre de tête :

| Réseau | Test | Bâtiment |
|---|---:|---:|
| v1 | 83,0 % | 77,8 % |
| v2-ds | 85,8 % | 81,7 % |
| v2-s | 86,2 % | 80,7 % |
| v2-m | 87,8 % | 82,3 % |
| v2-m32 | 87,8 % | 82,9 % |
| v2-l | 88,9 % | 84,4 % |

Ce qu'on en retient :

- **L'architecture S4 plafonne** autour de 78 % dans un lieu inconnu, alors qu'elle atteignait 99,8 % sur ses propres images : c'était le jeu de données qui était facile.
- **Agrandir l'image ne suffit pas** : v2-m32 reçoit quatre fois plus de pixels pour un gain faible, et sa trame UART serait quatre fois plus longue.
- **Une convolution de plus rapporte davantage**, au même coût de calcul que v2-m32 et sans toucher au protocole.
- Les convolutions séparables, réputées économes, perdent ici 2 à 5 points.

## De v2-m à v2-l

v2-m a d'abord été retenu pour sa vitesse, puis remplacé : il restait sous 85 % dans le bâtiment inconnu, alors que le budget de 50 ms n'était utilisé qu'à 18 %.

| Modèle int8 | v2-m | **v2-l (retenu)** |
|---|---:|---:|
| Paramètres | 14 909 | 30 829 |
| Multiplications par image | 372 928 | 1 591 488 |
| Test, strict | 88,7 % | 90,9 % |
| Test, tolérant | 91,6 % | 93,2 % |
| Bâtiment inconnu, strict | 82,2 % | 85,5 % |
| Bâtiment inconnu, tolérant | 88,5 % | 91,9 % |
| Bâtiment : juste quand confiance ≥ 75 % | 95,1 % | 96,1 % |
| Bâtiment : images avec confiance ≥ 75 % | 76,6 % | 81,8 % |
| Test : danger annoncé « voie libre » | 1,0 % | 0,9 % |
| Bâtiment : danger annoncé « voie libre » | 2,0 % | 2,9 % |
| Bâtiment : escaliers reconnus | 55,9 % | 67,1 % |
| Tables en Flash | 15,4 Ko | 31,3 Ko |
| Programme complet en Flash | 308 Ko | 326 Ko |
| RAM globale | 53 Ko | 91 Ko |
| Cycles par inférence | 2 100 159 | 8 025 080 |
| Inférence estimée à 240 MHz | 8,8 ms | 33,4 ms |

Le gain n'est pas gratuit : l'inférence est presque quatre fois plus longue, et la part de dangers annoncés « voie libre » dans le bâtiment inconnu monte légèrement. Le vote sur trois images et la règle « jamais voie libre à moins de 50 cm » en rattrapent une partie sur la carte.

## Mesures en fonctionnement

Parcours complet de la démonstration, 23 décembre 2026, PC avec RTX 3050. Trois passages : avant la refonte de l'interface, après, puis en changeant de section pendant la marche :

| Mesure | 1ᵉʳ | 2ᵉ | 3ᵉ | Objectif |
|---|---:|---:|---:|---:|
| Situations signalées à temps | 6 sur 6 | 6 sur 6 | 6 sur 6 | 6 |
| Images traitées, toutes identiques à Python | 1 200 | 1 192 | 1 312 | 100 % |
| Capteur → alerte, médiane | 61,6 ms | 61,5 ms | 61,2 ms | |
| Capteur → alerte, 95ᵉ centile | 64,1 ms | 63,7 ms | 63,6 ms | ≤ 300 ms |
| Danger vu → alerte, vote compris (médiane) | 197 ms | 135 ms | 197 ms | ≤ 300 ms |
| Décision juste après vote | 91,8 % | 91,9 % | 90,9 % | ≥ 85 % |

Un quatrième passage s'est terminé à 5 sur 6, à cause du scénario et non de la carte : voir le [journal](3-journal.md).

Au premier passage, 135 des 143 images d'escalier ont été annoncées « Escalier » après vote.

Le temps « danger vu → alerte » varie d'un passage à l'autre : c'est la médiane de quelques alertes seulement, une par danger. Retenir 135 à 200 ms.

Si l'ordinateur est très chargé (trois navigateurs de test en même temps), la carte virtuelle peut prendre du retard et perdre des octets au démarrage. Seule sur le PC, elle n'en a perdu aucun en cinq redémarrages.

### La vidéo de démonstration

Film de 78 s relu dans la page comme n'importe quel fichier, image compressée en H.264, puis analysé par la carte virtuelle (`node tests/e2e.mjs film`). Deux passages, 1 178 et 1 176 images. Le bâtiment est celui que le modèle n'a jamais vu.

| | 1ᵉʳ | 2ᵉ |
|---|---:|---:|
| Justesse avant vote, tolérante | 98,4 % | 98,5 % |
| Justesse après vote, tolérante | 93,5 % | 93,5 % |
| Justesse après vote, stricte | 92,4 % | 92,7 % |
| Capteur → alerte (p95) | 62 ms | 66 ms |

| Délai entre l'apparition du danger et son annonce | 1ᵉʳ | 2ᵉ |
|---|---:|---:|
| Personne au milieu du couloir | 220 ms | 284 ms |
| Cartons au sol | 612 ms | 604 ms |
| Porte fermée de l'amphi | 74 ms | 0 ms |
| Escalier montant | 60 ms | 0 ms |
| Escalier descendant | 0 ms | 0 ms |
| Objectif masqué | 150 ms | 83 ms |

Zéro : la carte annonçait déjà le danger quand la vérité terrain a basculé.

Le vote fait baisser le score, et c'est voulu : quand la situation change, la carte passe un instant par AUTRE plutôt que d'annoncer trop vite une voie libre. Presque toutes les erreurs sont de ce type. Les 98 % avant vote dépassent la mesure du bâtiment inconnu (91,9 %), parce que le film suit un trajet normal, de face, alors que le jeu de test tire aussi des positions et des angles difficiles.

## À lire avant de citer ces chiffres

- **Synthèse seulement.** L'objectif O1 porte sur des données réelles.
- **La marge est mince dans le bâtiment inconnu.** Trois entraînements identiques ont donné 86,2 %, 85,5 % et 86,1 % en virgule flottante : la variation d'un essai à l'autre est du même ordre que l'avance sur l'objectif de 85 %. Le troisième, lancé par `pipeline.py`, atteint 85,8 % en int8 (91,3 % sur les scènes de test). Le modèle livré reste le deuxième, à 85,5 % : garder le meilleur tirage aurait embelli le résultat.
- **Le bâtiment inconnu n'est pas un juge parfaitement neutre.** Il n'a jamais servi à l'entraînement, mais ses erreurs ont guidé la correction des escaliers, l'angle de la caméra et le choix de v2-l.
- **Le temps ESP32 est une estimation** : cycles du vrai code machine, sans défaut de cache. À confirmer avec `micros()` sur une carte.
- **Point faible connu** : les escaliers descendants vus de biais, dont les marches disparaissent presque à 16×16.
