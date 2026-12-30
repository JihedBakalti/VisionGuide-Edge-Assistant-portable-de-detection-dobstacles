# Le film de VisionGuide : direction artistique

**L'idée en une phrase.** Une bande jaune guide les pas et s'arrête là où commence le danger ; le film suit cette bande, et une image y voyage de la caméra jusqu'à l'alerte.

Le film ne marcherait pour aucun autre projet : la bande est le pavage tactile des quais et des trottoirs, c'est aussi la navigation de l'application, et c'est le trajet réel des données.

## Trois principes

1. **La bande porte le film.** Elle est au sol, puis devient le bandeau qui nomme chaque étape et la légende. Entre deux étapes, elle remplit l'écran et ses reliefs défilent : c'est la seule transition de voyage.
2. **On voit par le son.** Dans le noir, rien n'existe avant l'écho du sonar : l'onde dessine le couloir en passant. Le logo naît de cet écho (l'arc est la paupière, le point la pupille).
3. **La musique vient de la carte.** Les quatre alarmes du firmware (600, 1500, 900 et 2200 Hz) tombent, à moins d'un quart de ton, sur ré, fa dièse, la et do dièse : l'accord de ré majeur 7. Le film est écrit dans cet accord. Chaque danger joue sa note avec son vrai rythme, et les quatre réunies forment l'accord final.

## Image

| | |
|---|---|
| Couleurs | encre `#0B0C12`, jaune tactile `#FFC400`, pierre `#ECEAE5`, blanc. Le jaune veut dire une seule chose : ce qui guide |
| Couleurs de classe | seulement au moment d'une alerte (escalier rouge, porte orange, personne brique, inconnu gris) |
| Lettre | Atkinson Hyperlegible Next, dessinée pour les lecteurs malvoyants ; la version Mono pour les octets |
| Format | 1920×1080, 60 images par seconde, 2 min 20, compris sans le son |
| Refusé | grain, vignettage, néon, cadres de viseur, dégradés dans le texte, cerveau ou robot pour dire « IA » |

## Mouvement

- Les personnes et la caméra bougent en courbes ; la machine (pixels, octets, couches) bouge par paliers.
- Ce qui est en relief se presse ; ce qui est plat s'écoute, comme dans l'application.
- Une chose à la fois, tenue assez longtemps pour être lue deux fois.

## Storyboard

Une mesure dure 2,5 s (96 à la noire) : toutes les coupes tombent sur une mesure.

| Temps | Image | Texte |
|---|---|---|
| 0:00 | Le trait penché du logo interCon est une canne : il balaie, trace l'anneau, le point tombe. Puis il grandit et devient la canne du marcheur | interCon présente |
| 0:05 | Gros plan : une canne balaie une bande jaune dans le noir. Un seul plan jusqu'à 0:18 | Cette bande guide les pas. |
| 0:11 | La bande finit en plots, le marcheur s'arrête, la caméra passe derrière lui : du noir | Elle ne dit pas ce qu'il y a devant. |
| 0:15 | Un écho part de sa poitrine et dessine le couloir : une personne, des cartons | |
| 0:18 | L'écho devient le logo | visionGuide, voir par le son et le toucher |
| 0:24 | Le point du logo tombe et s'étire en bande : l'application s'ouvre dessus. Le monde 3D, puis la vidéo | Un laboratoire complet, sur un seul PC. |
| 0:32 | **Monde.** Le boîtier de poitrine, son champ de vision, l'escalier | Une caméra et un sonar, portés sur la poitrine. |
| 0:40 | L'image se réduit : 64×64, puis 16×16. Ce carré se pose sur la bande et voyage jusqu'au modèle | Chaque image est réduite. |
| 0:45 | **Liaison.** Le carré devient une ligne d'octets et part dans le câble | 259 octets, 22 millisecondes |
| 0:55 | **Carte.** L'ESP32 en 3D ; un fil débranché puis rebranché ; le programme modifié, compilé, téléversé | Un ESP32 virtuel, avec le programme du vrai. |
| 1:12 | **Modèle.** Le carré traverse les couches : cinq réponses, une gagne et remplit l'écran | 30 829 paramètres, 31 Ko de tables |
| 1:25 | Quatre signaux : LED, buzzer et moteur suivent l'enregistrement de la carte, leur rythme défile sur la bande | Deux bips courts. Un bip grave, lent… |
| 1:35 | **Parcours.** Six dangers, un par mesure ; l'alerte tombe toujours sur le troisième temps | 6 sur 6 |
| 1:52 | **Mesures.** Trois chiffres face à leur limite | 85,5 %, 33 ms, 64 ms |
| 2:02 | Ce qui reste à prouver | De vraies images, une vraie carte. |
| 2:07 | La bande repart, contourne la personne, et le marcheur la suit. Puis le logo | VisionGuide dit ce qu'il y a devant. |

## Son

- **La voix ne dit que le problème** : « Cette bande guide les pas. Elle ne dit pas ce qu'il y a devant. » Ensuite, la musique seule. Une voix qui raconte tout le film répétait les textes à l'écran.
- **Lecture de conteuse** : voix Lily, modèle ElevenLabs v3, environ 3 syllabes par seconde. La musique baisse de 12 dB quand elle parle.
- **Rien de mécanique** : un bruit qui revient change de hauteur, de force et de place à chaque fois. Les rafales (octets, pixels, couches) sont des phrases de quelques notes, et pendant le parcours chaque alerte ne sonne qu'une fois.

## Honnêteté

- Tout ce qui est à l'écran vient du projet : le monde 3D, la carte virtuelle, l'application filmée en direct, les mesures de `ml/artifacts`.
- Le parcours est rejoué d'après l'enregistrement d'un vrai passage : positions, réponses, alarmes et LED sont celles de la carte. Seule la caméra est ajoutée.
- Le temps de calcul sur l'ESP32 est **estimé** et les images d'entraînement sont **de synthèse** : le film le dit à l'écran.

- Le montage accélère les attentes dans les prises de l'application (la compilation filmée a duré 6,1 s, comme l'indique l'écran), jamais les mesures affichées.

## Refaire le film

Tout se règle dans deux fichiers : `temps.json` (quand) et `film.js` (quoi). L'ouverture est dans `ouverture.js` ; `temps.json` compte depuis le premier pas, soit 5 s après le début du film. L'image et le son lisent les mêmes temps.

| Étape | Commande |
|---|---|
| 1. Enregistrer un vrai passage | `node video/parcours.mjs http://127.0.0.1:8321/`, application lancée |
| 2. Relever l'instant des alertes | `python video/analyse.py` |
| 3. Tourner les 13 plans 3D | `python video/tourner.py` |
| 4. Filmer l'application, à la souris | `sh video/capturer.sh` |
| 5. Préparer les données du montage | `python video/preparer.py` |
| 6. Refaire la voix, si besoin (clé ElevenLabs) | `python video/voix.py film <voice_id>`, texte dans `lecture.txt` |
| 7. Composer le son | `python video/son.py` |
| 8. Calculer le film, puis y joindre le son | `node <kit>/tools/render.cjs <chemin complet de video> video --fps 60`, puis la même commande avec `final` |

Le moteur d'animation (`moteur/`) et l'outil de l'étape 7 viennent du kit vidéo de Jihed, qui n'est pas dans ce dépôt. Les images intermédiaires (environ 2 Go) ne sont pas versionnées.
