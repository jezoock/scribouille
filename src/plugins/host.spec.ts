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
  welcome: [],
  shortcuts: [],
  editorPanels: [],
  files: {},
  ...changes,
});

const ready = (manifest: PluginManifest): Plugin => ({ id: manifest.id, version: manifest.version, name: manifest.name, state: { kind: 'ready', manifest } });

const textType = (name: string) => ({ name, extensions: [name], label: `Type ${name}`, newLabel: `Nouveau ${name}`, icon: 'doc', shortcuts: [] });
const point = (id: string) => ({ id, label: id });

/** A host with these plugins, whose modules are functions of the test. `steps`: what happened, in order. */
const start = async (plugins: Plugin[], modules: Record<string, Activate | undefined>, options: { asleep?: boolean; patience?: number } = {}) => {
  const backend = createSimulation();
  backend.controls.setPlugins(plugins);
  const steps: string[] = [];
  const announce = vi.fn();
  const confirm = vi.fn(async () => true);
  const report = vi.fn();
  const openSettings = vi.fn();
  const documents = { use: vi.fn(), front: undefined, show: vi.fn(), saveAll: vi.fn(async () => true) };
  const entries = { create: vi.fn(async () => {}) };
  const host = new PluginHost({
    backend,
    documents,
    entries,
    confirm,
    announce,
    report,
    openSettings,
    patience: options.patience,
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
  await host.load(plugins, options);
  return { host, backend, steps, documents, entries, confirm, announce, report, openSettings };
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

  it('does not wait for a plugin that never starts, and undoes what it does later', async () => {
    let end!: (stop: () => void) => void;
    let late!: PluginApi;
    const declared = { styles: ['a.css'], settings: [point('main')] };
    const { host, steps, report } = await start(
      [ready(manifest('slow', declared))],
      {
        slow: api => {
          late = api;
          return new Promise(resolve => (end = resolve));
        },
      },
      { patience: 50 },
    );
    await expect(host.get('slow')!.registration('settings', 'main')).rejects.toThrow('did not end');
    expect(report).toHaveBeenCalledOnce();
    expect(steps.at(-1)).toBe('no style');
    expect(() => late.registerSettings('main', view)).toThrow('stopped');
    end(() => steps.push('stopped'));
    await Promise.resolve();
    await Promise.resolve();
    expect(steps.at(-1)).toBe('stopped');
    // Asked for by the user, it is told again.
    await expect(host.get('slow')!.use('settings', 'main')).rejects.toThrow('did not end');
    expect(report).toHaveBeenCalledTimes(2);
  });

  it('fills a place, and tells once each thing that the plugin does wrong there', async () => {
    const { host, report } = await start([ready(manifest('columns'))], {});
    const plugin = host.get('columns')!;
    // The simulated DOM has no `replaceChildren`.
    const element = { replaceChildren: () => {} } as unknown as HTMLElement;
    const boom = () => {
      throw new Error('boom');
    };
    const mount = () => () => {};
    expect(await plugin.fill({ mount }, element).save()).toBe(true);
    expect(await plugin.fill({ mount, save: async () => false }, element).save()).toBe(false);
    expect(report).not.toHaveBeenCalled();
    // What does not work keeps nobody.
    const filled = plugin.fill({ mount, save: async () => boom(), focus: boom }, element);
    expect(await filled.save()).toBe(true);
    filled.focus();
    await filled.save();
    expect(report).toHaveBeenCalledOnce();
    expect(() => plugin.fill({ mount: boom }, element)).toThrow('boom');
    expect(report).toHaveBeenCalledTimes(2);
  });

  it('refuses the shortcuts that something has already, however they are written', async () => {
    const view = (id: string, shortcut: string | null) => ({ id, label: `Vue ${id}`, icon: 'list', shortcut });
    const keys = (...keys: string[]) => keys.map((keys, index) => ({ id: `s${index}`, label: `Geste ${index}`, keys }));
    const { host } = await start(
      [
        ready(manifest('one', { views: [view('a', 'Mod-Shift-l'), view('b', null)], shortcuts: keys('Shift-Mod-M', 'Mod-c', 'Mod-Alt-1') })),
        ready(manifest('two', { shortcuts: keys('Mod-Shift-L') })),
      ],
      {},
    );
    const { shortcuts } = texts.settings;
    expect(host.shortcuts.map(({ key, takenBy }) => [key, takenBy])).toEqual([
      ['one--a', undefined],
      ['one--s0', shortcuts.window.rightPanel],
      ['one--s1', shortcuts.plugins.others.copy],
      ['one--s2', shortcuts.document['heading-1']],
      ['two--s0', 'Vue a'],
    ]);
  });

  it('runs nothing when it is asleep', async () => {
    const { host, steps, report } = await start([ready(manifest('script', { textTypes: [textType('script')], settings: [point('main')] }))], {}, { asleep: true });
    expect([host.installed.length, host.points('settings'), host.get('script')]).toEqual([1, [], undefined]);
    // Its documents are plain texts.
    expect((await loadRewrite('script'))('script', 'as it is')).toBe('as it is');
    expect(steps).toEqual([]);
    expect(report).not.toHaveBeenCalled();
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
    const { host, backend, announce, confirm, report, openSettings } = await start([ready(manifest('review', { needs: ['llm'] })), ready(manifest('columns'))], {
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

    const question = { title: 'Vider\u00a0?', action: 'Vider' };
    expect(await columns.confirm(question)).toBe(true);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(question);
    columns.announce('Deux colonnes');
    expect(announce).toHaveBeenCalledExactlyOnceWith('Deux colonnes');
    columns.report('disk', 'Non enregistré.');
    expect(report).toHaveBeenLastCalledWith({ reason: 'disk', context: 'Non enregistré.' });
    expect(columns.errorText({ code: 'gitBusy' })).toBe(texts.errors.gitBusy({ code: 'gitBusy' }));
    columns.openSettings('main');
    expect(openSettings).toHaveBeenCalledExactlyOnceWith('columns--main');
  });

  it('gives the tree of the project with the names, the tags and the plugins that are missing', async () => {
    let api!: PluginApi;
    const { host, backend } = await start([ready(manifest('columns'))], { columns: given => void (api = given) });
    await host.get('columns')!.start();
    await expect(api.entries.tree()).rejects.toMatchObject({ details: { code: 'projectNotOpen' } });
    const projectFile = { version: 1, tags: { t: { name: 'Fini', color: 'green' } }, entries: { 'B.md': { rank: 'b', tags: ['t'] }, 'A': { rank: 'c' } } };
    backend.controls.chooseFolder('Roman', {
      'A.md': '',
      'A.txt': '',
      'A/Un.md': '',
      'B.md': '',
      'Film.fountain': '',
      'Carte.png': '',
      '.scribouille/project.json': JSON.stringify(projectFile),
    });
    host.setProject(await backend.projects.open());
    const tree = await api.entries.tree();
    const tags = [{ id: 't', name: 'Fini', color: 'green' }];
    expect(tree).toEqual([
      { kind: 'file', path: 'B.md', name: 'B', type: 'markdown', tags, children: [] },
      { kind: 'file', path: 'A.md', name: 'A.md', type: 'markdown', tags: [], children: [{ kind: 'file', path: 'A/Un.md', name: 'Un', type: 'markdown', tags: [], children: [] }] },
      { kind: 'file', path: 'A.txt', name: 'A.txt', type: 'plain', tags: [], children: [] },
      { kind: 'file', path: 'Carte.png', name: 'Carte.png', type: null, tags: [], children: [] },
      { kind: 'file', path: 'Film.fountain', name: 'Film', type: null, missingPlugin: 'Scénario', tags: [], children: [] },
    ]);
    // As the tree, it goes on without the tags.
    backend.controls.writeFile('.scribouille/project.json', '{');
    expect((await api.entries.tree()).flatMap(({ tags }) => tags)).toEqual([]);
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
