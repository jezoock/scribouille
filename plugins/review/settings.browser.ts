import { beforeEach, describe, expect, it } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import type { Simulation } from '../../src/backend/simulation/simulation';
import { officialLoader, officialPlugins } from '../../test/plugins/official';
import { createSimulation } from '../../src/backend/simulation/simulation';
import { fr as texts } from './fr';

const first = 'Chapitres/01 - Le départ.md';
const tab = '#sc-settings-tab-review--program';

let backend: Simulation;

const query = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const find = <T extends Element = HTMLElement>(selector: string): T => {
  const element = query<T>(selector);
  if (!element) throw new Error(`No element matches ${selector}`);
  return element;
};
const content = '.km-editor__content';
const dialog = () => query<HTMLDialogElement>('sc-settings dialog');
const type = (keys: string) => userEvent.keyboard(keys);
const hasFocus = (selector: string) => expect.poll(() => document.activeElement?.matches(selector) ?? false).toBe(true);
const isClosed = () => expect.poll(dialog).toBeNull();
/** Goes on with Tab until this has the keyboard, as a user without a mouse. */
const tabTo = async (selector: string) => {
  for (let count = 0; count < 20 && !document.activeElement?.matches(selector); count++) await type('{Tab}');
  expect(document.activeElement?.matches(selector)).toBe(true);
};
/** Its section of the settings, from the text, with the keyboard. */
const open = async () => {
  await type('{Control>},{/Control}');
  await hasFocus('sc-settings [role="tab"][aria-selected="true"]');
  await type('{End}');
  await hasFocus(tab);
  expect(find(tab).textContent).toBe('IA');
  await expect.poll(() => query('review-settings [data-program]')?.checkVisibility() ?? false).toBe(true);
};

beforeEach(async () => {
  backend = createSimulation();
  backend.controls.setPlugins(await officialPlugins('review'));
  // Its project is the first one of the simulation.
  localStorage.setItem('sc-tabs:project-1', JSON.stringify({ paths: [first], front: first }));
  document.body.replaceChildren(Object.assign(document.createElement('sc-app'), { backend, pluginLoader: officialLoader }));
  await expect.poll(() => query(`${content} h1`)?.textContent).toBe('Le départ');
  await hasFocus(content);
});

describe('the settings of the review', () => {
  it('do everything with the keyboard alone', async () => {
    await open();
    await tabTo('[data-program="ollama"]');
    await type('{Enter}');
    await expect.poll(async () => (await backend.llm.choice()).provider).toBe('ollama');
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
    await hasFocus('[data-action="program"]');
    expect(await backend.llm.choice()).toEqual({ provider: 'ollama', customCommand: null });
    await type('{Enter}');
    await hasFocus('[data-action="command"]');
    expect((await backend.llm.choice()).customCommand?.arguments).toEqual(['--model', 'un, deux']);
    await expect.poll(() => find('[data-program="custom"]').getAttribute('aria-current')).toBe('true');

    // To replace it, from the arguments there are.
    await type('{Enter}');
    await hasFocus('textarea');
    expect(find<HTMLTextAreaElement>('textarea').value).toBe('--model\nun, deux');
    await type('{Escape}');
    await isClosed();
    await hasFocus(content);

    // The choice beside the text has it at once.
    await type('{Control>}{Shift>}K{/Shift}{/Control}');
    await expect.poll(() => query('review-actions')?.textContent).toContain(texts.with('custom'));
  });

  it('take the key of an online service and its model with the keyboard alone, and forget the key at once', async () => {
    const service = (selector: string) => `[data-service="anthropic"] ${selector}`;
    const key = 'sk-une-cle-de-test';
    await open();
    await tabTo(service('[data-action="key"]'));
    await type('{Enter}');
    await hasFocus(service('input'));
    expect(find<HTMLInputElement>(service('input')).type).toBe('password');
    // Nothing is sent without a key.
    await type('{Enter}');
    expect(find(service('[role="alert"]')).textContent).toBe(texts.services.missing);

    // The user refuses, then the service.
    const inPage = () => document.documentElement.outerHTML.includes(key) || [...document.querySelectorAll('input')].some(({ value }) => value.includes(key));
    backend.controls.cancelNextDialog();
    await type(`${key}{Enter}`);
    await expect.poll(inPage).toBe(false);
    await hasFocus(service('input'));
    expect(find(service('[role="alert"]')).textContent).toBe('');
    const { saveKey } = backend.llm;
    backend.llm.saveKey = async () => Promise.reject({ code: 'llmRefused', provider: 'anthropic', reason: 'key', detail: '' });
    await type(`${key}{Enter}`);
    await expect.poll(() => find(service('[role="alert"]')).textContent).toMatch(/^Anthropic refuse cette clé/);
    await hasFocus(service('input'));
    backend.llm.saveKey = saveKey;

    // While it is checked, the settings stay there and say so.
    const release = backend.controls.holdNextCheck();
    await type(`${key}{Enter}`);
    await expect.poll(() => find(service('[role="status"]')).textContent).toBe(texts.services.checking('anthropic'));
    expect(inPage()).toBe(false);
    await type('{Escape}');
    expect(dialog()).not.toBeNull();
    // It cannot be given up any more.
    const cancel = find(service('[data-action="cancel"]'));
    expect(cancel.closest('[aria-disabled]')?.getAttribute('aria-disabled')).toBe('true');
    cancel.click();
    await new Promise(requestAnimationFrame);
    expect(query(service('input'))).not.toBeNull();
    release();

    await hasFocus(service('select'));
    expect(find(service('[role="status"]')).textContent).toBe(texts.services.saved);
    expect((await backend.llm.choice()).provider).toBeNull();
    await userEvent.selectOptions(find<HTMLSelectElement>(service('select')), 'Petit modèle');
    await expect.poll(() => find('[data-program="anthropic"]').textContent).toContain(texts.model('Petit modèle'));
    expect(find('[data-program="anthropic"]').getAttribute('aria-current')).toBe('true');
    expect(find(service('[role="status"]')).textContent).toBe(texts.services.chosen('anthropic', 'Petit modèle'));

    // Beside the text, with its model.
    await type('{Escape}');
    await isClosed();
    await type('{Control>}{Shift>}K{/Shift}{/Control}');
    await expect.poll(() => query('review-actions')?.textContent).toContain(texts.with('anthropic', 'Petit modèle'));
    expect(query('review-actions')!.textContent).toContain(texts.destinations.anthropic);
    expect(inPage()).toBe(false);

    // Without its key, nothing else takes its place.
    await type('{Escape}');
    await hasFocus(content);
    await open();
    await tabTo(service('[data-action="remove"]'));
    await type('{Enter}');
    await hasFocus(service('[data-action="key"]'));
    expect(query('[data-program="anthropic"]')).toBeNull();
    expect(query('[data-program][aria-current]')).toBeNull();
  });

  it('say that a system without a keychain has no online service', async () => {
    backend.controls.removeKeychain();
    await open();
    await expect.poll(() => find('review-settings').textContent).toContain(texts.services.unsupported);
    expect(query('review-service')).toBeNull();
  });

  it('stay there while the native dialogs are open', async () => {
    let answer!: () => void;
    backend.llm.chooseCommand = () => new Promise(resolve => (answer = () => resolve(null)));
    await open();
    await userEvent.click(find('[data-action="command"]'));
    await userEvent.click(find('[data-action="program"]'));
    await type('{Escape}');
    expect(dialog()).not.toBeNull();
    answer();
    await expect
      .poll(async () => {
        await type('{Escape}');
        return dialog();
      })
      .toBeNull();
  });

  it('stay there when a selection in the arguments ends beside them', async () => {
    await open();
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
  ])('fit in a window of %i by %i pixels, with a long command', async (width, height) => {
    await page.viewport(width, height);
    const long = { program: `/home/moi/${'un-dossier/'.repeat(12)}mon-llm`, arguments: ['--system', 'x'.repeat(200), ' une  phrase '] };
    backend.llm.choice = async () => ({ provider: null, customCommand: long });
    await open();
    await expect.poll(() => query('review-settings dl')?.textContent).toContain(long.program);
    await userEvent.click(find('[data-action="command"]'));
    await hasFocus('textarea');
    const { left, right, top, bottom } = dialog()!.getBoundingClientRect();
    expect([left >= 0, right <= width, top >= 0, bottom <= height]).toEqual([true, true, true, true]);
    expect(dialog()!.scrollWidth).toBeLessThanOrEqual(dialog()!.clientWidth);
    // The spaces are kept.
    expect(find('review-settings dd:last-child').innerText).toBe(' une  phrase ');
    // The form of a key too.
    await userEvent.click(find('[data-service="anthropic"] [data-action="key"]'));
    await hasFocus('[data-service="anthropic"] input');
    expect(dialog()!.scrollWidth).toBeLessThanOrEqual(dialog()!.clientWidth);
    expect(find('.sc-settings__panel:not([hidden])').scrollWidth).toBeLessThanOrEqual(find('.sc-settings__panel:not([hidden])').clientWidth);
    await userEvent.click(find('sc-settings [data-answer="cancel"]'));
    await isClosed();
  });

  it('have the shortcut, with its keys', async () => {
    await open();
    await userEvent.click(find('#sc-settings-tab-shortcuts'));
    const label = find('[data-panel="review--text"]').getAttribute('aria-label')!;
    const row = [...document.querySelectorAll('#sc-settings-panel-shortcuts dt')].find(({ textContent }) => textContent === label);
    expect(row?.parentElement?.textContent).toContain('Maj');
  });
});
