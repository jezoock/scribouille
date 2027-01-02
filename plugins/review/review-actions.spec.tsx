import { h, render } from '@stencil/vitest';
import { describe, expect, it, vi } from 'vitest';
import type { Provider } from '../../src/backend/generated';
import { fr as texts } from './fr';
import type { Target } from './review';
import './review-actions';

const target: Target = { text: 'Il pleut.', type: 'markdown', words: 2, inCode: false };
const providers: Provider[] = [
  { id: 'claude', available: true, service: null },
  { id: 'codex', available: false, service: null },
  { id: 'custom', available: false, service: null },
];
const command: Provider[] = [{ id: 'custom', available: true, service: null }];

// The keyboard, the focus and the clicks elsewhere need a real page: review.browser.ts.
describe('review-actions', () => {
  it('is a dialog named by what would be sent, which does not take the page', async () => {
    const { root } = await render(<review-actions target={target} providers={providers} provider="claude"></review-actions>);
    const dialog = root.querySelector('[role="dialog"]')!;
    expect(dialog.hasAttribute('aria-modal')).toBe(false);
    expect(root.querySelector(`#${dialog.getAttribute('aria-labelledby')}`)!.textContent).toBe(texts.document(texts.wordCount(2)));
    expect(root.textContent).toContain(`${texts.with('claude')} ${texts.destinations.claude}`);
  });

  it('asks for an action, and not for an empty instruction', async () => {
    const said = vi.fn();
    const { root, setProps, waitForChanges } = await render(
      <review-actions target={target} providers={providers} provider="claude" onReviewAsk={(event: CustomEvent) => said(event.detail)}></review-actions>,
    );
    root.querySelector<HTMLElement>('[data-action="improve"]')!.click();
    root.querySelector<HTMLElement>('[data-action="modify"]')!.click();
    await waitForChanges();
    expect(root.querySelector('[role="alert"]')!.textContent).toBe(texts.instructionMissing);
    await setProps({ instruction: '  au présent ' });
    root.querySelector<HTMLElement>('[data-action="modify"]')!.click();
    expect(said.mock.calls).toEqual([[{ kind: 'improve' }], [{ kind: 'modify', instruction: 'au présent' }]]);
  });

  it('asks for the program first, with those that are not installed, and the command only when it is set', async () => {
    const said = vi.fn();
    const { root, setProps } = await render(
      <review-actions target={target} providers={providers} provider={null} onReviewProgram={(event: CustomEvent) => said(event.detail)}></review-actions>,
    );
    const programs = () => Array.from(root.querySelectorAll<HTMLElement>('[data-program]'));
    expect(programs().map(({ tagName, dataset }) => [tagName, dataset.program])).toEqual([
      ['BUTTON', 'claude'],
      ['DIV', 'codex'],
    ]);
    programs()[0].click();
    expect(said.mock.calls).toEqual([['claude']]);
    await setProps({ providers: command });
    expect(programs()[0].textContent).toContain(texts.destinations.custom);
  });

  it('says why nothing can be done', async () => {
    const { root } = await render(<review-actions target={target} obstacle={texts.empty} providers={providers} provider="claude"></review-actions>);
    expect([root.textContent, root.querySelectorAll('button')]).toEqual([texts.empty, expect.objectContaining({ length: 0 })]);
  });
});
