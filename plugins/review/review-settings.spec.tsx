import { h, render } from '@stencil/vitest';
import { describe, expect, it, vi } from 'vitest';
import { BackendError, errorText } from '../../src/backend/errors';
import { createSimulation } from '../../src/backend/simulation/simulation';
import type { PluginApi } from '../../src/plugins/api';
import { fr } from './fr';
import './review-settings';

const texts = fr.settings;
const full = new BackendError({ code: 'diskFailed', detail: 'full' });

const mount = async (backend = createSimulation()) => {
  const setBusy = vi.fn();
  const api = { native: { llm: backend.llm }, errorText } as unknown as PluginApi;
  const { root, waitForChanges } = await render(<review-settings api={api} dialog={{ setBusy }}></review-settings>);
  const settle = async () => {
    for (let turn = 0; turn < 5; turn++) {
      await new Promise(resolve => setTimeout(resolve));
      await waitForChanges();
    }
  };
  await settle();
  const click = async (selector: string) => {
    root.querySelector<HTMLElement>(selector)!.click();
    await settle();
  };
  const type = async (value: string) => {
    const field = root.querySelector('textarea')!;
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await settle();
  };
  /** Where it was asked. */
  const failures = () => ['program', 'command'].map(name => root.querySelector(`[role="alert"][data-failure="${name}"]`)!.textContent);
  const chosen = () => root.querySelector('[aria-current]')?.getAttribute('data-program');
  return { backend, root, click, type, settle, failures, chosen, setBusy };
};

// The keyboard, the focus and the window of the settings need a real page: settings.browser.ts.
describe('review-settings', () => {
  it('saves the program at once, without the user asking', async () => {
    const { backend, root, click, settle, chosen, failures } = await mount();
    expect(chosen()).toBeUndefined();
    expect(root.querySelector('[data-program="codex"]')!.tagName).toBe('DIV');
    // Both before the first one is written: the last one stays.
    void click('[data-program="ollama"]');
    await click('[data-program="claude"]');
    await settle();
    expect([chosen(), (await backend.llm.choice()).provider]).toEqual(['claude', 'claude']);
    expect(root.querySelector('[role="status"]')!.textContent).toBe(texts.programChosen('claude'));
    expect(failures()).toEqual(['', '']);
  });

  it('comes back to what is saved when a choice cannot be, and says why', async () => {
    const backend = createSimulation();
    await backend.llm.choose('ollama');
    const { click, chosen, failures } = await mount(backend);
    vi.spyOn(backend.llm, 'choose').mockRejectedValue(full);
    await click('[data-program="claude"]');
    expect([chosen(), failures()[0]]).toEqual(['ollama', `${fr.programNotSaved} ${errorText(full)}`]);
    vi.mocked(backend.llm.choose).mockRestore();
    await click('[data-program="claude"]');
    expect([chosen(), failures()[0]]).toEqual(['claude', '']);
  });

  it('says why the programs are not known', async () => {
    const backend = createSimulation();
    vi.spyOn(backend.llm, 'providers').mockRejectedValue(full);
    const { root, failures } = await mount(backend);
    expect(failures()).toEqual([`${texts.programFailed} ${errorText(full)}`, '']);
    expect(root.textContent).not.toContain(fr.looking);
  });

  it('makes a command of the program that the user chooses and of a line for each argument', async () => {
    const { backend, root, click, type, chosen, setBusy } = await mount();
    await click('[data-action="command"]');
    await type('--model\n\n a "b" \n   \n');
    const choose = vi.spyOn(backend.llm, 'chooseCommand');
    await click('[data-action="program"]');
    expect(choose.mock.calls).toEqual([[['--model', ' a "b" ']]]);
    expect(setBusy.mock.calls).toEqual([[true], [false]]);
    expect(Array.from(root.querySelectorAll('dd')).map(element => element.textContent)).toEqual(['/usr/local/bin/mon-llm', '--model', ' a "b" ']);
    expect(chosen()).toBe('custom');
    expect(root.querySelector('textarea')).toBeNull();
  });

  it('can be closed while the programs are looked for again, and loses no choice made meanwhile', async () => {
    const { backend, click, settle, chosen, setBusy } = await mount();
    await click('[data-action="command"]');
    const known = await backend.llm.providers();
    let answer!: () => void;
    vi.spyOn(backend.llm, 'providers').mockReturnValue(new Promise(resolve => (answer = () => resolve(known))));
    await click('[data-action="program"]');
    expect(setBusy).toHaveBeenLastCalledWith(false);
    await click('[data-program="ollama"]');
    answer();
    await settle();
    expect([chosen(), (await backend.llm.choice()).provider]).toEqual(['ollama', 'ollama']);
  });

  it('changes nothing when the user gives up, and says why a command is refused', async () => {
    const { backend, root, click, type, failures, chosen } = await mount();
    await click('[data-action="command"]');
    await type('--quiet');
    backend.controls.cancelNextDialog();
    await click('[data-action="program"]');
    expect([root.querySelector('dl'), failures()[1], root.querySelector('textarea')!.value]).toEqual([null, '', '--quiet']);

    backend.controls.failNext({ code: 'notAProgram' });
    await click('[data-action="program"]');
    expect(failures()[1]).toBe(`${errorText({ code: 'notAProgram' })} ${texts.commandNotSaved}`);
    await type('a'.repeat(5000));
    await click('[data-action="program"]');
    expect(failures()[1]).toBe(texts.tooLong);
    expect(chosen()).toBeUndefined();
  });

  it('says that the program of the command is gone', async () => {
    const backend = createSimulation();
    await backend.llm.chooseCommand([]);
    vi.spyOn(backend.llm, 'providers').mockResolvedValue([{ id: 'custom', available: false, service: null }]);
    const { root } = await mount(backend);
    for (const text of [texts.commandGone, texts.noArgument, fr.programGone('custom'), fr.noProgram]) expect(root.textContent).toContain(text);
  });
});
