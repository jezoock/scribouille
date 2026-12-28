# Versions de Scribouille

## 0.1.0 (première version)

Une application pour écrire, et ne faire que cela.

- **Écrire** dans des fichiers ordinaires : un dossier de l'ordinateur, ses documents dans un arbre, des onglets, des tags, un mode concentration. Un projet peut être synchronisé avec un dépôt GitHub.
- **Écouter de la musique** depuis la barre du haut, avec le lecteur complet dans le panneau de droite.
- **Se faire relire** par un LLM déjà installé sur l'ordinateur : Claude Code, Codex, Antigravity, Ollama ou une commande de votre choix. Rien ne change dans le texte avant votre accord.

### Installer

Cette version n'est pas signée : le système demande une confirmation au premier lancement. `SHA256SUMS.txt` permet de vérifier les fichiers téléchargés.

- **Windows 10 et 11** : ouvrez `Scribouille_0.1.0_x64-setup.exe`. Si « Windows a protégé votre ordinateur » s'affiche, choisissez « Informations complémentaires », puis « Exécuter quand même ».
- **macOS 13.3 ou plus récent**, Intel ou Apple : ouvrez `Scribouille_0.1.0_universal.dmg` et glissez l'application dans Applications. Ouvrez-la une fois, puis allez dans Réglages Système, « Confidentialité et sécurité », et choisissez « Ouvrir quand même ».
- **Debian 13, Ubuntu 24.04 ou plus récents** : `sudo apt install ./Scribouille_0.1.0_amd64.deb`.

Pour la synchronisation, il faut aussi [Git](https://git-scm.com/downloads) 2.38 ou plus récent. Pour la relecture, l'un des programmes ci-dessus, connecté à votre compte.

### À savoir

- L'application est réservée à un usage non commercial, à cause de la licence de mPlay3r. Les licences sont dans `LICENSES.txt`, installé avec elle.
- Elle ne se met pas à jour toute seule : les nouvelles versions sont sur cette page.
- Le lecteur de musique complet est en anglais. On y ajoute des fichiers avec ses boutons, pas en les déposant depuis un autre logiciel.
- Fermer un onglet abandonne la relecture qui y est proposée.
- L'application n'a pas encore été essayée avec un lecteur d'écran.
