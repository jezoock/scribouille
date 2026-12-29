# Problèmes fréquents

## L'installation

### Windows dit qu'il a protégé mon ordinateur

C'est normal : cette version n'est pas signée. Choisissez « Informations complémentaires », puis « Exécuter quand même ». Vous pouvez d'abord [vérifier le fichier](installer.md#vérifier-le-fichier).

### Sur Linux, le paquet ne s'installe pas

Il faut Debian 13, Ubuntu 24.04 ou plus récent, sur un processeur 64 bits de PC (amd64). Le nom donné à `apt install` doit commencer par `./`, sinon il cherche le paquet sur internet.

## Les textes

### Un document s'ouvre avec des signes partout

Il s'est ouvert dans son texte source, pour que rien n'y soit abîmé. Le message au-dessus du texte cite la première ligne en cause. Voir [Voir le texte source](ecrire.md#voir-le-texte-source).

### « … n'est pas en UTF-8 »

Le fichier vient sans doute d'un ancien logiciel, qui codait les lettres autrement. Scribouille n'y touche pas. Ouvrez-le avec un autre éditeur et enregistrez-le en UTF-8.

### Mes textes Word n'apparaissent pas comme des documents

Scribouille écrit dans des fichiers `.md`, `.fountain` et `.txt`. Les autres sont montrés, mais ne s'ouvrent pas. Enregistrez une copie de votre texte dans l'un de ces formats.

### « Votre texte n'est pas encore enregistré »

Le disque a refusé l'écriture : fichier en lecture seule, clé débranchée, fichier retenu par un autre programme. Votre texte est dans la fenêtre. « Réessayer » recommence, « Enregistrer une copie » écrit à côté.

## La synchronisation

### « Git n'est pas installé sur cet ordinateur »

Installez-le, puis relancez Scribouille. Sur certains systèmes, il est là mais trop ancien : il faut la version 2.38.

### « Cet ordinateur n'est pas encore connecté à votre compte GitHub »

Suivez [Avant de commencer](synchroniser.md#avant-de-commencer).

### « GitHub refuse l'accès »

Le nom du dépôt contient une faute, ou l'ordinateur est connecté à un autre compte que le vôtre.

## La relecture

### Mon programme est « non installé », alors que je m'en sers

Scribouille le cherche aux endroits habituels, sans lancer de terminal. S'il est ailleurs, désignez-le avec une [commande personnalisée](relecture.md#utiliser-un-autre-programme).

### Le programme « n'est pas connecté à votre compte »

Ouvrez un terminal et [connectez-le](relecture.md#connecter-le-programme), puis recommencez.

### Codex ne montre rien pendant longtemps

Il donne sa réponse en une fois, à la fin. Sans aucune réponse au bout de dix minutes, Scribouille arrête la demande.

### Ollama échoue sur Linux

Son serveur doit déjà tourner : `ollama serve`. Il faut aussi au moins un modèle sur l'ordinateur.

### La proposition est bien plus courte que mon texte

Certains modèles s'arrêtent avant la fin. Un message vous prévient. Refusez, et recommencez sur un passage plus court.

## La musique

### Un morceau ne se lit pas

Sur Linux, installez `gstreamer1.0-libav`. Si le fichier a été déplacé, ajoutez-le à nouveau.

## L'accessibilité

Toute l'application s'utilise au clavier. Elle n'a pas encore été essayée avec un lecteur d'écran.

## Autre chose

Décrivez ce que vous avez fait et ce que vous avez vu dans une [« issue » sur GitHub](https://github.com/jezoock/scribouille/issues). N'y copiez pas un texte que vous ne voulez pas rendre public.
