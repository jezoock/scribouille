import { setPluginTypes } from '../../document-types';
import { isNewer } from '../../versions';
import type { Plugins } from '../backend';
import type { AvailablePlugin, Plugin, PluginManifest } from '../generated';
import { fail, type State } from './state';

/** It adds nothing: its files are not there. */
const manifestOf = ({ id, version, name, description, needs }: AvailablePlugin): PluginManifest => ({
  ...{ id, version, name, description, needs, api: 1, app: '0.1.0', main: 'main.js', styles: [], files: {} },
  ...{ textTypes: [], views: [], panels: [], bar: [], settings: [], welcome: [], shortcuts: [], editorPanels: [] },
});

export const simulatePlugins = (state: State): Plugins => {
  /** What the page got of the catalogue. */
  let seen: AvailablePlugin[] = [];

  const find = <T extends { id: string }>(plugins: T[], id: string) => plugins.find(plugin => plugin.id === id) ?? fail({ code: 'invalidArgument', name: 'id' });

  const change = async (act: () => Plugin[]) => {
    await state.start();
    if (state.busy.llm) fail({ code: 'llmBusy' });
    if (state.busy.git) fail({ code: 'gitBusy' });
    state.plugins = act().sort((one, other) => (one.id < other.id ? -1 : 1));
    setPluginTypes(state.plugins);
    return state.plugins;
  };

  const others = (id: string) => state.plugins.filter(plugin => plugin.id !== id);

  return {
    async list() {
      await state.start();
      return state.plugins;
    },
    async catalogue() {
      await state.start();
      return (seen = state.catalogue);
    },
    install: (id, version) =>
      change(() => {
        const asked = find(seen, id);
        const before = state.plugins.find(plugin => plugin.id === id);
        if (asked.version !== version || (before && isNewer(before.version, version))) return fail({ code: 'invalidArgument', name: 'version' });
        if (asked.refusal) return fail({ code: 'pluginRefused', reason: asked.refusal });
        const manifest = manifestOf(asked);
        return [...others(id), { id, version, name: asked.name, state: { kind: before?.state.kind === 'off' ? 'off' : 'ready', manifest } }];
      }),
    switch: (id, on) =>
      change(() => {
        const plugin = find(state.plugins, id);
        if (plugin.state.kind === 'refused') return state.plugins;
        return [...others(id), { ...plugin, state: { kind: on ? 'ready' : 'off', manifest: plugin.state.manifest } }];
      }),
    remove: id =>
      change(() => {
        find(state.plugins, id);
        return others(id);
      }),
  };
};
