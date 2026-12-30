import type { TextType } from 'k-meleon';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Plugin, PluginManifest } from '../backend/generated';
import { createSimulation } from '../backend/simulation/simulation';
import { kindOf, typeOfExtension } from '../document-types';
import { fr as texts } from '../i18n/fr';
import { loadRewrite } from '../components/sc-editor/protection';
import { firstRealChange } from '../components/sc-editor/rewriting';
import type { Activate, PluginApi } from './api';
import { PluginHost } from './host';

const manifest = (id: string, changes: Partial<PluginManifest> = {}): PluginManifest => ({
  id,
  version: '1.0.0',
  api: 1,
  app: '0.2.0',
  name: id.toUpperCase(),
  description: 'Un essai',
  main: 'main.js',
  styles: [],
  needs: [],
  textTypes: [],
  views: [],
  panels: [],
  bar: [],
  settings: [],
  shortcuts: [],
  editorPanels: [],
  files: {},
  ...changes,
});

const ready = (manifest: PluginManifest): Plugin => ({ id: manifest.id, version: manifest.version, name: manifest.name, state: { kind: 'ready', manifest } });

const textType = (name: string) => ({ name, extensions: [name], label: `Type ${name}`, newLabel: `Nouveau ${name}`, icon: 'doc' });
const point = (id: string) => ({ id, label: id });

/** A host with these plugins, whose modules are functions of the test. `steps`: what happened, in order. */
const start = async (plugins: Plugin[], modules: Record<string, Activate | undefined>) => {
  const backend = createSimulation();
  backend.controls.setPlugins(plugins);
  const steps: string[] = [];
  const announce = vi.fn();
  const confirm = vi.fn(async () => true);
  const report = vi.fn();
  const host = new PluginHost({
    backend,
    confirm,
    announce,
    report,
    importModule: async address => {
      steps.push(`import ${address}`);
      return { activate: modules[address.split('/')[2]] };
    },
    addStyle: async address => {
      if (address.includes('missing')) throw new Error('missing');
      steps.push(`style ${address}`);
      return () => steps.push('no style');
    },
  });
  await host.load(plugins);
  return { host, backend, steps, confirm, announce, report };
};

const view = { mount: () => {} };

beforeEach(() => localStorage.clear());

afterEach(() => void createSimulation());

describe('the host of the plugins', () => {
  it('declares what a plugin adds without running it, and runs it once at the first use', async () => {
    const columns = manifest('columns', { styles: ['a.css', 'b.css'], views: [{ id: 'columns', label: 'Colonnes', icon: 'list', shortcut: null }] });
    const activate = vi.fn((api: PluginApi) => api.registerView('columns', view));
    const { host, steps } = await start([ready(columns)], { columns: activate });
    expect(steps).toEqual([]);

    const plugin = host.get('columns')!;
    const views = await Promise.all([plugin.registration('views', 'columns'), plugin.registration('views', 'columns')]);
    expect(views).toEqual([view, view]);
    expect(activate).toHaveBeenCalledOnce();
    expect(steps).toEqual(['style /plugins/columns/1.0.0/a.css', 'style /plugins/columns/1.0.0/b.css', 'import /plugins/columns/1.0.0/main.js']);
  });

  it('starts neither what is off nor what is refused', async () => {
    const off = manifest('off', { textTypes: [textType('sleeping')] });
    const { host } = await start(
      [
        { ...ready(off), state: { kind: 'off', manifest: off } },
        { id: 'forged', version: '1.0.0', name: null, state: { kind: 'refused', reason: { code: 'signature' } } },
      ],
      {},
    );
    expect(host.installed.map(({ id }) => id)).toEqual(['off', 'forged']);
    expect([host.get('off'), host.get('forged')]).toEqual([undefined, undefined]);
    expect(typeOfExtension('sleeping')).toBeNull();
  });

  it('refuses what the manifest does not declare, and what is registered twice', async () => {
    const declared = { views: [{ id: 'one', label: 'Un', icon: 'list', shortcut: null }], shortcuts: [{ id: 'go', label: 'Aller', keys: 'Mod-Alt-g' }] };
    const attempts: Record<string, (api: PluginApi) => void> = {
      other: api => api.registerView('two', view),
      kind: api => api.registerPanel('one', view),
      twice: api => [1, 2].forEach(() => api.registerView('one', view)),
      type: api => api.registerTextType({ name: 'one' } as TextType),
    };
    const { host, report } = await start(
      Object.keys(attempts).map(id => ready(manifest(id, declared))),
      attempts,
    );
    for (const id of Object.keys(attempts)) {
      await expect(host.get(id)!.start(), id).rejects.toThrow(/manifest|twice/);
      expect(report).toHaveBeenLastCalledWith({ reason: expect.any(Error), context: texts.pluginFailed(id.toUpperCase()) });
    }
  });

  it('keeps an error of a plugin away from the others, and tells it once', async () => {
    const declared = { settings: [point('main')] };
    const register = (api: PluginApi) => api.registerSettings('main', view);
    const { host, report } = await start(
      ['empty', 'silent', 'throwing', 'unstyled', 'working'].map(id => ready(manifest(id, { ...declared, styles: id === 'unstyled' ? ['missing.css'] : [] }))),
      {
        silent: () => {},
        throwing: async api => {
          register(api);
          throw new Error('boom');
        },
        unstyled: register,
        working: register,
      },
    );
    for (const id of ['empty', 'silent', 'throwing', 'unstyled']) {
      report.mockClear();
      await expect(host.get(id)!.registration('settings', 'main'), id).rejects.toThrow();
      expect(report, id).toHaveBeenCalledOnce();
    }
    await expect(host.get('throwing')!.registration('settings', 'main')).rejects.toThrow('boom');
    expect(await host.get('working')!.registration('settings', 'main')).toBe(view);
  });

  it('undoes what a plugin did in the opposite order, then can start it again', async () => {
    const heard: unknown[] = [];
    const { host, steps, report } = await start([ready(manifest('columns', { styles: ['a.css'], settings: [point('main')] }))], {
      columns: api => {
        api.registerSettings('main', view);
        api.onProject(project => heard.push(project?.name));
        return () => {
          // It still has what it was given.
          steps.push(`stop in ${api.project?.name}`);
          throw new Error('boom');
        };
      },
    });
    const project = { id: 'p1', name: 'Roman', location: '' };
    const plugin = host.get('columns')!;
    host.setProject(project);
    await plugin.start();
    steps.length = 0;
    await plugin.stop();
    expect(steps).toEqual(['stop in Roman', 'no style']);
    expect(report).toHaveBeenCalledOnce();
    host.setProject(null);
    expect(heard).toEqual([]);

    // Asked again at once, it starts after the end of the last time.
    await plugin.start();
    const stopping = plugin.stop();
    steps.length = 0;
    await Promise.all([stopping, plugin.registration('settings', 'main')]);
    expect(steps).toEqual(['stop in undefined', 'no style', 'style /plugins/columns/1.0.0/a.css', 'import /plugins/columns/1.0.0/main.js']);
  });

  it('gives the project, the native code it asked for, and a storage of its own', async () => {
    const apis: Record<string, PluginApi> = {};
    const keep =
      (id: string): Activate =>
      api =>
        void (apis[id] = api);
    const { host, backend, announce, report } = await start([ready(manifest('review', { needs: ['llm'] })), ready(manifest('columns'))], {
      review: keep('review'),
      columns: keep('columns'),
    });
    await Promise.all(['review', 'columns'].map(id => host.get(id)!.start()));
    const { review, columns } = apis;
    expect(review.native).toEqual({ llm: backend.llm });
    expect(columns.native).toEqual({});

    const heard = vi.fn();
    const stop = review.onProject(heard);
    columns.onProject(() => {
      throw new Error('boom');
    });
    const project = { id: 'p1', name: 'Roman', location: '' };
    expect(review.project).toBeNull();
    host.setProject(project);
    expect(review.project).toBe(project);
    expect(heard).toHaveBeenCalledExactlyOnceWith(project);
    expect(report).toHaveBeenCalledExactlyOnceWith({ reason: expect.any(Error), context: texts.pluginFailed('COLUMNS') });
    stop();
    host.setProject(null);
    expect(heard).toHaveBeenCalledOnce();

    review.storage.set('width', { left: 200 });
    expect(review.storage.get('width')).toEqual({ left: 200 });
    expect(columns.storage.get('width')).toBeNull();
    review.storage.set('width', undefined);
    expect(review.storage.get('width')).toBeNull();

    columns.announce('Deux colonnes');
    expect(announce).toHaveBeenCalledExactlyOnceWith('Deux colonnes');
    columns.report('disk', 'Non enregistré.');
    expect(report).toHaveBeenLastCalledWith({ reason: 'disk', context: 'Non enregistré.' });
  });

  describe('with a text type', () => {
    const type = (name: string): TextType => ({
      name,
      label: name,
      schema: { blocks: { line: { content: 'inline*' } }, defaultBlock: 'line' } as unknown as TextType['schema'],
      codec: { parse: () => ({}) as never, serialize: () => 'WRITTEN' },
    });

    it('adds its extensions and its words, and loads it for the first document', async () => {
      const { steps } = await start([ready(manifest('script', { textTypes: [textType('script')] }))], {
        script: api => api.registerTextType(type('script'), { lines: source => [{ text: source.toLowerCase(), number: 1 }] }),
      });
      expect(typeOfExtension('SCRIPT')).toBe('script');
      expect(kindOf('script').label).toBe('Type script');
      // Not loaded: nothing says what the editor would write.
      const rewrite = await loadRewrite('markdown');
      expect(rewrite('script', 'written')).toBe('');
      expect(steps).toEqual([]);

      await loadRewrite('script');
      expect(steps).toEqual(['import /plugins/script/1.0.0/main.js']);
      expect(firstRealChange('script', 'written', 'WRITTEN')).toBeUndefined();
      expect(firstRealChange('script', 'other', 'WRITTEN')).toBe(1);
    });

    it('takes its document for a plain text when it fails', async () => {
      const { report } = await start([ready(manifest('broken', { textTypes: [textType('broken')] }))], {});
      const rewrite = await loadRewrite('broken');
      await loadRewrite('broken');
      expect(rewrite('broken', 'as it is')).toBe('as it is');
      expect(report).toHaveBeenCalledOnce();
    });
  });
});
