# Synchroniser avec GitHub

Si vous écrivez sur deux ordinateurs, ou si vous voulez une copie de votre projet ailleurs que chez vous, vous pouvez lier son dossier à un dépôt GitHub. Rien n'y est envoyé tant que vous n'appuyez pas sur le bouton.

## Avant de commencer

Il faut trois choses, une seule fois par ordinateur :

1. **Un compte** sur [github.com](https://github.com).
2. **Git**, un programme gratuit, en version 2.38 ou plus récente. Sur Windows, téléchargez-le sur [git-scm.com](https://git-scm.com/downloads) et gardez les choix proposés. Sur Linux, installez le paquet `git`. Sur macOS, tapez `xcode-select --install` dans le Terminal.
3. **Une connexion entre l'ordinateur et votre compte.** Scribouille utilise celle de Git, et ne vous demande jamais de mot de passe.
   - Sur Windows, Git ouvre une fenêtre de connexion à la première synchronisation.
   - Sinon, installez [GitHub CLI](https://cli.github.com), ouvrez un terminal et tapez `gh auth login`. Choisissez « GitHub.com », puis « HTTPS », répondez « Yes », et connectez-vous avec le navigateur.

Relancez Scribouille après avoir installé Git.

## Lier un projet

1. Créez un dépôt vide sur GitHub : le « + » en haut à droite, puis « New repository ». Donnez-lui un nom, choisissez « Private », et n'ajoutez aucun fichier.
2. Dans Scribouille, en bas du panneau des documents, choisissez « Synchroniser avec GitHub… ».
3. Collez l'adresse du dépôt, ou écrivez `propriétaire/nom`, puis « Lier… ». Une fenêtre du système vous demande de confirmer.

> **Attention à qui peut lire.** Tous les fichiers visibles du projet sont envoyés, pas seulement les textes. Dans un dépôt public, tout le monde peut les lire.

## Synchroniser

Le bouton « Synchroniser » enregistre vos textes, reçoit ce qui a changé ailleurs, puis envoie ce qui a changé ici. La ligne en dessous dit où vous en êtes : « Rien à envoyer. », « Des changements à envoyer. »… Vous pouvez continuer à écrire pendant ce temps.

Prenez l'habitude de synchroniser en arrivant et en partant : c'est ce qui évite les doublons.

Sur un autre ordinateur, choisissez « Récupérer un projet depuis GitHub… » sur l'écran d'accueil.

## Quand un document a changé des deux côtés

Scribouille réunit toute seule les changements faits à des endroits différents d'un texte. Quand ils se touchent, elle vous montre les deux versions et ce qui les sépare :

- **Garder ma version** ;
- **Garder celle de GitHub** ;
- **Garder les deux** : celle de GitHub va dans un document à côté, nommé « autre version ».

La version que vous écartez reste dans l'historique du dépôt. « Plus tard » remet le choix à un autre moment ; en attendant, votre document ne change pas.

## Bon à savoir

- Un fichier de plus de 100 Mo est refusé par GitHub. Sortez-le du projet.
- Les fichiers cachés et ceux que cite un fichier `.gitignore` ne sont pas envoyés.
- L'historique du dépôt porte le nom et l'adresse réglés dans Git sur votre ordinateur. Sans eux, l'auteur est « Scribouille », sans adresse.
- GitHub est le seul service accepté.
