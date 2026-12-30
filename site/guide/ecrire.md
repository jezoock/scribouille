# Écrire

Une page, du texte, et ce qu'il faut pour le mettre en forme. Le reste se cache quand vous le demandez.

## Trois sortes de textes

| Type       | Pour                                                   | Fichier     |
| ---------- | ------------------------------------------------------ | ----------- |
| Document   | Un chapitre, un article, des notes, avec mise en forme | `.md`       |
| Scénario   | Un film, une pièce : scènes, personnages, dialogues    | `.fountain` |
| Texte brut | Quelques lignes sans aucune mise en forme              | `.txt`      |

Ce sont des formats ouverts. Markdown (`.md`) et Fountain (`.fountain`) sont du texte ordinaire avec quelques signes : n'importe quel éditeur peut les lire, aujourd'hui et dans vingt ans.

Pour changer le type d'un document, cliquez dessus avec le bouton droit dans le panneau de gauche, puis choisissez sous « Type ».

## Mettre en forme

La barre au-dessus du texte a l'essentiel : gras, italique, barré, titres, listes, liste de tâches, citation, bloc de code, lien. Presque tout a aussi un [raccourci](raccourcis.md).

Dans un scénario, Entrée et Tab passent à l'élément qui suit d'habitude : après un personnage, son dialogue. Le texte garde la police du métier.

### Voir le texte source

Le bouton « Source », au bout de la barre, montre le fichier tel qu'il est écrit, avec ses signes. Le même bouton revient au texte mis en forme.

Certains fichiers s'ouvrent directement dans cette vue, avec un message. C'est une protection : la vue mise en forme en réécrirait des passages auxquels vous n'avez pas touché. Vous pouvez écrire dans le texte source, regarder l'aperçu avec « Voir la mise en forme », ou choisir « Écrire ici quand même ».

Quand un document commence par un en-tête entre deux lignes `---`, comme en utilisent certains sites, Scribouille le garde tel quel, en dehors du texte.

## Les onglets

Un clic dans le panneau de gauche ouvre un document dans un onglet. `Ctrl+Tab` passe au suivant, `Ctrl+W` ferme (`Cmd+W` sur un Mac). Chaque onglet garde son curseur et ses annulations. Vos onglets reviennent au prochain démarrage.

Fermer un onglet abandonne la [relecture](relecture.md) qui y est proposée.

## L'enregistrement automatique

Scribouille enregistre une seconde après la dernière frappe, au moins toutes les dix secondes si vous écrivez sans vous arrêter, et quand vous passez à une autre fenêtre. `Ctrl+S` (`Cmd+S` sur un Mac) enregistre tout de suite.

Si le disque refuse, votre texte reste dans la fenêtre et Scribouille réessaie. Elle vous prévient, et ne se ferme pas sans vous avoir demandé quoi faire.

## Quand un autre programme touche au même fichier

Votre dossier est aussi ouvert aux autres programmes. Si l'un d'eux modifie un document pendant que vous y écrivez, Scribouille s'arrête d'enregistrer ce document et vous donne le choix :

- **Garder mon texte** remplace le fichier par votre version ;
- **Prendre l'autre version** abandonne la vôtre ;
- **Garder les deux** enregistre la vôtre à côté, dans un document nommé « ma version ».

Si le fichier a été supprimé ou déplacé, votre texte reste là : vous pouvez recréer le document. Si vous n'aviez rien changé, le texte se met simplement à jour.

## Le mode concentration

`Ctrl+Maj+F` (`Maj+Cmd+F` sur un Mac), ou le bouton de la barre du haut, ne laisse que le texte. Les panneaux, les onglets et les barres disparaissent. La musique continue. Le même raccourci, ou le bouton en haut à droite, ramène tout.

![Le mode concentration : une page de roman, et rien autour.](concentration)
