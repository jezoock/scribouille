import { h, render } from '@stencil/vitest';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { BackendError, errorText } from '../../backend/errors';
import type { Preferences, Theme } from '../../backend/generated';
import { createSimulation } from '../../backend/simulation/simulation';
import { fr } from '../../i18n/fr';
import { defaultPreferences } from '../../preferences';
import '../sc-settings-appearance/sc-settings-appearance';
import '../sc-settings-data/sc-settings-data';
import './sc-settings';

const texts = fr.settings;
const full = new BackendError({ code: 'diskFailed', detail: 'full' });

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
  const find = <T extends Element = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const click = async (selector: string) => {
    find(selector).click();
    await settle();
  };
  /** Where it was asked. */
  const failure = () => root.querySelector('[role="alert"][data-failure="theme"]')!.textContent;
  const shown = () => Array.from(root.querySelectorAll<HTMLInputElement>('[name="sc-settings-theme"]')).find(radio => radio.checked)?.value;
  const choose = (field: string, value: string) => find(`[name="sc-settings-${field}"][value="${value}"]`).dispatchEvent(new Event('change'));
  const chooseTheme = (value: Theme) => choose('theme', value);
  return { backend, root, find, click, settle, failure, shown, choose, chooseTheme, apply };
};

const preferences = async (backend: ReturnType<typeof createSimulation>) => (await backend.settings.read()).preferences;

// The keyboard, the focus and the layout need a real page: sc-settings.browser.ts.
describe('sc-settings', () => {
  it('has a tab for each section, whose panel is made once and kept', async () => {
    const { root, find, click } = await mount();
    const tabs = Array.from(root.querySelectorAll('[role="tab"]'));
    expect(tabs.map(tab => tab.textContent)).toEqual(['Apparence', 'Données', 'Plugins', 'Raccourcis']);
    const state = () =>
      tabs.map(tab => [tab.getAttribute('aria-selected'), tab.getAttribute('tabindex'), root.querySelector(`#${tab.getAttribute('aria-controls')}`)!.hasAttribute('hidden')]);
    const off = ['false', '-1', true];
    expect(state()).toEqual([['true', '0', false], off, off, off]);
    expect(root.querySelector('sc-settings-data')).toBeNull();
    const told = vi.fn();
    root.addEventListener('scSettingsTab', event => told((event as CustomEvent).detail));
    const look = find('sc-settings-appearance');
    await click('#sc-settings-tab-data');
    await click('#sc-settings-tab-data');
    expect(told.mock.calls).toEqual([['data']]);
    expect(state()).toEqual([off, ['true', '0', false], off, off]);
    expect(find('sc-settings-appearance')).toBe(look);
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
    const { backend, settle, chooseTheme, choose, shown, apply, failure } = await mount();
    expect(shown()).toBe('system');
    // Both before the first one is written: none is lost.
    chooseTheme('dark');
    choose('textSize', 'large');
    await settle();
    expect(shown()).toBe('dark');
    expect(apply.mock.calls.map(([{ theme }]) => theme)).not.toContain('light');
    expect(await preferences(backend)).toEqual({ ...defaultPreferences, theme: 'dark', textSize: 'large' });
    expect(failure()).toBe('');
  });

  it('comes back to what is saved when a choice cannot be, and says why', async () => {
    const backend = createSimulation();
    await backend.settings.write({ ...defaultPreferences, theme: 'light' });
    const { settle, chooseTheme, shown, failure } = await mount(backend, 'light');
    vi.spyOn(backend.settings, 'write').mockRejectedValue(full);
    chooseTheme('dark');
    await settle();
    expect([shown(), failure()]).toEqual(['light', `${texts.appearance.notSaved.theme} ${errorText(full)}`]);
    vi.mocked(backend.settings.write).mockRestore();
    chooseTheme('dark');
    await settle();
    expect([shown(), failure()]).toEqual(['dark', '']);
  });
});
