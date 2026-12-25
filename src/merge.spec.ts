import { describe, expect, it } from 'vitest';
import { merge } from './merge';

const text = (...paragraphs: string[]) => paragraphs.join('\n\n');
const base = text('Un.', 'Deux.', 'Trois.', 'Quatre.');

describe('merge', () => {
  it('is the proposal when nothing was typed meanwhile, and the text of now when nothing is proposed', () => {
    expect(merge(base, base, 'Autre chose.')).toEqual({ text: 'Autre chose.', kept: 0 });
    expect(merge(base, 'Autre chose.', base)).toEqual({ text: 'Autre chose.', kept: 0 });
    expect(merge('', 'Un.', '')).toEqual({ text: 'Un.', kept: 0 });
  });

  it('puts together changes of different passages, wherever they are', () => {
    expect(merge(base, text('Un !', 'Deux.', 'Trois.', 'Quatre.', 'Cinq.'), text('Un.', 'Deux…', 'Trois.', 'Quatre…'))).toEqual({
      text: text('Un !', 'Deux…', 'Trois.', 'Quatre…', 'Cinq.'),
      kept: 0,
    });
    // Paragraphs typed or removed before, after and between those that the proposal changes.
    expect(merge(base, text('Zéro.', 'Un.', 'Un et demi.', 'Deux.', 'Quatre.'), text('Un…', 'Deux…', 'Trois.', 'Quatre…')).text).toBe(
      text('Zéro.', 'Un…', 'Un et demi.', 'Deux…', 'Quatre…'),
    );
    // The lines of a list, without a blank line in between.
    expect(merge('- a\n- b\n- c', '- A\n- b\n- c\n- d', '- a\n- B\n- c')).toEqual({ text: '- A\n- B\n- c\n- d', kept: 0 });
  });

  it('keeps the version of the user of a passage that both changed, and counts it', () => {
    expect(merge(base, text('Un.', 'Deux, dit-il.', 'Trois.', 'Quatre.'), text('Un…', 'Deux…', 'Trois.', 'Quatre.'))).toEqual({
      text: text('Un…', 'Deux, dit-il.', 'Trois.', 'Quatre.'),
      kept: 1,
    });
    // Removed, cut in two, put with the next one.
    expect(merge(base, text('Un.', 'Trois.', 'Quatre.'), text('Un.', 'Deux…', 'Trois.', 'Quatre.'))).toEqual({ text: text('Un.', 'Trois.', 'Quatre.'), kept: 1 });
    expect(merge(base, text('Un.', 'De', 'ux.', 'Trois.', 'Quatre.'), text('Un.', 'Deux…', 'Trois…', 'Quatre.'))).toEqual({
      text: text('Un.', 'De', 'ux.', 'Trois…', 'Quatre.'),
      kept: 1,
    });
    expect(merge(base, text('Un. Deux.', 'Trois.', 'Quatre.'), text('Un…', 'Deux…', 'Trois…', 'Quatre.'))).toEqual({
      text: text('Un. Deux.', 'Trois…', 'Quatre.'),
      kept: 2,
    });
  });

  it('takes the lines one by one where the proposal has as many', () => {
    expect(merge('- a\n- b\n- c', '- a\n- b !\n- c', '- A\n- B\n- C')).toEqual({ text: '- A\n- b !\n- C', kept: 1 });
    expect(merge('- a\n- b\n- c', '- a\n- b !\n- c', '- A\n- C')).toEqual({ text: '- a\n- b !\n- c', kept: 1 });
  });

  it('keeps what the user typed where the proposal adds something', () => {
    expect(merge(base, `${base}\n\nCinq.`, `${base}\n\nFin.`)).toEqual({ text: `${base}\n\nCinq.`, kept: 1 });
  });

  it('does not count what both changed in the same way', () => {
    expect(merge(base, base.replace('Deux.', 'Deux…'), base.replace('Deux.', 'Deux…').replace('Trois.', 'Trois…'))).toEqual({
      text: base.replace('Deux.', 'Deux…').replace('Trois.', 'Trois…'),
      kept: 0,
    });
  });

  it('never loses a line that the user typed, whatever both changed', () => {
    let seed = 11;
    const roll = (faces: number) => (seed = (seed * 48271) % 2147483647) % faces;
    /** Some lines changed, removed and added, each new one with a mark of its own. */
    const changed = (lines: string[], mark: string) => {
      let count = 0;
      const fresh = () => `${mark}${++count}`;
      return lines.flatMap(line => {
        const dice = roll(8);
        if (dice === 0) return [];
        if (dice === 1) return [fresh()];
        if (dice === 2) return [line, fresh()];
        return [line];
      });
    };
    for (let turn = 0; turn < 2000; turn++) {
      const source = Array.from({ length: 1 + roll(12) }, () => ['', 'a', 'b', 'c'][roll(4)]);
      const [mine, theirs] = [changed(source, 'moi '), changed(source, 'lui ')];
      const { text: merged, kept } = merge(source.join('\n'), mine.join('\n'), theirs.join('\n'));
      const lines = merged.split('\n');
      const typed = mine.filter(line => line.startsWith('moi'));
      expect(lines.filter(line => line.startsWith('moi'))).toEqual(typed);
      // Without a passage in common, everything that was proposed is there too.
      if (!kept) expect(lines.filter(line => line.startsWith('lui'))).toEqual(theirs.filter(line => line.startsWith('lui')));
      if (mine.join() === source.join()) expect(merged).toBe(theirs.join('\n'));
    }
  });
});
