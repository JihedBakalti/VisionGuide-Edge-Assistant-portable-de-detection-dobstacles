# Le monde 3D : bâtiment, capteurs et marcheur

Le monde 3D joue trois rôles : il **remplace la rue** pour tester, il **fabrique les images** d'entraînement, et il **connaît la bonne réponse** à chaque instant, ce qui permet de noter le système en direct.

![Le monde de test pendant la démonstration](monde.png)

**Technologies** : three.js (WebGL), TypeScript. Aucun modèle 3D ni aucune photo téléchargés : formes et textures sont dessinées par le code.

| Fichier (`web/src/world/`) | Rôle |
|---|---|
| `kit.ts` | la boîte à outils : murs, sols, portes, escaliers, lampes, matières |
| `building.ts` | le bâtiment de démonstration |
| `randomScene.ts` | les décors au hasard pour l'entraînement |
| `people.ts` | les personnes articulées et les objets |
| `geometry.ts` | les rayons, la bonne réponse, le sonar |
| `sensor.ts` | la caméra et ses défauts |
| `walker.ts` | le marcheur, sa canne et son boîtier |
| `mission.ts` | le parcours guidé en six étapes |
| `view.ts` | les vues : suivre, plan, caméra |

## Le bâtiment

Un couloir de 2,6 m de large et d'une vingtaine de mètres, puis un hall de 14 × 10 m avec un escalier qui monte, un escalier qui descend et la porte fermée de l'amphi. Des passants circulent, des cartons gênent le passage.

**Il ne sert jamais à l'entraînement.** Le score mesuré ici est donc celui d'un lieu inconnu.

## Une seule géométrie pour tout

Chaque objet solide est aussi une **boîte invisible**. Les mêmes boîtes répondent à trois questions, donc les réponses ne peuvent pas se contredire :

- où le marcheur peut-il passer ? (collisions)
- que mesure le sonar ? (distance)
- quelle est la bonne réponse ? (vérité terrain)

La vérité terrain lance 225 rayons depuis la caméra et retient le danger le plus proche dans le passage du marcheur. La règle exacte est dans [Les données](1-donnees.md#la-règle-détiquetage).

## La caméra de poitrine

Portée à 1,28 m, champ de 62°, inclinée de 22° vers le sol. Une image parfaite tromperait le modèle, alors `sensor.ts` la dégrade comme une petite webcam :

1. rendu en 128×128, puis moyenne en 64×64, comme les photosites d'un capteur ;
2. passage en gris ;
3. exposition automatique, flou, bougé selon la vitesse, contraste, coins plus sombres, bruit.

On peut aussi provoquer une panne, pour vérifier que la carte répond AUTRE plutôt que « voie libre » :

| Panne | Ce qu'elle imite |
|---|---|
| `cover` | un doigt ou une manche sur l'objectif |
| `dark` | presque pas de lumière |
| `glare` | une source éblouissante |
| `blur` | une image très floue |
| `dirt` | des taches sur l'objectif |

## Le sonar

Modèle d'un HC-SR04 : cône de 15° de demi-angle, de 2 à 400 cm, avec un léger bruit de mesure. Un mur vu **de biais ne renvoie rien**, comme en vrai : pour les ultrasons, une surface lisse est un miroir.

## Le marcheur et le parcours

Le marcheur avance de 0,95 m par seconde, canne en main. Pendant la démonstration, **il ne sait que ce que disent le buzzer et le vibreur**. Il n'a accès ni à la bonne réponse ni aux scores du réseau. Si on débranche ces deux pièces sur l'établi, plus rien ne l'arrête à temps.

Les six étapes : une personne, des cartons, une porte fermée, un escalier qui monte, un escalier qui descend, un objectif masqué. Une étape est réussie si l'alerte arrive alors qu'il reste plus de 45 cm.

On peut aussi conduire soi-même, avec ZQSD ou les flèches.

## Vidéo et webcam

Le monde 3D peut être remplacé par une autre source (`web/src/io/media.ts`) : l'image est recadrée au centre, réduite en 64×64 et suit ensuite exactement le même chemin.

- **Vidéo de démonstration** : filmée dans le simulateur, avec la distance et la bonne réponse de chaque image.
- **Votre vidéo** : MP4 ou WebM. La distance se règle à la main, et il n'y a pas de score puisque la bonne réponse est inconnue.
- **Webcam** : sert aussi à collecter les images réelles de l'étape S5.

## Fabriquer les données avec le même monde

`web/src/datagen.ts` réutilise ces fichiers dans des navigateurs sans fenêtre. La caméra, le sonar et la règle d'étiquetage sont donc **les mêmes** à l'entraînement et pendant la démonstration.

## Modifier le monde

Le décor se change dans `building.ts`. Par exemple, `addObstacle(k, 'chair', 0.3, -8, 0)` pose une chaise dans le couloir. Puis :

```powershell
cd web
```

```powershell
npm install
```

```powershell
npm run build
```

Attention : le score du « bâtiment inconnu » a été mesuré sur le décor actuel. S'il change, il faut refaire les images avec `python ml/render_dataset.py`, puis les mesures.

## Limites

- C'est un monde propre et simplifié. Un bon score ici ne garantit pas un bon score dans la rue.
- Le sol est plat, sauf les escaliers : ni trottoir, ni trou, ni pluie.
- Le sonar regarde droit devant et ne voit pas une marche qui descend.
