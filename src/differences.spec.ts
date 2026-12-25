import { describe, expect, it } from 'vitest';
import { differences, fold, hunksOf, type Block, type Line, type Piece } from './differences';

/** A line with its changed passages between brackets. */
const marked = (line: Line) => line.map(({ text, changed }) => (changed ? `[${text}]` : text)).join('');

const shown = (blocks: Block[]) => blocks.map(block => (block.changed ? { before: block.before.map(marked), after: block.after.map(marked) } : block.lines));

/** The two texts that the blocks describe. */
const rebuilt = (blocks: Block[]) =>
  (['before', 'after'] as const).map(side =>
    blocks.flatMap(block => (block.changed ? block[side].map(line => line.map(passage => passage.text).join('')) : block.lines)).join('\n'),
  );

/** Both texts in one, with what is removed between hyphens and what is added between plus signs. */
const together = (before: string, after: string) =>
  differences(before, after)
    .map(block =>
      block.changed ? block.together.map(({ text, change }) => (change ? (change === 'added' ? `+${text}+` : `-${text}-`) : text)).join('') : `(${block.lines.length})`,
    )
    .join('|');

describe('differences', () => {
  it('says nothing of two texts that have the same lines, whatever their end', () => {
    expect(differences('', '')).toEqual([]);
    expect(shown(differences('a\n\nb\n', 'a\n\nb'))).toEqual([['a', '', 'b']]);
  });

  it('marks the words that differ in a line', () => {
    expect(shown(differences('Un\nIl était une fois.\nFin', 'Un\nIl était une nuit, une fois.\nFin'))).toEqual([
      ['Un'],
      { before: ['Il était une fois.'], after: ['Il était une [nuit, une ]fois.'] },
      ['Fin'],
    ]);
    expect(shown(differences('Le train part à midi.', 'Le train arrive à minuit.'))).toEqual([{ before: ['Le train [part] à [midi].'], after: ['Le train [arrive] à [minuit].'] }]);
  });

  it('keeps apart the lines that only one text has', () => {
    expect(shown(differences('a\nc', 'a\nb\nc'))).toEqual([['a'], { before: [], after: ['[b]'] }, ['c']]);
    expect(shown(differences('a\nb\nc', 'a\nc'))).toEqual([['a'], { before: ['[b]'], after: [] }, ['c']]);
    expect(shown(differences('', 'a\n'))).toEqual([{ before: [], after: ['[a]'] }]);
  });

  it('marks everything of two lines with little in common', () => {
    expect(shown(differences('Il pleuvait sur la gare.', 'Personne ne vint ce soir.'))).toEqual([
      { before: ['[Il pleuvait sur la gare.]'], after: ['[Personne ne vint ce soir.]'] },
    ]);
  });

  it('gives back both texts, whatever they are', () => {
    let seed = 7;
    const roll = (faces: number) => (seed = (seed * 48271) % 2147483647) % faces;
    const words = ['le', 'train', 'été', '«', '»', ',', ' ', ' ', '\n', '\n', '👩‍🚀'];
    const text = () => Array.from({ length: roll(40) }, () => words[roll(words.length)]).join('');
    for (let turn = 0; turn < 500; turn++) {
      const [before, after] = [text(), text()];
      expect(rebuilt(differences(before, after))).toEqual([before.replace(/\n$/, ''), after.replace(/\n$/, '')]);
    }
  });

  it('tells both texts as one', () => {
    expect(together('Un\nLe train part à midi.', 'Un\nLe train arrive à minuit.')).toBe('(1)|Le train -part-+arrive+ à -midi-+minuit+.');
    // The space between two changed words goes with them.
    expect(together('Le train part demain matin.', 'Le train arrive hier soir.')).toBe('Le train -part demain matin-+arrive hier soir+.');
    expect(together('Un deux trois', 'Un trois')).toBe('Un -deux -trois');
    expect(together('Oui...', 'Oui…')).toBe('Oui-...-+…+');
    // Two paragraphs put together, and one that is removed.
    expect(together('Il pleut.\n\nIl neige.', 'Il pleut. Il neige.')).toBe('Il pleut.-\n\n-+ +Il neige.');
    expect(together('a\nb\nc', 'a\nc')).toBe('(1)|-b-|(1)');
    expect(together('Il pleuvait sur la gare.', 'Personne ne vint ce soir.')).toBe('-Il pleuvait sur la gare.-+Personne ne vint ce soir.+');
  });

  it('tells a paragraph that comes from those that stay around it', () => {
    expect(together('Un.\n\nDeux.\n\nTrois.', 'Un.\n\nNouveau.\n\nDeux.')).toBe('(2)|+Nouveau.\n+|(1)|-\nTrois.-');
  });

  it('gives back both texts from the one they are told as', () => {
    let seed = 5;
    const roll = (faces: number) => (seed = (seed * 48271) % 2147483647) % faces;
    const words = ['le', 'train', 'été', ',', ' ', ' ', ' ', '\n'];
    const text = () => Array.from({ length: roll(30) }, () => words[roll(words.length)]).join('');
    const side = (pieces: Piece[], left: Piece['change']) =>
      pieces
        .filter(({ change }) => change !== left)
        .map(piece => piece.text)
        .join('');
    for (let turn = 0; turn < 1000; turn++) {
      for (const block of differences(text(), text())) {
        if (!block.changed) continue;
        const [before, after] = [block.before, block.after].map(lines => lines.map(line => line.map(passage => passage.text).join('')).join('\n'));
        expect([side(block.together, 'added'), side(block.together, 'removed')]).toEqual([before, after]);
      }
    }
  });

  it('compares long texts that have nothing in common without going through every pair', () => {
    const long = (mark: string) => Array.from({ length: 20_000 }, (_, line) => `${mark} ${line}`).join('\n');
    const blocks = differences(long('a'), long('b'));
    expect(rebuilt(blocks)).toEqual([long('a'), long('b')]);
  });

  it('keeps each paragraph in its place in a long text where they all changed', () => {
    const long = (mark: string) => Array.from({ length: 1500 }, (_, index) => `Le train ${index} part de l${mark}ouest.`).join('\n\n');
    const blocks = differences(long("'"), long('’'));
    expect(blocks.filter(({ changed }) => changed)).toHaveLength(1500);
    expect(rebuilt(blocks)).toEqual([long("'"), long('’')]);
  });
});

describe('fold', () => {
  const lines = ['1', '2', '3', '4', '5', '6', '7'];

  it('keeps two lines near each change', () => {
    expect(fold(lines, false, false)).toEqual({ before: ['1', '2'], left: ['3', '4', '5'], after: ['6', '7'] });
    expect(fold(lines, true, false)).toEqual({ before: [], left: ['1', '2', '3', '4', '5'], after: ['6', '7'] });
    expect(fold(lines, false, true)).toEqual({ before: ['1', '2'], left: ['3', '4', '5', '6', '7'], after: [] });
  });

  it('hides nothing for one line', () => {
    expect(fold(lines.slice(0, 5), false, false)).toEqual({ before: lines.slice(0, 5), left: [], after: [] });
    expect(fold(['1'], false, false)).toEqual({ before: ['1'], left: [], after: [] });
  });
});

it('hunksOf says how to go from some lines to others', () => {
  expect(hunksOf(['a', 'b', 'c'], ['a', 'b', 'c'])).toEqual([]);
  expect(hunksOf(['a', 'b', 'c'], ['A', 'b', 'x', 'c', 'd'])).toEqual([
    { from: 0, to: 1, lines: ['A'] },
    { from: 2, to: 2, lines: ['x'] },
    { from: 3, to: 3, lines: ['d'] },
  ]);
  expect(hunksOf(['a', 'b', 'c'], ['a'])).toEqual([{ from: 1, to: 3, lines: [] }]);
});
