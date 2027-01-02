import { h, render } from '@stencil/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorText } from '../../backend/errors';
import type { AvailablePlugin, CommandError, PluginNeed, PluginRefusal } from '../../backend/generated';
import { createSimulation, type Simulation } from '../../backend/simulation/simulation';
import { fr } from '../../i18n/fr';
import { keepNews, type ChangePlugins } from './change';
import './sc-settings-plugins';

const texts = fr.settings.plugins;

const available = (id: string, changes: Partial<AvailablePlugin> = {}): AvailablePlugin => ({
  ...{ id, version: '1.0.0', name: `Le plugin ${id}`, description: `Ce que fait ${id}.`, size: 12400, needs: [], refusal: null },
  ...changes,
});

/** Installs these from the catalogue of the simulation. */
const installed = async (backend: Simulation, ...plugins: AvailablePlugin[]) => {
  backend.controls.setCatalogue(plugins);
  await backend.plugins.catalogue();
  for (const { id, version } of plugins) await backend.plugins.install(id, version);
};

const refused = (id: string, reason: PluginRefusal) => ({ id, version: '1.0.0', name: null, state: { kind: 'refused' as const, reason } });

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
});

afterEach(() => vi.unstubAllGlobals());

const mount = async (prepare: (backend: Simulation) => unknown = () => {}) => {
  const backend = createSimulation();
  await prepare(backend);
  /** As `sc-app` does, but the page stays. */
  const change = vi.fn<ChangePlugins>(async run => {
    await run();
    return true;
  });
  const busy = vi.fn();
  const { root, waitForChanges } = await render(
    <sc-settings-plugins backend={backend} change={change} onScSettingsBusy={({ detail }: CustomEvent<boolean>) => busy(detail)}></sc-settings-plugins>,
  );
  const settle = async () => {
    for (let turn = 0; turn < 5; turn++) {
      await new Promise(resolve => setTimeout(resolve));
      await waitForChanges();
    }
  };
  await settle();
  const find = (selector: string) => root.querySelector<HTMLElement>(selector);
  const click = async (selector: string) => {
    find(selector)!.click();
    await settle();
  };
  const open = async (...plugins: AvailablePlugin[]) => {
    if (plugins.length) backend.controls.setCatalogue(plugins);
    await click('[data-action="catalogue"]');
  };
  const [mine, theirs] = [0, 1].map(index => (id: string) => root.querySelectorAll('section')[index].querySelector<HTMLElement>(`[data-plugin="${id}"]`));
  const news = () => change.mock.calls.map(([, sentence]) => sentence);
  return { backend, change, busy, root, find, click, open, mine, theirs, news, settle };
};

describe('sc-settings-plugins', () => {
  it('says what a plugin can do, and asks GitHub only when the user wants the catalogue', async () => {
    const catalogue = vi.fn();
    const { root, backend, open } = await mount(({ plugins }) => {
      const real = plugins.catalogue;
      plugins.catalogue = () => (catalogue(), real());
    });
    for (const text of [texts.about, texts.reloads, texts.none, texts.asksGithub, texts.open]) expect(root.textContent).toContain(text);
    expect(catalogue).not.toHaveBeenCalled();
    await open();
    expect(catalogue).toHaveBeenCalledOnce();
    expect(root.textContent).toContain(texts.empty);
    expect(await backend.plugins.list()).toEqual([]);
  });

  it('shows what is installed, with why a plugin is refused', async () => {
    const { mine } = await mount(async ({ controls, ...backend }) => {
      await installed({ controls, ...backend }, available('columns', { needs: ['llm', 'git'] }), available('music'));
      const plugins = await backend.plugins.switch('music', false);
      controls.setPlugins([...plugins, refused('late', { code: 'application', version: '2.0.0' })]);
    });
    expect(mine('columns')!.textContent).toContain('Le plugin columns');
    expect(mine('columns')!.textContent).toContain('version 1.0.0');
    expect(mine('columns')!.textContent).toContain('Ce que fait columns.');
    expect(mine('columns')!.textContent).toContain(
      'Il peut aussi confier un texte au programme ou au service en ligne d’IA que vous choisissez et synchroniser le projet avec GitHub.',
    );
    const switches = ['columns', 'music', 'late'].map(id => mine(id)!.querySelector('[role="switch"]'));
    expect(switches.map(found => found && [found.getAttribute('aria-checked'), found.textContent])).toEqual([
      ['true', 'Activé Le plugin columns'],
      ['false', 'Désactivé Le plugin music'],
      null,
    ]);
    expect(mine('late')!.textContent).toContain('Il demande la version 2.0.0 de Scribouille, ou une plus récente.');
    expect(mine('late')!.querySelector('[data-action="remove"]')).not.toBeNull();
  });

  it('turns a plugin off, and stays busy until the page loads again', async () => {
    const { backend, mine, click, news, busy } = await mount(backend => installed(backend, available('columns')));
    await click('[role="switch"]');
    expect((await backend.plugins.list())[0].state.kind).toBe('off');
    expect(news()).toEqual([texts.wasTurned('Le plugin columns', false)]);
    expect(busy.mock.calls).toEqual([[true]]);
    expect(mine('columns')!.querySelector('[data-action="remove"]')!.getAttribute('aria-disabled')).toBe('true');
    await click('[data-action="remove"]');
    expect(mine('columns')!.ownerDocument.querySelector('sc-settings-plugins dialog')).toBeNull();
  });

  it('asks before it removes a plugin, and says that no document is touched', async () => {
    const { backend, root, find, click, news } = await mount(backend => installed(backend, available('columns')));
    await click('[data-action="remove"]');
    expect(find('dialog')!.textContent).toContain(texts.removeKeeps);
    await click('[data-answer="cancel"]');
    expect(find('dialog')).toBeNull();
    expect(await backend.plugins.list()).toHaveLength(1);
    await click('[data-action="remove"]');
    await click('[data-answer="confirm"]');
    expect(await backend.plugins.list()).toEqual([]);
    expect(news()).toEqual([texts.wasRemoved('Le plugin columns')]);
    expect(root.textContent).toContain(texts.removing('Le plugin columns'));
  });

  it('offers what fits what is installed', async () => {
    const { open, theirs, mine } = await mount(async backend => {
      await installed(backend, ...['same', 'old', 'recent'].map(id => available(id, { version: '1.9.0' })));
      backend.controls.setPlugins([
        ...(await backend.plugins.list()),
        refused('broken', { code: 'file', path: 'main.js' }),
        refused('double', { code: 'taken', name: 'Colonnes', by: null }),
      ]);
    });
    await open(
      ...[available('same', { version: '1.9.0' }), available('old', { version: '1.10.0' }), available('recent', { version: '1.8.0' })],
      ...[available('new'), available('late', { refusal: { code: 'application', version: '2.0.0' } }), available('broken'), available('double')],
    );
    const offers = ['same', 'old', 'recent', 'new', 'late', 'broken', 'double'].map(id => theirs(id)!.querySelector('[data-action="install"]')?.firstChild?.textContent?.trim());
    expect(offers).toEqual([undefined, texts.update, undefined, texts.install, undefined, texts.installAgain, undefined]);
    expect(theirs('new')!.textContent).toContain('version 1.0.0, 12\u00a0ko');
    expect(theirs('late')!.textContent).toContain('Il demande la version 2.0.0 de Scribouille');
    expect(theirs('same')!.textContent).toContain(texts.upToDate);
    expect(mine('new')).toBeNull();
  });

  it('installs a plugin of the catalogue', async () => {
    const { backend, open, click, news } = await mount();
    await open(available('columns', { needs: ['git'] }));
    await click('[data-action="install"]');
    expect((await backend.plugins.list()).map(({ id }) => id)).toEqual(['columns']);
    expect(news()).toEqual([texts.wasInstalled('Le plugin columns', '1.0.0')]);
  });

  it.each<[string, PluginNeed[], PluginNeed[], string?]>([
    ['the same', ['llm'], ['llm']],
    ['less', ['llm', 'git'], ['git']],
    ['more', ['llm'], ['llm', 'git'], 'elle peut aussi synchroniser le projet avec GitHub.'],
  ])('asks before an update only when it needs more: %s', async (_name, before, after, asked) => {
    const { backend, open, click, find } = await mount(backend => installed(backend, available('columns', { needs: before })));
    await open(available('columns', { version: '1.1.0', needs: after }));
    await click('[data-action="install"]');
    if (asked) {
      expect(find('dialog')!.textContent).toContain(asked);
      expect((await backend.plugins.list())[0].version).toBe('1.0.0');
      await click('[data-answer="confirm"]');
    } else expect(find('dialog')).toBeNull();
    expect((await backend.plugins.list())[0].version).toBe('1.1.0');
  });

  it.each<[string, CommandError, string]>([
    ['a reason', { code: 'pluginRefused', reason: { code: 'signature' } }, errorText({ code: 'pluginRefused', reason: { code: 'signature' } })],
    ['a review that works', { code: 'llmBusy' }, texts.llmBusy],
  ])('says why nothing changed, beside the plugin: %s', async (_name, error, text) => {
    const { backend, open, click, theirs, busy } = await mount();
    await open(available('columns'));
    backend.plugins.install = () => Promise.reject(error);
    await click('[data-action="install"]');
    expect(theirs('columns')!.querySelector('[role="alert"]')!.textContent).toBe(`${text} ${texts.notChanged}`);
    expect(busy.mock.calls).toEqual([[true], [false]]);
    expect(theirs('columns')!.querySelector('[data-action="install"]')!.getAttribute('aria-disabled')).toBeNull();
  });

  it('changes nothing when a text cannot be saved', async () => {
    const { backend, change, click, mine } = await mount(backend => installed(backend, available('columns')));
    change.mockResolvedValue(false);
    await click('[role="switch"]');
    expect((await backend.plugins.list())[0].state.kind).toBe('ready');
    expect(mine('columns')!.textContent).toContain(texts.unsaved);
  });

  it('says that the catalogue cannot be read, and keeps the one it had', async () => {
    const { backend, open, find, theirs } = await mount();
    await open(available('columns'));
    backend.controls.failNext({ code: 'gitOffline' });
    await open();
    expect(find('[data-failure="catalogue"]')!.textContent).toBe(`${texts.unopened} ${errorText({ code: 'gitOffline' })}`);
    expect(theirs('columns')).not.toBeNull();
  });

  it('says once what the last page did', async () => {
    keepNews('Fait.');
    const { find, settle } = await mount();
    expect(find('.sc-settings-plugins__news')!.textContent).toBe('');
    await vi.waitFor(async () => {
      await settle();
      expect(find('.sc-settings-plugins__news')!.textContent).toBe('Fait.');
    });
    expect(storage.size).toBe(0);
  });
});
