# Journal du projet

Ce qui a été essayé, ce qui a cassé, comment c'est réparé, et ce qui a été abandonné. Travail des 22 et 23 décembre 2026.

## Les choix de départ

| Question | Choix | Autres pistes | Raison |
|---|---|---|---|
| Où tourne le modèle ? | sur la carte, en int8 | sur le PC | imposé par le cahier des charges ; le PC sert de caméra et de vérificateur |
| Comment simuler l'ESP32 ? | compiler le vrai `.ino` pour le PC, avec un cœur Arduino virtuel | un émulateur complet, Wokwi | même code que la vraie carte, tout reste local, et on maîtrise le temps |
| Comment connaître le temps de calcul ? | exécuter le code machine Xtensa et compter les cycles | chronométrer sur le PC | un PC va des centaines de fois plus vite qu'un ESP32 |
| Comment vérifier le câblage ? | résoudre le circuit (analyse nodale) | comparer à un schéma attendu | une LED s'allume parce qu'un courant passe, et tous les montages corrects sont acceptés |
| Comment tester ? | un monde 3D, plus vidéo et webcam | vidéo seule | le monde 3D connaît la vérité : on peut mesurer, pas seulement regarder |
| D'où viennent les images ? | du même moteur 3D | jeux publics téléchargés | étiquettes exactes, caméra de poitrine, aucun problème de droits |

## Problèmes et corrections

### Données et modèle

| Problème constaté | Cause | Correction |
|---|---|---|
| Un escalier descendant à 1 m était étiqueté « voie libre » | la distance était mesurée jusqu'aux marches visibles, cachées par le palier | le sol est sondé comme avec une canne : c'est le **bord** qui compte |
| Marches descendantes invisibles à l'image | nez de marche dessinés derrière les contremarches, caméra trop horizontale (11°) | nez de marche au bord, caméra inclinée à 22° |
| La démonstration ratait l'escalier descendant (5 étapes sur 6) | les deux causes précédentes | données refaites et doublées : 6 sur 6 |
| v2-m restait à 82,2 % dans le bâtiment inconnu | réseau trop petit | v2-l, 85,5 % |
| **La version int8 de v2-l tombait à 20 %**, alors que la version flottante était à 91 % | en QAT, les poids étaient stockés déjà multipliés par une échelle minuscule : chaque pas de l'optimiseur les détruisait. v2-m souffrait du même défaut mais s'en remettait | poids gardés en unité naturelle, pas d'apprentissage réduit, meilleur état conservé, départ compris. `tests/test_qat.py` empêche le retour du défaut |
| Un bilan pouvait contenir `NaN`, illisible par le navigateur | moyenne sur un groupe vide | valeur 0 dans ce cas |
| Deux navigateurs de rendu bloqués indéfiniment | blocage au lancement, cause exacte non établie | surveillance : relance après 90 s, avec la même graine |

### Carte virtuelle et firmware

| Problème constaté | Cause | Correction |
|---|---|---|
| **Le firmware S4 n'accepterait aucune image du PC sur une vraie carte** | il attend 259 octets, le tampon de réception de l'ESP32 en contient 256 par défaut | `Serial.setRxBufferSize(1024)` avant `Serial.begin`. Le défaut est reproduit par `tests/test_board.py` |
| Octets perdus sur la liaison série simulée | Windows suspend parfois le processus quelques dizaines de millisecondes, ce qu'une puce ne fait jamais ; et deux pages envoyaient des images à la même carte | l'horloge virtuelle rejoue le retard ; une seule page pilote la carte |
| La carte restait bloquée jusqu'à 25 ms par mesure de distance | `pulseIn()` attend l'écho sans rien faire d'autre | l'écho est chronométré par **interruption** ; indispensable avec l'inférence de v2-l |
| Après débranchement du capteur, l'ancienne distance aurait pu rester affichée | aucune nouvelle mesure n'arrive | sans écho depuis le tir précédent, la distance revient à « pas d'écho » |

### Serveur et mesures

| Problème constaté | Correction |
|---|---|
| « Danger → alerte » restait vide : tout danger est d'abord vu dans une zone de transition, que la règle excluait | mesure depuis la première image où le réseau voit le danger jusqu'à l'alerte votée |
| Étiquette invalide : la télémétrie de l'image était perdue | l'image est refusée à l'entrée |
| Requête de compilation mal formée : erreur 500 | réponse 422 avec le format attendu |
| Le journal CSV restait ouvert jusqu'à la fin du programme | fermé à l'arrêt du serveur |
| Une LED grillée ne changeait pas le diagnostic du câblage | l'analyse est refaite quand une LED grille ou est remplacée |

### Interface

| Problème constaté | Correction |
|---|---|
| Un câble était difficile à attraper | l'embout en plastique sert de poignée |
| Ctrl+Z ne marchait pas sur un clavier AZERTY | le raccourci suit la lettre, pas la position de la touche ; les déplacements, eux, suivent la position (ZQSD) |
| Deux pages ouvertes se disputaient la carte | la dernière page ouverte pilote, l'autre propose de reprendre la main |

### Refonte de l'interface

La première interface, un tableau de bord bleu canard à onglets, fonctionnait mais n'avait pas d'identité et ne montrait pas comment les parties se suivent. Elle a été remplacée : voir [L'interface](4-interface.md). Cinq idées de logo ont été dessinées avant de retenir le V à la paupière ; un V dans un cercle a été écarté parce qu'il ressemblait à une coche.

| Problème constaté pendant la refonte | Correction |
|---|---|
| Le panneau « La carte annonce », au centre, cachait l'obstacle annoncé | placé sur le côté |
| Avec une vidéo ou la webcam, la petite fenêtre de l'établi devenait transparente | la vidéo passe sous le canevas 3D, qui s'ouvre à son emplacement |
| Les commandes de lecture de la vidéo devenaient inaccessibles | commandes propres à l'application ; une image en pause reste analysée |
| Le moniteur série était vide si la page s'ouvrait après le démarrage de la carte | le serveur renvoie les 40 dernières lignes |
| Les câbles cachaient la puce en gros plan | ils sont masqués dans la section Modèle |

### Une démonstration qui échouait selon l'instant de départ

Lors d'un des derniers essais, le parcours s'est terminé à 5 sur 6 : « aucune alerte reçue » devant la porte de l'amphi. Le journal de la session montrait pourtant une carte irréprochable : une passante coupait la route du piéton, et la carte l'avait annoncée à 99 %.

- **Cause** : les passants avançaient depuis l'ouverture de la page et n'étaient jamais remis en place. Selon le moment où l'on cliquait, l'un d'eux frôlait le piéton, et le scénario comptait ce contact comme une porte manquée.
- **Mesure** : 30 départs simulés en accéléré, une seconde d'écart, avec le délai de réaction de la vraie carte. 2 échouaient. Avec une carte idéale répondant en 0,2 s, aucun : un essai trop optimiste n'aurait rien vu.
- **Correction** : les passants repartent du même endroit à chaque démonstration, et quelqu'un qui coupe la route fait attendre le piéton sans compter comme l'obstacle prévu. 30 sur 30 depuis, passants décalés compris. L'essai `departs` le vérifie.

## Pistes abandonnées

- **Image 32×32** : quatre fois plus de données sur le fil pour environ un point de gain.
- **Convolutions séparables** : moins de calculs, mais 2 à 5 points de moins.
- **v2-m** : quatre fois plus rapide, mais sous l'objectif dans un lieu inconnu. Reste un bon choix si le temps devait compter plus que la justesse : `python ml/train.py --arch v2-m`.
- **Continuer à régler le modèle sur le bâtiment de test** : chaque réglage de plus rendrait cette mesure moins honnête.

## Optimisations du moteur C

- Tout est entier dans les couches, sans allocation dynamique ni bibliothèque.
- **Deux multiplications en une** : les poids de deux filtres voisins partagent un mot de 32 bits. Le résultat reste exact, car deux produits tiennent toujours dans 16 bits signés.
- Remise à l'échelle par le mot haut d'un produit 32×32, une seule instruction sur l'ESP32.
- Poids dépliés en SRAM au premier appel, pour ne pas attendre la Flash.
- Compilation en `-O2` pour ces boucles seulement : l'IDE Arduino utilise `-Os`, environ 30 % plus lent ici.

## Vérifications de la version actuelle

- 80 tests Python (circuit, protocole, carte, serveur, mesures, modèle, quantification).
- 7 scénarios dans un vrai navigateur : navigation, accessibilité, câblage, code, sources d'images, départs décalés, parcours complet.
- `python pipeline.py` exécuté en entier dans une copie du projet : réentraînement, export, mesure ESP32 et tests en 9 min 30 (images et professeur déjà prêts).
- Binaire ESP32 compilé par la chaîne officielle, sans avertissement.

## Ce qui reste à démontrer

1. La justesse sur des **images réelles** (S5).
2. Le temps d'inférence sur une **vraie carte**.
3. Les escaliers descendants vus de biais. La piste la plus sûre est un second capteur de distance tourné vers le sol, plutôt qu'un plus gros réseau.
