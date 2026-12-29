# Installer Scribouille

Scribouille {{version}} s'installe sur Windows et sur Linux (Debian, Ubuntu). Les fichiers sont dans la [dernière version](https://github.com/jezoock/scribouille/releases/latest), sous le titre « Assets ».

Cette version n'est pas signée : aucun certificat payant ne dit à votre système qui l'a faite. C'est pourquoi il vous demande de confirmer la première fois. Si vous préférez, [vérifiez d'abord le fichier](#vérifier-le-fichier).

## Windows 10 et 11

1. Téléchargez `Scribouille_{{version}}_x64-setup.exe`.
2. Ouvrez-le. Si « Windows a protégé votre ordinateur » s'affiche, choisissez « Informations complémentaires », puis « Exécuter quand même ».
3. Suivez l'installeur. Il n'a pas besoin des droits d'administrateur, et n'installe l'application que pour vous.

L'application affiche ses pages avec WebView2, un composant de Windows. S'il manque sur votre ordinateur, l'installeur le télécharge chez Microsoft.

## Debian et Ubuntu

Il faut Debian 13, Ubuntu 24.04, ou plus récent.

1. Téléchargez `Scribouille_{{version}}_amd64.deb`.
2. Ouvrez un terminal dans le dossier où il se trouve, et tapez :

```sh
sudo apt install ./Scribouille_{{version}}_amd64.deb
```

L'application est ensuite dans le menu de votre bureau. Pour la retirer : `sudo apt remove scribouille`.

## macOS

Il n'y a pas encore d'installeur. Sur macOS 13.3 ou plus récent, on peut [construire l'application à partir du code](https://github.com/jezoock/scribouille#readme), ce qui demande quelques outils de développeur. Elle y a été moins essayée que sur Windows et Linux.

## Vérifier le fichier

`SHA256SUMS.txt`, publié avec les installeurs, contient l'empreinte de chacun. Si celle de votre fichier est la même, il est arrivé entier et tel qu'il a été publié. Téléchargez-le dans le même dossier que l'installeur.

Sur Windows, dans PowerShell :

```powershell
Get-FileHash .\Scribouille_{{version}}_x64-setup.exe
```

Comparez le résultat à la ligne du fichier dans `SHA256SUMS.txt`. Les majuscules ne comptent pas.

Sur Linux, la comparaison est faite pour vous :

```sh
sha256sum --check --ignore-missing SHA256SUMS.txt
```

## Mettre à jour

Scribouille ne se met pas à jour toute seule, et ne vous prévient pas : ce serait une demande sur le réseau que vous n'avez pas faite. De temps en temps, regardez la [page des versions](https://github.com/jezoock/scribouille/releases/latest). Installez la nouvelle version par-dessus l'ancienne. Vos textes restent où ils sont, et vos réglages aussi.

## Ce qu'il faut en plus

Écrire et écouter de la musique ne demande rien d'autre. Deux fonctions s'appuient sur un programme que vous installez vous-même :

- [synchroniser avec GitHub](synchroniser.md) demande [Git](https://git-scm.com/downloads) 2.38 ou plus récent ;
- [se faire relire](relecture.md) demande Claude Code, Codex, Antigravity, Ollama ou un autre programme de votre choix.

## La licence

Le code de Scribouille est libre (licence MIT). Le lecteur de musique qu'elle contient, mPlay3r, est réservé à un usage non commercial : l'application dans son ensemble l'est donc aussi. Les licences sont dans `LICENSES.txt`, installé avec elle.
