# Vos fichiers et votre vie privée

Vos textes sont des fichiers ordinaires, dans un dossier que vous avez choisi. Scribouille n'a ni compte, ni serveur, ni mesure d'audience. Si vous la désinstallez demain, vos textes sont toujours là.

## Ce qui est écrit, et où

| Quoi                                                       | Où                                                                                                                                  |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Vos textes                                                 | Dans le dossier du projet, à leur place                                                                                             |
| Les tags                                                   | Dans le dossier du projet : `.scribouille/project.json`, créé avec le premier tag                                                   |
| L'historique de la synchronisation                         | Dans le dossier du projet : `.git`, créé quand vous le liez à GitHub                                                                |
| Vos réglages et la liste des projets récents               | `%APPDATA%\io.github.jezoock.scribouille` sur Windows, `~/.config/io.github.jezoock.scribouille` sur Linux, fichier `settings.json` |
| La liste de lecture et les réglages du son                 | Au même endroit, dossier `mplay3r`                                                                                                  |
| Les onglets, les dossiers dépliés, la largeur des panneaux | Dans les données de l'application, gardées par la vue web du système                                                                |

Rien de tout cela n'est chiffré par Scribouille. Si d'autres personnes utilisent votre session, elles peuvent lire vos textes, comme tous vos autres fichiers.

## Quand le réseau est utilisé

L'application n'envoie rien et ne télécharge rien toute seule. Il y a deux cas, et c'est toujours vous qui commencez :

1. **Vous synchronisez, ou récupérez un projet.** Git parle à GitHub, et y envoie les fichiers du projet. Voir [Synchroniser](synchroniser.md).
2. **Vous demandez une relecture.** Le programme que vous avez choisi reçoit le passage ou le document. Selon ce programme, le texte part chez Anthropic, OpenAI ou Google, ou reste chez vous avec Ollama. Voir [où va votre texte](relecture.md#où-va-votre-texte).

Elle ne cherche pas de mise à jour, et ne charge pas les images qu'un document irait prendre sur internet.

## Ce qui protège vos textes

- Un fichier est d'abord écrit à côté, puis prend la place de l'ancien en une seule fois. Une panne au mauvais moment laisse l'ancien entier.
- Un document qu'un autre programme a modifié n'est jamais écrasé sans vous demander.
- Un document que l'éditeur ne sait pas garder à l'identique s'ouvre en texte source. Un fichier qu'il ne sait pas lire n'est pas touché.
- Ce que vous supprimez va dans la corbeille.

Cela ne remplace pas une sauvegarde. Copiez votre dossier ailleurs, ou synchronisez-le.

## Ce site

Il n'a ni cookie, ni mesure d'audience, ni même de JavaScript. Il est hébergé par GitHub Pages, qui reçoit, comme tout hébergeur, l'adresse de votre connexion.

Pour les détails techniques, voir [Security](../../docs/security.md) (en anglais).
