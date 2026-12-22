import type { Content } from './disk';

/** The project of `npm start`: every type of document, tags, and files that the application must not damage. */
export const sampleFiles: Record<string, Content> = {
  'Chapitres/01 - Le départ.md': `# Le départ

Le train partait à **six heures**. Jeanne était arrivée la veille, par prudence, avec une valise trop lourde et un livre trop court.

> « On ne part jamais tout à fait », disait sa grand-mère.
`,
  'Chapitres/02 - La traversée.md': `# La traversée

Il pleuvait sur la gare comme il pleut dans les romans...  Le contrôleur avait l'air très fatigué.
`,
  'Chapitres/03 - L’arrivée.md': '',
  'Notes/Personnages.md': `# Personnages

- **Jeanne**, trente ans, ne sait pas nager
- **Le contrôleur**, qui n’a pas de nom
`,
  // Written on Windows, with a byte order mark.
  'Notes/Idées.txt': '\ufeffUne lettre retrouvée.\r\nUn orage au bon moment.\r\n',
  // In Latin-1: the application refuses it.
  'Notes/Vieille lettre.txt': new Uint8Array([0xc0, 0x20, 0x62, 0x69, 0x65, 0x6e, 0x74, 0xf4, 0x74]),
  'Scénario/La gare.fountain': `Title: La gare

INT. GARE - NUIT

Jeanne attend, seule, sous l’horloge.

LE CONTRÔLEUR
Il n’y a plus de train, madame.
`,
  // Not a real image: the application only shows its name.
  'Carte.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  '.scribouille/project.json': `${JSON.stringify(
    {
      version: 1,
      tags: { brouillon: { name: 'Brouillon', color: 'gray' }, relire: { name: 'À relire', color: 'orange' }, fini: { name: 'Fini', color: 'green' } },
      entries: {
        'Chapitres/01 - Le départ.md': { tags: ['fini'] },
        'Chapitres/02 - La traversée.md': { tags: ['brouillon', 'relire'] },
        'Scénario': { tags: ['brouillon'] },
      },
    },
    null,
    2,
  )}\n`,
};
