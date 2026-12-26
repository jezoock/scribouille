import { h, render } from '@stencil/vitest';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { BackendError, errorText } from '../../backend/errors';
import type { Theme } from '../../backend/generated';
import { createSimulation } from '../../backend/simulation/simulation';
import { fr } from '../../i18n/fr';
import '../sc-theme/sc-theme';
import './sc-settings';

const texts = fr.settings;
const full = new BackendError({ code: 'diskFailed', detail: 'full' });

const mount = async (backend = createSimulation(), theme: Theme = 'system') => {
  const applyTheme: Mock<(next: Theme) => void> = vi.fn((next: Theme) => void setProps({ theme: next }));
  const { root, setProps, waitForChanges } = await render(<sc-settings backend={backend} theme={theme} applyTheme={applyTheme}></sc-settings>);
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
  const type = async (value: string) => {
    const field = find<HTMLTextAreaElement>('textarea');
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await settle();
  };
  const failures = () => Array.from(root.querySelectorAll('[role="alert"]')).map(element => element.textContent);
  const shown = () => ({ theme: (root.querySelector('sc-theme') as HTMLScThemeElement).value, program: root.querySelector('[aria-current]')?.getAttribute('data-program') });
  const chooseTheme = (value: Theme) => find('sc-theme').dispatchEvent(new CustomEvent('scThemeChange', { detail: value }));
  return { backend, root, find, click, type, settle, failures, shown, chooseTheme, applyTheme };
};

const preferences = async (backend: ReturnType<typeof createSimulation>) => (await backend.settings.read()).preferences;

// The keyboard, the focus and the layout need a real page: sc-settings.browser.ts.
describe('sc-settings', () => {
  it('saves each choice at once, without the user asking', async () => {
    const { backend, click, settle, chooseTheme, shown, applyTheme, find, failures } = await mount();
    expect(shown()).toEqual({ theme: 'system', program: undefined });
    expect(find('[data-program="codex"]').tagName).toBe('DIV');
    // Both before the first one is written: none is lost.
    chooseTheme('dark');
    await click('[data-program="claude"]');
    await settle();
    expect(shown()).toEqual({ theme: 'dark', program: 'claude' });
    expect(applyTheme.mock.calls).toEqual([['dark']]);
    expect(await preferences(backend)).toEqual({ theme: 'dark', provider: 'claude' });
    expect(find('[role="status"]').textContent).toBe(texts.programChosen('claude'));
    expect(failures()).toEqual(['', '', '']);
  });

  it('comes back to what is saved when a choice cannot be, and says why', async () => {
    const backend = createSimulation();
    await backend.settings.write({ theme: 'light', provider: 'ollama' });
    const { click, settle, chooseTheme, shown, failures } = await mount(backend, 'light');
    vi.spyOn(backend.settings, 'write').mockRejectedValue(full);
    chooseTheme('dark');
    await settle();
    await click('[data-program="claude"]');
    expect(shown()).toEqual({ theme: 'light', program: 'ollama' });
    expect(failures()).toEqual([`${fr.themeNotSaved} ${errorText(full)}`, `${fr.review.programNotSaved} ${errorText(full)}`, '']);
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
    expect(await preferences(backend)).toEqual({ theme: 'dark', provider: 'custom' });
  });

  it('changes nothing when the user gives up, and says why a command is refused', async () => {
    const { backend, root, click, type, failures, shown } = await mount();
    await click('[data-action="command"]');
    await type('--quiet');
    backend.controls.cancelNextDialog();
    await click('[data-action="program"]');
    expect([root.querySelector('dl'), failures()[2], root.querySelector('textarea')!.value]).toEqual([null, '', '--quiet']);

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
