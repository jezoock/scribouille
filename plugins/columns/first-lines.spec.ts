import { describe, expect, it } from 'vitest';
import { firstLines } from './first-lines';

const textsOf = (source: string, type = 'markdown') => firstLines(source, type).map(({ text }) => text);

describe('the first lines of a Markdown document', () => {
  it('have no mark of the syntax, and a heading stays one', () => {
    expect(firstLines('---\ntitle: Un\n---\n\n# Le *départ* #\nLe train partait à **six heures**.\n\nSuite\n---\n\n## 2. Nuit', 'markdown')).toEqual([
      { text: 'Le départ', level: 1 },
      { text: 'Le train partait à six heures.' },
      { text: 'Suite' },
      { text: '2. Nuit', level: 2 },
    ]);
    expect(firstLines('Le départ\n===\nUn.', 'markdown')).toEqual([{ text: 'Le départ', level: 1 }, { text: 'Un.' }]);
  });

  it.each([
    ['**gras**, __gras__, *italique*, _italique_, ***les deux***, ~~barré~~', 'gras, gras, italique, italique, les deux, barré'],
    ['un [lien](https://exemple.org "Titre"), une ![carte](carte.png), une [note][1] et `du code`', 'un lien, une carte, une note et du code'],
    ['<https://exemple.org> et <b>du HTML</b>', 'https://exemple.org et du HTML'],
    // What looks like a mark and is not one.
    ['2 * 3 * 4, mon_nom_propre, \\*étoile\\*, 5 < 6', '2 * 3 * 4, mon_nom_propre, *étoile*, 5 < 6'],
    ['> « Tu verras »\n> dit-elle.', '« Tu verras »\ndit-elle.'],
    ['- un\n- [x] deux\n  * trois\n1. quatre', '• un\n• deux\n• trois\n1. quatre'],
    ['| Nom | Âge |\n| --- | :-: |\n| Jeanne | 30 |', 'Nom · Âge\nJeanne · 30'],
    ['Avant.<!-- à revoir\n\nencore -->', 'Avant.'],
    ['Avant.\n[1]: https://exemple.org', 'Avant.'],
  ])('%s', (source, text) => {
    expect(textsOf(source)).toEqual([text]);
  });

  it('are parted as the blocks are, without rules nor the fences of a code', () => {
    expect(textsOf('Un.\n\n***\n\nDeux.\n\n```js\nlet x;\n```\nTrois.')).toEqual(['Un.', 'Deux.', 'let x;', 'Trois.']);
  });

  it('stop soon in a long one, and are none in an empty one', () => {
    expect(textsOf(Array.from({ length: 50 }, (_, index) => `Ligne ${index}.`).join('\n\n'))).toHaveLength(8);
    expect(firstLines('Elle posa son sac. '.repeat(100_000), 'markdown')[0].text.length).toBeLessThan(3001);
    expect([firstLines('', 'markdown'), firstLines('\n \n', 'plain'), firstLines('---\na: 1\n---\n', 'markdown')]).toEqual([[], [], []]);
  });
});

it('are as they are written in a plain text, or in a type that is not known', () => {
  expect(textsOf('# Un\n  *deux*\n\nTrois', 'plain')).toEqual(['# Un\n  *deux*', 'Trois']);
  expect(textsOf('# Un', 'poem')).toEqual(['# Un']);
});

it('of a screenplay have its title, its scenes and its speeches', () => {
  const source =
    'Title: _La gare_\nAuthor: M.\n    K.\n\nINT. GARE - NUIT #1#\n\n/* non */Jeanne attend.\n\n@McAvoy ^\n(bas)\nIl est *tard*.\n\n> FONDU AU NOIR.\n\n===\n\n.LE QUAI\n\n> Fin <\n';
  expect(firstLines(source, 'screenplay')).toEqual([
    { text: 'La gare', level: 1 },
    { text: 'INT. GARE - NUIT', level: 3 },
    { text: 'Jeanne attend.' },
    { text: 'McAvoy\n(bas)\nIl est tard.' },
    { text: 'FONDU AU NOIR.' },
    { text: 'LE QUAI', level: 3 },
    { text: 'Fin' },
  ]);
  expect(textsOf('Jeanne attend.\n', 'screenplay')).toEqual(['Jeanne attend.']);
});
