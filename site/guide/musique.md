# Écouter de la musique

Scribouille joue les fichiers de musique qui sont sur votre ordinateur. Le lecteur s'appelle [mPlay3r](https://github.com/jezoock/mPlay3r).

## Sans quitter le texte

Une ligne de la barre du haut suffit : morceau précédent, lire ou mettre en pause, morceau suivant, et le titre. Cliquer dessus laisse le curseur dans votre texte.

La musique continue quand le panneau est fermé, en mode concentration, et quand vous changez de projet.

## Le lecteur complet

`Ctrl+Maj+M` (`Maj+Cmd+M` sur un Mac), ou le bouton tout à droite de la barre, ouvre le panneau de la musique, qui est fermé au premier démarrage. Il est en anglais, et sans les addons de mPlay3r.

![La fenêtre avec le panneau de la musique ouvert à droite : le morceau en cours, le volume et la liste de lecture.](musique)

Pour ajouter des morceaux, utilisez les boutons au-dessus de la liste :

- « Add audio files » pour choisir des fichiers ;
- « Add folder » pour un dossier entier ;
- « Import M3U or PLS playlist » pour une liste de lecture existante.

Y déposer des fichiers depuis un autre logiciel ne marche pas encore.

La liste est retrouvée au démarrage suivant. Le lecteur accepte les fichiers MP3, FLAC, WAV, OGG, Opus, M4A, AAC et WebM. Sur Linux, si l'un d'eux ne se lit pas, installez le paquet `gstreamer1.0-libav`.

## Régler le son

Dans les [réglages](reglages.md), l'onglet « Son » contient le volume, la vitesse de lecture, la durée affichée et l'égaliseur. Les [touches du lecteur](raccourcis.md#musique) agissent quand le clavier est dans son panneau.

Scribouille n'a pas de musique à elle, et ne va rien chercher sur internet : ni pochettes, ni paroles.
