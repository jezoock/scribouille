// The project of the screenshots: a novel written for them. The people, the island and the texts are invented.

const cabin = `# La cabane

La clé était sous la troisième pierre, comme l'avait écrit son oncle. Maëlle la chercha longtemps, à genoux dans le sel, avant de comprendre qu'il comptait depuis la mer.

La porte céda d'un coup. À l'intérieur, rien n'avait bougé : la table, les deux chaises, le poêle, et sur le mur le calendrier des marées d'une année déjà lointaine. Il faisait plus froid que dehors.

> Tu verras, on s'y habitue. C'est repartir qui est difficile.

Elle posa son sac, ouvrit les volets et regarda les bassins. La lumière y tombait à plat, sans rien trouver à éclairer. Demain, elle commencerait par le bois. Ce soir, elle se contenterait d'allumer une lampe et d'écrire la date en haut d'une page.
`.replaceAll("'", '’');

const visit = `# La visite

On frappa trois fois. Maëlle ne bougea pas : à cette heure, ce pouvait être le vent, ou quelqu'un qui aurait la politesse de repartir.

« Je sais que vous êtes là, dit Anselme. Votre fumée monte droit. »

Elle ouvrit. Il tenait un registre contre sa veste, enveloppé dans un torchon, comme on porte un plat encore chaud. Il le posa sur la table sans s'asseoir. Trente années de pluies, de récoltes et de noms, d'une écriture qui rapetissait vers la fin.

« Votre oncle comptait tout, dit-il. Il voulait que quelqu'un continue. »
`.replaceAll("'", '’');

/** What a hurried hand leaves: the review cleans it. */
export const salt = `# Le sel gris

Anselme arriva le mardi, sans prevenir, avec une brouette et un pain. Il ne dit pas bonjour. Il regarda le ciel, puis les bassins, puis Maëlle, dans cet ordre.

« Vous avez touché a l'écluse. »

Ce n'était pas une question... Elle reconnut qu'elle avait voulu faire entrer un peu d'eau, la veille, pour voir. Il hocha la tête, longtemps, comme on le fait devant un enfant ou un moteur en panne.

« L'eau, ça ne se regarde pas entrer. Ça se compte. »

Il lui montra alors les marques, sur le montant de bois : une entaille par saison,et la plus haute à hauteur d'épaule.
`
  .replaceAll("'", '’')
  .replace('l’écluse', "l'écluse");

export const saltCleaned = salt.replace('prevenir', 'prévenir').replace("touché a l'", 'touché à l’').replace('...', '…').replace('saison,et', 'saison, et');

export const files = {
  'Chapitres/01 - La cabane.md': cabin,
  'Chapitres/02 - Le sel gris.md': salt,
  'Chapitres/03 - La visite.md': visit,
  'Chapitres/04 - Grand vent.md': '',
  'Notes/Personnages.md': '# Personnages\n\n- **Maëlle**, qui a repris la saline sans la connaître\n- **Anselme**, le voisin, qui parle surtout du temps\n',
  'Notes/Lieux.md': '# Lieux\n\nL’île, la saline, le bac de six heures.\n',
  'Notes/Idées.txt': 'Une lettre dans le poêle.\nLe bac ne vient pas.\n',
  'Adaptation/Pilote.fountain': 'INT. CABANE - SOIR\n\nMaëlle allume la lampe.\n',
  '.scribouille/project.json': JSON.stringify({
    version: 1,
    tags: { draft: { name: 'Brouillon', color: 'gray' }, review: { name: 'À relire', color: 'orange' }, done: { name: 'Fini', color: 'green' } },
    entries: {
      'Chapitres/01 - La cabane.md': { tags: ['done'] },
      'Chapitres/02 - Le sel gris.md': { tags: ['review'] },
      'Chapitres/03 - La visite.md': { tags: ['draft'] },
      'Adaptation': { tags: ['draft'] },
    },
  }),
};

/** Tracks of silence: [title, artist, seconds]. */
export const tracks = [
  ['Pluie sur les tuiles', 'Bruits de saison', 1504],
  ['Le poêle, tard', 'Bruits de saison', 1138],
  ['Vent du large', 'Bruits de saison', 1812],
  ['Table de travail', 'Bruits de saison', 947],
];
