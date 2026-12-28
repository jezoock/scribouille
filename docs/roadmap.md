# Feuille de route

Le plan de Scribouille (nom de code jusqu'à la v1), découpé en tâches : une tâche, une branche, une pull request, mergée par le propriétaire du dépôt.

## Principes

1. **Une seule chose à la fois** : l'écran sert à écrire. Les panneaux (documents à gauche, musique à droite) se replient, et un mode focus ne laisse que le texte.
2. **Les fichiers appartiennent à l'utilisateur** : des fichiers ordinaires dans un dossier ordinaire. L'app n'abîme jamais un document qu'elle ne sait pas représenter.
3. **Trois fonctions, pas plus** : écrire, écouter, se faire relire par un LLM.
4. **Rien de propre à Scribouille dans les bibliothèques** : dot-stash, k-meleon et mPlay3r ne reçoivent que des ajouts génériques et facultatifs. mPlay3r garde son comportement autonome.

## Décisions

| #   | Sujet          | Décision                                                                                                                                                                                    |
| --- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Stack          | Tauri 2 (Rust), Stencil 4, dot-stash, k-meleon, mPlay3r                                                                                                                                     |
| D2  | Projet         | Un dossier du disque, éventuellement lié à un dépôt GitHub ; un dépôt sans dossier est cloné là où l'utilisateur le choisit                                                                 |
| D3  | Tags           | Dans `.scribouille/project.json`, à la racine du projet : versionnés avec lui, valables pour tous les formats (k-meleon n'a pas de front matter)                                            |
| D4  | Git            | Le `git` et les identifiants de la machine ; une synchronisation à la demande, par un bouton                                                                                                |
| D5  | LLM            | Les CLI installés : Claude, Codex, Antigravity, Ollama, et une commande personnalisée. Texte transmis par l'entrée standard, sans shell, hors du dossier du projet, sans accès aux fichiers |
| D6  | Modification   | Une proposition d'un LLM est montrée en différences, puis acceptée ou refusée ; acceptée, elle s'annule en une fois                                                                         |
| D7  | Addons mPlay3r | Aucun dans la première version : un addon s'exécute dans la page de l'app, et la plupart ont besoin du réseau                                                                               |
| D8  | Thème mPlay3r  | Le thème d'intégration de mPlay3r (`palette="inherit"`) : il prend les couleurs de l'app, en clair et en sombre                                                                             |
| D9  | Langue         | Interface en français, textes regroupés dans un dictionnaire pour en ajouter d'autres ; code et commentaires en anglais ; feuille de route en français                                      |

## Tâches

| ID  | Dépôt       | Livrable                                                                                                            | Dépend de     | Statut       |
| --- | ----------- | ------------------------------------------------------------------------------------------------------------------- | ------------- | ------------ |
| T01 | scribouille | Socle Tauri 2 + Stencil, tests, CI                                                                                  | –             | terminée     |
| T02 | scribouille | Contrats entre Rust et l'interface, avec des simulations pour développer en parallèle                               | T01           | terminée     |
| T03 | dot-stash   | `ds-tree` : clavier, renommage, déplacement, badges ; release 0.5.0                                                 | –             | terminée     |
| T04 | k-meleon    | Lire et remplacer la sélection dans la syntaxe du type, en une seule annulation ; après le type HTML                | –             | terminée     |
| T05 | mPlay3r     | Mode intégré facultatif, code Rust utilisable depuis une autre app, paquet npm ; après l'audit en cours             | –             | terminée     |
| T08 | scribouille | Projets, fichiers et réglages enregistrés : écriture sûre, corbeille, surveillance du disque                        | T02           | terminée     |
| T09 | scribouille | Interface à trois zones, panneaux repliables, mode focus, clair et sombre                                           | T02           | terminée     |
| T10 | scribouille | Arborescence des dossiers et des documents                                                                          | T03, T08, T09 | terminée     |
| T11 | scribouille | Onglets et `<km-editor>`, sauvegarde automatique, conflits, protection des documents que k-meleon ne représente pas | T08, T09      | terminée     |
| T12 | scribouille | Tags : ajout, filtre et tri dans l'arborescence                                                                     | T10           | terminée     |
| T13 | scribouille | Moteur Git : clone, commit, pull, push, conflits                                                                    | T08           | terminée     |
| T14 | scribouille | Interface GitHub : lier un dépôt, synchroniser                                                                      | T13           | terminée     |
| T15 | scribouille | mPlay3r : une ligne dans la barre du haut, le lecteur entier dans le panneau de droite, avec le thème de l'app      | T05, T09      | terminée     |
| T16 | scribouille | Lancement des CLI LLM : flux, annulation, isolation                                                                 | T02           | terminée     |
| T17 | scribouille | Nettoyer, améliorer, modifier le texte, avec l'aperçu des différences                                               | T04, T11, T16 | terminée     |
| T18 | scribouille | Réglages                                                                                                            | T14, T15, T17 | terminée     |
| T21 | scribouille | Barre de l'éditeur sur toute la largeur, message clair quand un LLM n'est pas connecté                              | T17           | terminée     |
| T22 | scribouille | Réglages en onglets : apparence, IA, son, données, raccourcis                                                       | T18           | terminée     |
| T19 | scribouille | Tests de bout en bout                                                                                               | T18, T22      | terminée     |
| T23 | scribouille | Accessibilité et sécurité                                                                                           | T18, T22      | terminée     |
| T24 | scribouille | Antigravity CLI à la place de Gemini CLI                                                                            | T16, T22      | terminée     |
| T20 | scribouille | Release 0.1.0 pour Windows et Linux                                                                                 | T19, T23, T24 | terminée     |
| T25 | scribouille | Installeur pour macOS                                                                                               | T20           | mise de côté |

T06 (thème) et T07 (plugin Rust) de mPlay3r ont été fondues dans T15 et T05, pour n'ouvrir qu'une pull request sur mPlay3r.

## Déroulé d'une tâche

1. Une consigne précise à un sous-agent, sur la branche `claude/tXX-<sujet>`.
2. Le travail est poussé à chaque étape qui se tient : une interruption ne coûte que l'étape en cours.
3. Une relecture, puis la pull request.
4. CI verte : le propriétaire du dépôt merge, et les tâches qui en dépendent démarrent.
