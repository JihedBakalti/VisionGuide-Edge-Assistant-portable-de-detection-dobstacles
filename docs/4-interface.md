# L'interface

## L'idée : la bande de guidage

Dans une gare, une bande jaune en relief guide les personnes aveugles : des **nervures** disent « avancez », des **plots** disent « attention ». L'application reprend ce langage. La bande jaune en haut de l'écran est la navigation, et elle suit le trajet réel d'une image.

| Arrêt | Ce qu'on y fait | Temps affiché |
|---|---|---|
| **Monde** | marcher, lancer la démonstration, brancher une vidéo ou une webcam | capture |
| **Liaison** | voir les 259 octets partir et la réponse revenir, changer le débit | passerelle et câble, aller |
| **Carte** | câbler, modifier le programme, lire le moniteur série | attente et réponse |
| **Modèle** | regarder chaque couche du réseau réagir, puis le vote | inférence |
| **Mesures** | comparer aux exigences du cahier des charges | total, capteur → alerte |

Chaque arrêt porte ses propres millisecondes, mesurées en direct. Les nervures avancent quand la carte tourne et s'arrêtent quand elle est coupée.

## Ce qui relie les sections

- **Les deux vues 3D ne disparaissent jamais** (écran d'au moins 900 px de large). Quand on passe du monde à la carte, le monde se réduit dans une petite fenêtre ; un clic dessus y ramène. On voit donc la LED s'allumer au moment où le piéton rencontre l'obstacle.
- **La caméra voyage** : de l'établi au câble USB, puis au-dessus de la puce.
- **Les liens suivent la donnée** : « Voir la trame » mène à la liaison, « Pourquoi ? » au réseau, chaque exigence à la section qui l'explique, chaque liaison du câblage à sa ligne dans le programme.
- Touches `1` à `5`, bouton Précédent du navigateur et adresses directes (`#modele`) fonctionnent.

## Les règles

1. **Ce qui est en relief se presse, ce qui est plat s'écoute.** Un bouton a une épaisseur et s'enfonce ; une information n'en a jamais.
2. **Trois couleurs de fond** : encre `#0B0C12`, celle du logo interCon ; jaune tactile `#FFC400` ; blanc et pierre.
3. **Les couleurs de classe ne servent qu'aux classes**, toujours avec un pictogramme et un nom : jamais la couleur seule.
4. **Dans les chronologies**, l'encre calcule, le jaune voyage sur le câble, le gris attend.
5. **Les titres sont des résultats** : « 259 octets partent, 47 reviennent », « Libre, sûr à 99 % ».

**Caractères** : Atkinson Hyperlegible Next et Mono, dessinés avec le Braille Institute pour les lecteurs malvoyants (licence OFL). Le zéro barré et les formes distinctes de `I`, `l` et `1` servent aussi à lire du code et des trames.

**Accessibilité** : contraste d'au moins 4,5:1 et repère de sélection au clavier vérifiés sur les cinq sections par `node tests/e2e.mjs accessibilite`, tout au clavier sauf le glisser-déposer des câbles, animations coupées si le système le demande.

## Le logo VisionGuide

![VisionGuide](../web/src/brand/visionguide-full.svg)

Le **V** est à la fois l'initiale, le champ de la caméra et le balayage de la canne. Le **point** est la pupille, et l'obstacle repéré. L'**arc** est la paupière, et l'écho du sonar. Les traits effilés et le lettrage géométrique en font le frère du logo interCon.

| Fichier (`web/src/brand/`) | Usage |
|---|---|
| `visionguide.svg` | en-tête |
| `visionguide-full.svg` | ouverture, documents, avec la signature |
| `visionguide-mark.svg` | symbole seul |
| `../../public/icon.svg` | icône d'onglet |
| `intercon.svg`, `intercon-compact.svg` | logo fourni par le groupe, vectorisé sans être redessiné |

Le symbole se redessine avec `tools/logo.py`. Sur fond jaune, le point passe à l'encre.

## Ce qui n'a pas changé

Le bâtiment de test garde exactement son apparence, jusqu'à la police de ses panneaux : la caméra les voit, et les scores du modèle ont été mesurés dessus.
