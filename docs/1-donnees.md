# Les données

Toutes les images d'entraînement sont **de synthèse**, rendues par le même moteur 3D que le monde de test. Aucune photo n'a été téléchargée. La mesure sur images réelles (objectif O1, étape S5) reste à faire : voir la fin de ce document.

## Les quatre jeux

| Jeu | Images | Scènes | Rôle | Zones de transition | Sans écho sonar |
|---|---:|---:|---|---:|---:|
| `train` | 96 000 | 7 832 | apprendre | 8,9 % | 22 % |
| `val` | 3 000 | 243 | choisir l'époque, calibrer la confiance | 8,6 % | 23 % |
| `test` | 4 000 | 326 | mesurer sur des décors du même genre | 9,0 % | 24 % |
| `building` | 4 000 | 1 | mesurer dans le bâtiment de la démonstration, **jamais appris** | 21,9 % | 37 % |

Chaque jeu contient exactement 20 % d'images par classe. Les scènes ne sont jamais partagées entre deux jeux : chaque lot part de sa propre graine (1 à 16, 101, 201, 301), donc le rendu est reproductible.

Un enregistrement = image 64×64 en niveaux de gris, classe, classe voisine acceptable, drapeau de transition, défaut d'objectif, distance du sonar, numéro de scène.

## Comment une image est fabriquée

1. **Décor au hasard** (`web/src/world/randomScene.ts`) : couloir ou salle, dimensions, matières, portes, piliers, éclairage. Au fond : mur, porte, escalier montant, escalier descendant ou passage ouvert. Personnes et objets placés au hasard.
2. **Caméra de poitrine** : hauteur 1,05 à 1,60 m, champ 52 à 74°, inclinaison et roulis variés, souvent tournée vers un danger entre 0,35 et 3,6 m.
3. **Capteur imparfait** (`web/src/world/sensor.ts`) : exposition automatique, gamma, contraste, flou, bougé, bruit, vignettage.
4. **Sonar** : cône HC-SR04, 2 à 400 cm. Une surface dure vue de biais ne renvoie rien, comme en vrai.
5. **Augmentation à l'entraînement** : miroir, zoom, petite rotation, contraste, bruit, et 12 % d'échos effacés pour que le réseau ne dépende pas du sonar.

## La règle d'étiquetage

L'étiquette vient de la géométrie, pas d'un jugement à l'œil. 225 rayons partent de la caméra ; on garde ce qui se trouve dans le passage du piéton et on retient le danger le plus proche.

| Classe | Condition |
|---|---|
| Escalier | **bord** de l'escalier à moins de 2,3 m, dans un passage de ± 42 cm |
| Personne/Obstacle | à moins de 2,3 m, dans un passage de ± 42 cm |
| Mur/Porte | à moins de 1,5 m, face au piéton |
| AUTRE | image inutilisable : objectif masqué, noir, ébloui, flou, sale ou boîtier penché |
| Voie libre | rien de tout cela |

**Zones de transition.** La règle est appliquée trois fois : normale, plus stricte, plus large. Si les réponses diffèrent, l'image est à la frontière de deux classes : les deux réponses sont enregistrées. D'où deux mesures partout : *strict* (une seule réponse admise) et *tolérant* (les deux admises aux frontières).

## Versions successives

| Version | Images d'entraînement | Ce qui a changé | Pourquoi |
|---|---:|---|---|
| S4 (dépôt précédent) | 2 000 | images dessinées très simples | la V1 y atteignait 99,8 % : trop facile pour départager quoi que ce soit |
| 1 | environ 48 000 | premier rendu 3D complet | |
| 2 (actuelle) | 96 000 | escaliers étiquetés par leur bord, nez de marche visibles en descente, caméra inclinée de 22° au lieu de 11° | l'escalier descendant était étiqueté « voie libre » à 1 m du vide |

Les jeux de test ont été refaits avec la version 2 : les scores des versions 1 et 2 ne sont donc pas exactement comparables.

## Refaire les données

```powershell
python ml/render_dataset.py --parallel 5
```

Environ dix minutes sur RTX 3050. Un navigateur qui se bloque est relancé avec la même graine, donc avec les mêmes images.

## Images réelles (S5)

La source **Webcam** enregistre des images 64×64 dans `data/real/<classe>/`, avec la personne, le lieu et la distance. `ml/real_data.py --test <personne>` met une personne entière de côté pour la mesure. Cible : au moins 200 images par classe, six étudiants, un réservé au test, avec leur accord. Cet outil a été essayé sur de fausses « personnes » fabriquées à partir d'images de synthèse ; **aucune image réelle n'a encore été collectée**.
