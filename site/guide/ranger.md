# Ranger ses textes

Le panneau de gauche montre le dossier du projet : ses sous-dossiers, ses documents, et les autres fichiers. `Ctrl+Maj+D` (`Maj+Cmd+D` sur un Mac) l'affiche ou le masque.

![Le panneau des documents : des dossiers, des chapitres avec la pastille de leur tag, et le bouton Synchroniser en bas.](documents)

## Documents et dossiers

Les boutons en haut du panneau créent un document ou un dossier, là où se trouve ce que vous avez sélectionné. Un clic droit donne les mêmes choix, et le reste :

- **Renommer**, ou la touche F2 ;
- **Déplacer vers…**, ou glissez l'élément sur un autre dossier avec la souris ;
- **Tags…**, dont on parle plus bas ;
- **Mettre à la corbeille**, ou la touche Suppr (`⌘⌫` sur un Mac).

Sans souris, le bouton « … » du panneau ouvre le même menu.

Les dossiers sont en premier, puis tout est dans l'ordre des noms, où 10 vient après 2. Pour que vos chapitres restent dans l'ordre, numérotez-les : `01 - La cabane`, `02 - Le sel gris`.

Vous pouvez aussi ranger le dossier avec l'explorateur de fichiers de votre système. Le panneau suit.

## La corbeille

Ce que vous supprimez part dans la corbeille de l'ordinateur, après une question. Vous pouvez l'y reprendre comme n'importe quel fichier. Si votre système n'a pas de corbeille à cet endroit, Scribouille le dit et ne supprime rien.

## Les tags

Un tag est un mot et une couleur : « À relire », « Fini ». Un document ou un dossier peut en avoir plusieurs.

1. Clic droit sur le document, puis « Tags… ».
2. Cochez un tag, ou choisissez « Nouveau tag… ».

Dès que le projet a un tag, le bouton « Filtrer et trier par tag » apparaît en haut du panneau. Il n'affiche que ce qui a l'un des tags cochés, ou trie par tag au lieu de trier par nom. « Gérer les tags… » sert à les renommer, à changer leur couleur ou à les supprimer. Supprimer un tag ne supprime aucun document.

Les tags sont rangés dans le dossier du projet, dans `.scribouille/project.json`. Ils suivent donc le projet quand vous le copiez ou le synchronisez. Ils suivent aussi un document que vous renommez ou déplacez dans Scribouille, mais pas celui que vous déplacez avec un autre programme.

## Les fichiers qu'on ne peut pas ouvrir

Une image ou un PDF apparaît dans la liste, avec la mention « non modifiable ». Vous pouvez le ranger et lui donner des tags, mais pas l'ouvrir. Les fichiers cachés, dont le nom commence par un point, ne sont pas montrés.
