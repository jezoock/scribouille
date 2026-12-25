import { h, render } from '@stencil/vitest';
import { describe, expect, it, vi } from 'vitest';
import { differences } from '../../differences';
import { fr } from '../../i18n/fr';
import type { Outcome } from '../sc-review/review';
import './sc-review-proposal';

const texts = fr.review;
const outcomeOf = (before: string, after: string, changes: Partial<Outcome> = {}): Outcome => {
  const blocks = differences(before, after);
  return { before, after, blocks, changes: blocks.filter(({ changed }) => changed).length, kept: 0, shortened: false, ...changes };
};
const counts = { sent: 300, answered: 100 };
const answers = (root: Element) => Array.from(root.querySelectorAll<HTMLElement>('[data-answer]')).map(({ dataset }) => dataset.answer);

describe('sc-review-proposal', () => {
  it('says to a screen reader what is removed and added, and folds what does not change', async () => {
    const same = Array.from({ length: 9 }, (_, index) => `Paragraphe ${index}.`).join('\n\n');
    const { root } = await render(
      <sc-review-proposal heading="Nettoyage" outcome={outcomeOf(`${same}\n\nIl fait beau.`, `${same}\n\nIl fait froid.`)} counts={counts}></sc-review-proposal>,
    );
    expect(root.querySelector('del')!.textContent).toContain(texts.legend.removed);
    const [removed, added] = [root.querySelector('.sc-review-proposal__text del')!, root.querySelector('.sc-review-proposal__text ins')!];
    expect(removed.textContent!.replace(/\s+/g, ' ')).toBe(`${texts.removed} beau ${texts.end}`.replace(/\s+/g, ' '));
    expect(added.textContent!.replace(/\s+/g, ' ')).toBe(`${texts.added} froid ${texts.end}`.replace(/\s+/g, ' '));
    expect(root.querySelector('.sc-review-proposal__folded')!.textContent).toBe(texts.sameLines(8));
    expect(answers(root)).toEqual(['accept', 'refuse', 'again', 'back']);
  });

  it('gives the warnings, and the answer', async () => {
    const said = vi.fn();
    const { root } = await render(
      <sc-review-proposal
        heading="Nettoyage"
        outcome={outcomeOf('Un.', 'Deux.', { kept: 2, lost: '<p>', shortened: true })}
        counts={counts}
        onScReviewAnswer={(event: CustomEvent) => said(event.detail)}
      ></sc-review-proposal>,
    );
    expect(Array.from(root.querySelectorAll('.sc-review-proposal__notes p'), note => note.textContent)).toEqual([
      texts.shortened(fr.wordCount(300), fr.wordCount(100)),
      texts.kept(2),
      texts.lost('<p>'),
    ]);
    const accept = root.querySelector('[data-answer="accept"]')!;
    // The second click of a double click on what was there before.
    accept.dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true }));
    accept.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }));
    expect(said.mock.calls).toEqual([['accept']]);
  });

  it('cannot be accepted when nothing is left to change, nor when it no longer has its place', async () => {
    const { root, setProps } = await render(<sc-review-proposal heading="Nettoyage" outcome={outcomeOf('Un.', 'Un.')} counts={counts}></sc-review-proposal>);
    expect(root.querySelector('.sc-review-proposal__notes')!.textContent).toBe(texts.nothingLeft);
    expect(answers(root)).toEqual(['refuse', 'copy', 'again', 'back']);
    await setProps({ outcome: outcomeOf('Un.', 'Deux.'), blocked: true, notice: texts.stale });
    expect(root.querySelector('.sc-review-proposal__notes')!.textContent).toBe(texts.stale);
    expect(answers(root)).toEqual(['refuse', 'copy', 'again', 'back']);
  });
});
