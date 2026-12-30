import { h, render } from '@stencil/vitest';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { BackendError, errorText } from '../../backend/errors';
import type { Preferences, Theme } from '../../backend/generated';
import { createSimulation } from '../../backend/simulation/simulation';
import { fr } from '../../i18n/fr';
import { defaultPreferences } from '../../preferences';
import '../sc-settings-ai/sc-settings-ai';
import '../sc-settings-appearance/sc-settings-appearance';
import '../sc-settings-data/sc-settings-data';
import '../sc-settings-sound/sc-settings-sound';
import './sc-settings';

const texts = fr.settings;
const full = new BackendError({ code: 'diskFailed', detail: 'full' });

/** With the sections of the look and of the review, both seen. */
const mount = async (backend = createSimulation(), theme: Theme = 'system') => {
  const apply: Mock<(next: Preferences) => void> = vi.fn((next: Preferences) => void setProps({ preferences: next }));
  const { root, setProps, waitForChanges } = await render(
    <sc-settings backend={backend} preferences={{ ...defaultPreferences, theme }} apply={apply} changePlugins={async () => false}></sc-settings>,
  );
  const settle = async () => {
    for (let turn = 0; turn < 5; turn++) {
      await new Promise(resolve => setTimeout(resolve));
      await waitForChanges();
    }
  };
  await settle();
  root.querySelector<HTMLElement>('#sc-settings-tab-ai')!.click();
  await settle();
  const find = <T extends Element = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const click = async (selector: string) => {
    find(selector).click();
    await settle();
  };
  const type = async (value: string) => {
    const field = find<HTMLTextAreaElement>('textarea');
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await settle();
  };
  /** Where it was asked. */
  const failure = (name: 'theme' | 'program' | 'command') => root.querySelector(`[role="alert"][data-failure="${name}"]`)!.textContent;
  const failures = () => [failure('theme'), failure('program'), failure('command')];
  const shown = () => ({
    theme: Array.from(root.querySelectorAll<HTMLInputElement>('[name="sc-settings-theme"]')).find(radio => radio.checked)?.value,
    program: root.querySelector('[aria-current]')?.getAttribute('data-program'),
  });
  const choose = (field: string, value: string) => find(`[name="sc-settings-${field}"][value="${value}"]`).dispatchEvent(new Event('change'));
  const chooseTheme = (value: Theme) => choose('theme', value);
  return { backend, root, find, click, type, settle, failures, shown, choose, chooseTheme, apply };
};

const preferences = async (backend: ReturnType<typeof createSimulation>) => (await backend.settings.read()).preferences;

// The keyboard, the focus and the layout need a real page: sc-settings.browser.ts.
describe('sc-settings', () => {
  it('has a tab for each section, whose panel is made once and kept', async () => {
    const { root, find, click } = await mount();
    const tabs = Array.from(root.querySelectorAll('[role="tab"]'));
    expect(tabs.map(tab => tab.textContent)).toEqual(['Apparence', 'IA', 'Son', 'Données', 'Plugins', 'Raccourcis']);
    const state = () =>
      tabs.map(tab => [tab.getAttribute('aria-selected'), tab.getAttribute('tabindex'), root.querySelector(`#${tab.getAttribute('aria-controls')}`)!.hasAttribute('hidden')]);
    const off = ['false', '-1', true];
    expect(state()).toEqual([off, ['true', '0', false], off, off, off, off]);
    expect(root.querySelector('sc-settings-data')).toBeNull();
    const told = vi.fn();
    root.addEventListener('scSettingsTab', event => told((event as CustomEvent).detail));
    const command = find('sc-settings-ai');
    await click('#sc-settings-tab-data');
    await click('#sc-settings-tab-data');
    expect(told.mock.calls).toEqual([['data']]);
    expect(state()).toEqual([off, off, off, ['true', '0', false], off, off]);
    expect(find('sc-settings-ai')).toBe(command);
    expect(find('#sc-settings-panel-data').getAttribute('aria-labelledby')).toBe('sc-settings-tab-data');
  });

  it('saves the size and the font of the text, and says which one could not be', async () => {
    const { backend, choose, settle, root } = await mount();
    choose('textSize', 'large');
    choose('textFont', 'typewriter');
    await settle();
    expect(await preferences(backend)).toEqual({ ...defaultPreferences, textSize: 'large', textFont: 'typewriter' });
    vi.spyOn(backend.settings, 'write').mockRejectedValue(full);
    choose('textSize', 'small');
    await settle();
    expect(root.querySelector('[data-failure="textSize"]')!.textContent).toBe(`${texts.appearance.notSaved.textSize} ${errorText(full)}`);
    expect(root.querySelector('[data-failure="textFont"]')!.textContent).toBe('');
    expect(Array.from(root.querySelectorAll<HTMLInputElement>('[name="sc-settings-textSize"]')).find(radio => radio.checked)!.value).toBe('large');
  });

  it('saves each choice at once, without the user asking', async () => {
    const { backend, click, settle, chooseTheme, shown, apply, find, failures } = await mount();
    expect(shown()).toEqual({ theme: 'system', program: undefined });
    expect(find('[data-program="codex"]').tagName).toBe('DIV');
    // Both before the first one is written: none is lost.
    chooseTheme('dark');
    await click('[data-program="claude"]');
    await settle();
    expect(shown()).toEqual({ theme: 'dark', program: 'claude' });
    expect(apply.mock.calls.map(([{ theme }]) => theme)).not.toContain('light');
    expect(await preferences(backend)).toEqual({ ...defaultPreferences, theme: 'dark', provider: 'claude' });
    expect(find('[role="status"]').textContent).toBe(texts.programChosen('claude'));
    expect(failures()).toEqual(['', '', '']);
  });

  it('comes back to what is saved when a choice cannot be, and says why', async () => {
    const backend = createSimulation();
    await backend.settings.write({ ...defaultPreferences, theme: 'light', provider: 'ollama' });
    const { click, settle, chooseTheme, shown, failures } = await mount(backend, 'light');
    vi.spyOn(backend.settings, 'write').mockRejectedValue(full);
    chooseTheme('dark');
    await settle();
    await click('[data-program="claude"]');
    expect(shown()).toEqual({ theme: 'light', program: 'ollama' });
    expect(failures()).toEqual([`${texts.appearance.notSaved.theme} ${errorText(full)}`, `${fr.review.programNotSaved} ${errorText(full)}`, '']);
    vi.mocked(backend.settings.write).mockRestore();
    chooseTheme('dark');
    await settle();
    expect([shown().theme, failures()[0]]).toEqual(['dark', '']);
  });

  it('keeps the theme usable when the programs are not known', async () => {
    const backend = createSimulation();
    vi.spyOn(backend.llm, 'providers').mockRejectedValue(full);
    const { root, settle, chooseTheme, failures } = await mount(backend);
    expect(failures()[1]).toBe(`${texts.programFailed} ${errorText(full)}`);
    chooseTheme('dark');
    await settle();
    expect(failures()[1]).not.toBe('');
    expect(root.textContent).not.toContain(fr.review.looking);
    expect((await preferences(backend)).theme).toBe('dark');
  });

  it('makes a command of the program that the user chooses and of a line for each argument', async () => {
    const { backend, root, click, type, shown } = await mount();
    await click('[data-action="command"]');
    await type('--model\n\n a "b" \n   \n');
    const choose = vi.spyOn(backend.settings, 'chooseCommand');
    await click('[data-action="program"]');
    expect(choose.mock.calls).toEqual([[['--model', ' a "b" ']]]);
    expect(Array.from(root.querySelectorAll('dd')).map(element => element.textContent)).toEqual(['/usr/local/bin/mon-llm', '--model', ' a "b" ']);
    expect(shown().program).toBe('custom');
    expect(root.querySelector('textarea')).toBeNull();
  });

  it('can be closed while the programs are looked for again, and loses no choice made meanwhile', async () => {
    const { backend, root, find, click, settle, chooseTheme, shown } = await mount();
    const close = vi.fn();
    root.addEventListener('scSettingsClose', close);
    await click('[data-action="command"]');
    const known = await backend.llm.providers();
    let answer!: () => void;
    vi.spyOn(backend.llm, 'providers').mockReturnValue(new Promise(resolve => (answer = () => resolve(known))));
    await click('[data-action="program"]');
    chooseTheme('dark');
    await settle();
    find('dialog').dispatchEvent(new Event('cancel'));
    expect(close).toHaveBeenCalledOnce();
    answer();
    await settle();
    expect(shown().theme).toBe('dark');
    expect(await preferences(backend)).toEqual({ ...defaultPreferences, theme: 'dark', provider: 'custom' });
  });

  it('changes nothing when the user gives up, and says why a command is refused', async () => {
    const { backend, root, click, type, failures, shown } = await mount();
    await click('[data-action="command"]');
    await type('--quiet');
    backend.controls.cancelNextDialog();
    await click('[data-action="program"]');
    expect([root.querySelector('sc-settings-ai dl'), failures()[2], root.querySelector('textarea')!.value]).toEqual([null, '', '--quiet']);

    backend.controls.failNext({ code: 'notAProgram' });
    await click('[data-action="program"]');
    expect(failures()[2]).toBe(`${errorText({ code: 'notAProgram' })} ${texts.commandNotSaved}`);
    await type('a'.repeat(5000));
    await click('[data-action="program"]');
    expect(failures()[2]).toBe(texts.tooLong);
    expect(shown().program).toBeUndefined();
  });

  it('says that the program of the command is gone', async () => {
    const backend = createSimulation();
    await backend.settings.chooseCommand([]);
    vi.spyOn(backend.llm, 'providers').mockResolvedValue([{ id: 'custom', available: false }]);
    const { root } = await mount(backend);
    for (const text of [texts.commandGone, texts.noArgument, fr.review.programGone(fr.review.programs.custom), fr.review.noProgram]) expect(root.textContent).toContain(text);
  });
});
