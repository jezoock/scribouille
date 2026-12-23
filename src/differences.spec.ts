import { describe, expect, it } from 'vitest';
import { differences, type Block, type Line } from './differences';

/** A line with its changed passages between brackets. */
const marked = (line: Line) => line.map(({ text, changed }) => (changed ? `[${text}]` : text)).join('');

const shown = (blocks: Block[]) => blocks.map(block => (block.changed ? { before: block.before.map(marked), after: block.after.map(marked) } : block.lines));

/** The two texts that the blocks describe. */
const rebuilt = (blocks: Block[]) =>
  (['before', 'after'] as const).map(side =>
    blocks.flatMap(block => (block.changed ? block[side].map(line => line.map(passage => passage.text).join('')) : block.lines)).join('\n'),
  );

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

  it('compares long texts that have nothing in common without going through every pair', () => {
    const long = (mark: string) => Array.from({ length: 20_000 }, (_, line) => `${mark} ${line}`).join('\n');
    const blocks = differences(long('a'), long('b'));
    expect(rebuilt(blocks)).toEqual([long('a'), long('b')]);
  });
});
