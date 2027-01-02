import { h, render } from '@stencil/vitest';
import { describe, expect, it, vi } from 'vitest';
import { BackendError, errorText } from '../../src/backend/errors';
import type { ProviderId } from '../../src/backend/generated';
import { createSimulation } from '../../src/backend/simulation/simulation';
import type { PluginApi } from '../../src/plugins/api';
import { fr } from './fr';
import './review-settings';
import './review-service';

const texts = fr.services;
const key = 'sk-une-cle-de-test';

const mount = async (backend = createSimulation()) => {
  const setBusy = vi.fn();
  const api = { native: { llm: backend.llm }, errorText } as unknown as PluginApi;
  const { root, waitForChanges } = await render(<review-settings api={api} dialog={{ setBusy }}></review-settings>);
  const settle = async () => {
    for (let turn = 0; turn < 8; turn++) {
      await new Promise(resolve => setTimeout(resolve));
      await waitForChanges();
    }
  };
  await settle();
  const service = (id: ProviderId) => {
    const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(`[data-service="${id}"] ${selector}`);
    return {
      find,
      click: async (action: string) => {
        find(`[data-action="${action}"]`)!.click();
        await settle();
      },
      choose: async (model: string) => {
        const field = find<HTMLSelectElement>('select')!;
        field.value = model;
        field.dispatchEvent(new Event('change'));
        await settle();
      },
      said: () => [find('[role="status"]')!.textContent, find('[role="alert"]')!.textContent],
    };
  };
  return { backend, root, settle, setBusy, service, chosen: () => root.querySelector('[aria-current]')?.getAttribute('data-program') };
};

/** With a key and a model. */
const ready = async (id: ProviderId) => {
  const backend = createSimulation();
  await backend.llm.saveKey(id, key);
  await backend.llm.chooseModel(id, 'grand');
  return backend;
};

// The keyboard and the focus need a real page: settings.browser.ts.
describe('review-service', () => {
  it('asks nothing before the user does', async () => {
    const backend = createSimulation();
    const [save, read] = [vi.spyOn(backend.llm, 'saveKey'), vi.spyOn(backend.llm, 'readModels')];
    const { root, service } = await mount(backend);
    expect([...root.querySelectorAll('review-service h4')].map(({ textContent }) => textContent)).toEqual(['Anthropic', 'OpenAI', 'Mistral']);
    for (const id of ['anthropic', 'openai', 'mistral'] as const) {
      expect(service(id).find('p')!.textContent!.trim()).toBe(fr.destinations[id]);
      expect(root.querySelector(`[data-program="${id}"]`)).toBeNull();
    }
    expect([save.mock.calls, read.mock.calls]).toEqual([[], []]);
  });

  it('sends the key once, and says what is wrong where it was typed', async () => {
    const { backend, service, setBusy } = await mount();
    const { find, click, said } = service('openai');
    await click('key');
    const save = vi.spyOn(backend.llm, 'saveKey');
    const send = async (value: string) => {
      find<HTMLInputElement>('input')!.value = value;
      await click('save');
      expect(find<HTMLInputElement>('input')?.value ?? '').toBe('');
    };
    await send('deux mots');
    expect(said()).toEqual(['', `${texts.notAKey} ${texts.notSaved}`]);
    save.mockRejectedValueOnce(new BackendError({ code: 'llmRefused', provider: 'openai', reason: 'credit', detail: 'No quota' }));
    await send(key);
    expect(said()[1]).toMatch(/plus de crédit chez OpenAI.*No quota.*n’a pas été enregistrée/);
    await send(key);
    expect(said()).toEqual([texts.saved, '']);
    expect(save.mock.calls.at(-1)).toEqual(['openai', key]);
    expect(setBusy.mock.calls.flat()).toEqual([true, false, true, false, true, false]);
    expect(find('p')!.textContent).toContain(texts.hasKey);
    expect(find('form')).toBeNull();
  });

  it('chooses a model, that a newer list may no longer have', async () => {
    const { backend, root, service, chosen, settle } = await mount(await ready('mistral'));
    const { find, click, choose, said } = service('mistral');
    expect([chosen(), find('option[selected]')!.getAttribute('value')]).toEqual(['mistral', 'grand']);
    await choose('petit');
    expect(said()).toEqual([texts.chosen('mistral', 'Petit modèle'), '']);
    expect(root.querySelector('[data-program="mistral"]')!.textContent).toContain(fr.model('Petit modèle'));

    vi.spyOn(backend.llm, 'chooseModel').mockRejectedValueOnce(new BackendError({ code: 'diskFailed', detail: 'full' }));
    await choose('grand');
    expect(said()[1]).toContain(fr.programNotSaved);
    expect(find<HTMLSelectElement>('select')!.value).toBe('petit');

    await click('key');
    find<HTMLInputElement>('input')!.value = key;
    await click('save');
    expect(said()).toEqual([texts.replaced('Petit modèle'), '']);
    expect(chosen()).toBe('mistral');

    const { providers } = backend.llm;
    vi.spyOn(backend.llm, 'providers').mockImplementation(async () =>
      (await providers()).map(provider =>
        provider.id === 'mistral' ? { ...provider, available: false, service: { ...provider.service!, model: null, models: provider.service!.models.slice(0, 1) } } : provider,
      ),
    );
    await click('refresh');
    await settle();
    expect(chosen()).toBeUndefined();
    expect(root.textContent).toContain(fr.programGone('mistral'));
    expect(find('option')!.textContent).toContain(texts.noModel);
  });

  it('sees that a key went away by another hand', async () => {
    const { backend, service } = await mount(await ready('openai'));
    await backend.llm.removeKey('openai');
    await service('openai').click('refresh');
    expect(service('openai').said()[1]).toBe(fr.programGone('openai'));
    expect(service('openai').find('select')).toBeNull();
  });

  it('forgets a key that is removed', async () => {
    const { backend, root, service, chosen } = await mount(await ready('anthropic'));
    await service('anthropic').click('remove');
    expect(service('anthropic').said()).toEqual([texts.removed, '']);
    expect([chosen(), service('anthropic').find('select'), root.querySelector('[data-program="anthropic"]')]).toEqual([undefined, null, null]);
    expect((await backend.llm.choice()).provider).toBeNull();
  });
});
