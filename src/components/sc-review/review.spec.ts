import { beforeAll, describe, expect, it } from 'vitest';
import type { Action } from '../../backend/generated';
import { differences, type Piece } from '../../differences';
import { loadRewrite } from '../sc-editor/protection';
import { linesOf, outcomeOf, targetOf, type Content } from './review';

const clean: Action = { kind: 'clean' };
const content = (changes: Partial<Content> = {}): Content => ({
  body: '# Le départ\n\nIl pleut sur la gare.',
  type: 'markdown',
  mode: 'rich',
  readonly: false,
  selected: { value: '', empty: true, id: 'a' },
  inCode: false,
  ...changes,
});
const selecting = (value: string, changes: Partial<Content> = {}) => content({ selected: { value, empty: false, id: 'b' }, ...changes });

let rewrite: Awaited<ReturnType<typeof loadRewrite>>;

beforeAll(async () => {
  rewrite = await loadRewrite();
});

describe('what a request is about', () => {
  it('is the whole document without a selection', () => {
    expect(targetOf(content())).toEqual({ text: '# Le départ\n\nIl pleut sur la gare.', type: 'markdown', words: 7, selection: undefined, inCode: false });
  });

  it('is the selection when there is one', () => {
    expect(targetOf(selecting('Il pleut'))).toEqual({ text: 'Il pleut', type: 'markdown', words: 2, selection: { value: 'Il pleut', empty: false, id: 'b' }, inCode: false });
    // Something can be done to it, even without a word.
    expect(targetOf(selecting('...'))).toMatchObject({ text: '...', words: 0 });
  });

  it('is the whole document when the selection is made of spaces, or is everything', () => {
    for (const value of ['  ', '\n', content().body]) expect(targetOf(selecting(value))).toMatchObject({ text: content().body, selection: undefined });
  });

  it('is plain text in a block of code', () => {
    expect(targetOf(selecting('let x', { inCode: true }))).toMatchObject({ type: 'plain', inCode: true });
    expect(targetOf(content({ inCode: true }))).toMatchObject({ type: 'markdown', inCode: false });
  });
});

describe('what a proposal becomes', () => {
  const outcome = (body: string, proposal: string, now: Partial<Content> = {}, action: Action = clean) => {
    const start = content({ body, type: now.type ?? 'markdown' });
    return outcomeOf(targetOf(start), action, proposal, { ...start, ...now }, rewrite);
  };

  it('is the text as it is and as it will be, and how many passages change', () => {
    expect(outcome('Un...\n\nDeux.\n\nTrois...', 'Un…\n\nDeux.\n\nTrois…')).toMatchObject({
      before: 'Un...\n\nDeux.\n\nTrois...',
      after: 'Un…\n\nDeux.\n\nTrois…',
      changes: 2,
      kept: 0,
      lost: undefined,
      shortened: false,
    });
    expect(outcome('Un.', 'Un.').changes).toBe(0);
  });

  it('is written as the editor does in the rich view: other marks of a list are not changes', () => {
    expect(outcome('- un\n- deux', '* un\n* deux')).toMatchObject({ after: '- un\n- deux', changes: 0, lost: undefined });
    expect(outcome('* un\n* deux', '* un\n* trois')).toMatchObject({ before: '- un\n- deux', after: '- un\n- trois', changes: 1 });
    expect(outcome('* un\n* deux', '* un\n* trois', { mode: 'source' })).toMatchObject({ before: '* un\n* deux', after: '* un\n* trois', changes: 1 });
    expect(outcome('* un', '- un', { type: 'plain' })).toMatchObject({ after: '- un', changes: 1 });
  });

  it('says what the rich view cannot hold', () => {
    expect(outcome('Un.', 'Un.\n\n<div>\n  <p>Deux</p>\n</div>')).toMatchObject({ after: 'Un.\n\n<div>\n<p>Deux</p>\n</div>', lost: '<p>Deux</p>' });
    expect(outcome('Un.', 'Un.\n\n<div>\n  <p>Deux</p>\n</div>', { mode: 'source' }).lost).toBeUndefined();
    expect(outcome('Un.', 'Un.\n\n<div>Deux</div>\n').lost).toBeUndefined();
    // No view keeps these characters, and nobody sees them.
    expect(outcome('Un.', 'Un\u0007.\r\n\r\nDeux.')).toMatchObject({ after: 'Un.\n\nDeux.', lost: undefined });
  });

  it('is added to what was typed meanwhile, whose passages stay', () => {
    expect(outcome('Un...\n\nDeux...', 'Un…\n\nDeux…', { body: 'Un... Encore\n\nDeux...\n\nTrois.' })).toMatchObject({
      before: 'Un... Encore\n\nDeux...\n\nTrois.',
      after: 'Un... Encore\n\nDeux…\n\nTrois.',
      changes: 1,
      kept: 1,
    });
    // The first edit wrote the whole text in the form of the editor: this is not a change of the user.
    expect(outcome('* un...\n* deux...', '* un…\n* deux…', { body: '- un...\n- deux !' })).toMatchObject({ after: '- un…\n- deux !', kept: 1 });
    expect(outcome('Un...', 'Un…', { body: 'Un ! ' })).toMatchObject({ changes: 0, kept: 1 });
  });

  it('of a selection only looks at the selection', () => {
    const start = selecting('Il pleut...');
    const now = { ...start, body: 'Tout autre chose.' };
    expect(outcomeOf(targetOf(start), clean, 'Il pleut…', now, rewrite)).toMatchObject({ before: 'Il pleut...', after: 'Il pleut…', changes: 1, kept: 0 });
    const code = selecting('a  *b', { inCode: true });
    expect(outcomeOf(targetOf(code), clean, 'a *  c', code, rewrite)).toMatchObject({ before: 'a  *b', after: 'a *  c', lost: undefined });
  });

  it('is told as short when it lost a third of its words, unless this was asked for', () => {
    const long = Array.from({ length: 30 }, (_, index) => `mot${index}`).join(' ');
    const words = (count: number) => long.split(' ').slice(0, count).join(' ');
    expect(outcome(long, words(19)).shortened).toBe(true);
    expect(outcome(long, words(20)).shortened).toBe(false);
    expect(outcome(long, words(5), {}, { kind: 'modify', instruction: 'Résume.' }).shortened).toBe(false);
    expect(outcome('Un tout petit texte.', 'Un texte.').shortened).toBe(false);
  });
});

describe('the lines of a change', () => {
  /** `-removed-`, `+added+`, one string for each line. */
  const lines = (before: string, after: string) =>
    differences(before, after)
      .flatMap(block => (block.changed ? linesOf(block) : []))
      .map(pieces => pieces.map(({ text, change }) => (change === 'removed' ? `-${text}-` : change === 'added' ? `+${text}+` : text)).join(''));

  it('are those of the text, with what is removed and added in place', () => {
    expect(lines('Il pleut fort.', 'Il pleut.')).toEqual(['Il pleut- fort-.']);
  });

  it('put a text with nothing in common under the other', () => {
    expect(lines('Un deux trois.', 'Rien')).toEqual(['-Un deux trois.-', '+Rien+']);
  });

  it('draw the end of a paragraph that comes or goes', () => {
    expect(lines('Il pleut sur la gare.\n\nLe train part ce soir.', 'Il pleut sur la gare. Le train part ce soir.').join('')).toContain('¶');
    expect(lines('Un.\nDeux.', 'Un.\n\nDeux.')).toEqual(['+¶+']);
    expect(lines('Un.\n\nDeux.', 'Un.\nDeux.')).toEqual(['-¶-']);
  });

  it('lose nothing of both texts', () => {
    const words = ['un', 'deux', 'trois', '.', '\n', '\n\n', ' ', ' ', ' '];
    let seed = 7;
    const random = (count: number) => (seed = (seed * 48271) % 2147483647) % count;
    const text = () => Array.from({ length: 12 }, () => words[random(words.length)]).join('');
    for (let count = 0; count < 500; count++) {
      const [before, after] = [text(), text()];
      for (const block of differences(before, after)) {
        if (!block.changed) continue;
        const read = (left: 'removed' | 'added') =>
          linesOf(block)
            .flat()
            .filter(({ change }) => change !== left)
            .map(piece => piece.text)
            .join('')
            .replace(/[\s¶]/g, '');
        const whole = (lines: Piece[][]) =>
          lines
            .flat()
            .map(piece => piece.text)
            .join('')
            .replace(/\s/g, '');
        expect([read('added'), read('removed')]).toEqual([whole(block.before), whole(block.after)]);
      }
    }
  });
});
