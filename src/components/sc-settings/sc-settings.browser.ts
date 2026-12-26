import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import type { Simulation } from '../../backend/simulation/simulation';
import { fr } from '../../i18n/fr';

const first = 'Chapitres/01 - Le départ.md';

let backend: Simulation;

const query = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const find = <T extends Element = HTMLElement>(selector: string): T => {
  const element = query<T>(selector);
  if (!element) throw new Error(`No element matches ${selector}`);
  return element;
};
const content = () => find('.km-editor__content');
const dialog = () => query<HTMLDialogElement>('sc-settings dialog');
const type = (keys: string) => userEvent.keyboard(keys);
const shortcut = () => type('{Control>},{/Control}');
const hasFocus = (selector: string) => expect.poll(() => document.activeElement?.matches(selector) ?? false).toBe(true);
const textHasFocus = () => expect.poll(() => document.activeElement === content()).toBe(true);
const isOpen = async () => {
  await expect.poll(() => dialog()?.matches(':modal') ?? false).toBe(true);
  await hasFocus('sc-theme input:checked');
};
const isClosed = () => expect.poll(dialog).toBeNull();
const preferences = async () => (await backend.settings.read()).preferences;
const command = async () => (await backend.settings.read()).customCommand;
/** Goes on with Tab until this has the keyboard, as a user without a mouse. */
const tabTo = async (selector: string) => {
  for (let count = 0; count < 20 && !document.activeElement?.matches(selector); count++) await type('{Tab}');
  expect(document.activeElement?.matches(selector)).toBe(true);
};

beforeEach(async () => {
  const app = document.createElement('sc-app');
  // Its project is the first one of the simulation.
  localStorage.setItem('sc-tabs:project-1', JSON.stringify({ paths: [first], front: first }));
  document.body.replaceChildren(app);
  await expect.poll(() => query('.km-editor__content h1')?.textContent).toBe('Le départ');
  backend = app.backend as Simulation;
  await textHasFocus();
});

afterEach(() => page.viewport(1280, 800));

describe('sc-settings', () => {
  it.each([
    ['Escape', () => type('{Escape}')],
    ['the button', () => userEvent.click(find('sc-settings [data-answer="cancel"]'))],
    ['a click beside', () => userEvent.click(find('sc-settings dialog'), { position: { x: -40, y: 20 }, force: true })],
  ])('opens with the shortcut, closes with %s, and gives the text back with its selection', async (_name, close) => {
    await type('{Control>}{Home}{/Control}{Shift>}{ArrowRight}{ArrowRight}{/Shift}');
    expect(getSelection()!.toString()).toBe('Le');
    await shortcut();
    await isOpen();
    await close();
    await isClosed();
    await textHasFocus();
    await expect.poll(() => getSelection()!.toString()).toBe('Le');
    await type('Un');
    expect(find('.km-editor__content h1').textContent).toBe('Un départ');
  });

  it('opens with its button, that the mouse or the keyboard takes', async () => {
    await userEvent.click(find('[data-settings]'));
    await isOpen();
    await type('{Escape}');
    await textHasFocus();
    find('[data-settings]').focus();
    await type('{Enter}');
    await isOpen();
    await type('{Escape}');
    await hasFocus('[data-settings]');
  });

  it('opens in the focus mode, which goes on', async () => {
    await type('{Control>}{Shift>}F{/Shift}{/Control}');
    await expect.poll(() => query('header')).toBeNull();
    await shortcut();
    await isOpen();
    await type('{Escape}');
    await textHasFocus();
    expect(query('header')).toBeNull();
  });

  it('opens without a project', async () => {
    await userEvent.click(find(`button[aria-label="${fr.closeProject}"]`));
    await hasFocus('sc-welcome ds-trigger');
    await shortcut();
    await isOpen();
    await type('{Escape}');
    await hasFocus('sc-welcome ds-trigger');
  });

  it('takes the place of the choice of a review, and gives the text back', async () => {
    await type('{Control>}{Shift>}K{/Shift}{/Control}');
    await hasFocus('sc-review-actions *');
    await shortcut();
    await isOpen();
    await expect.poll(() => query('sc-review-actions')).toBeNull();
    await type('{Escape}');
    await textHasFocus();
  });

  it('does everything with the keyboard alone', async () => {
    await shortcut();
    await isOpen();
    await type('{ArrowRight}');
    await expect.poll(() => document.documentElement.classList.contains('km-theme-light')).toBe(true);
    await expect.poll(async () => (await preferences()).theme).toBe('light');
    await tabTo('[data-program="ollama"]');
    await type('{Enter}');
    await expect.poll(async () => (await preferences()).provider).toBe('ollama');
    await expect.poll(() => find('[data-program="ollama"]').getAttribute('aria-current')).toBe('true');
    await hasFocus('[data-program="ollama"]');

    await tabTo('[data-action="command"]');
    await type('{Enter}');
    await hasFocus('textarea');
    // The comma is one of the text here, and a new line does not send anything.
    await type('--model{Enter}un, deux{Enter}');
    await tabTo('[data-action="program"]');
    backend.controls.cancelNextDialog();
    await type('{Enter}');
    await expect.poll(async () => (await preferences()).provider).toBe('ollama');
    await hasFocus('[data-action="program"]');
    expect(await command()).toBeNull();
    await type('{Enter}');
    await hasFocus('[data-action="command"]');
    expect((await command())?.arguments).toEqual(['--model', 'un, deux']);
    await expect.poll(() => find('[data-program="custom"]').getAttribute('aria-current')).toBe('true');

    // To replace it, from the arguments there are.
    await type('{Enter}');
    await hasFocus('textarea');
    expect(find<HTMLTextAreaElement>('textarea').value).toBe('--model\nun, deux');
    await type('{Escape}');
    await textHasFocus();

    // The panel of the review has it at once.
    await type('{Control>}{Shift>}K{/Shift}{/Control}');
    await expect.poll(() => query('sc-review-actions')?.textContent).toContain(fr.review.with('custom'));
  });

  it('stays there when a selection in the arguments ends beside it', async () => {
    await shortcut();
    await isOpen();
    await userEvent.click(find('[data-action="command"]'));
    await hasFocus('textarea');
    await type('--quiet');
    await commands.drag('sc-settings textarea', 560);
    expect(dialog()).not.toBeNull();
    expect(find<HTMLTextAreaElement>('textarea').value).toBe('--quiet');
  });

  it.each([
    [720, 480],
    [360, 240],
  ])('fits in a window of %i by %i pixels, with a long command', async (width, height) => {
    await page.viewport(width, height);
    backend.settings.chooseCommand = async () => null;
    const { read } = backend.settings;
    const long = { program: `/home/moi/${'un-dossier/'.repeat(12)}mon-llm`, arguments: ['--system', 'x'.repeat(200), ' une  phrase '] };
    backend.settings.read = async () => ({ ...(await read()), customCommand: long });
    await shortcut();
    await isOpen();
    await expect.poll(() => find('sc-settings dl').textContent).toContain(long.program);
    await userEvent.click(find('[data-action="command"]'));
    await hasFocus('textarea');
    const { left, right, top, bottom } = dialog()!.getBoundingClientRect();
    expect([left >= 0, right <= width, top >= 0, bottom <= height]).toEqual([true, true, true, true]);
    expect(dialog()!.scrollWidth).toBeLessThanOrEqual(dialog()!.clientWidth);
    // The spaces are kept.
    expect(find('sc-settings dd:last-child').innerText).toBe(' une  phrase ');
    await userEvent.click(find('sc-settings [data-answer="cancel"]'));
    await isClosed();
  });
});
