// A plugin of the tests with a panel at the right, « Notes »: the window has no right side without one.
import type { PluginManifest } from '../../src/backend/generated';
import { createSimulation } from '../../src/backend/simulation/simulation';
import type { PluginApi } from '../../src/plugins/api';
import type { PluginLoader } from '../../src/plugins/host';

const manifest: PluginManifest = {
  ...{ id: 'notes', version: '1.0.0', api: 1, app: '0.1.0', name: 'Notes', description: '', main: 'main.js', files: {}, styles: [], needs: [] },
  panels: [{ id: 'list', label: 'Notes', icon: 'list', side: 'right', under: false, shortcuts: [] }],
  ...{ textTypes: [], views: [], bar: [], settings: [], welcome: [], shortcuts: [], editorPanels: [] },
};

/** The simulation, with this plugin installed. */
export const withRightSide = () => {
  const backend = createSimulation();
  backend.controls.setPlugins([{ id: manifest.id, version: manifest.version, name: manifest.name, state: { kind: 'ready', manifest } }]);
  return backend;
};

/** For the property `pluginLoader` of `sc-app`. `given`: gets what the plugin is given, once its panel is shown. */
export const rightSideLoader = (given?: (api: PluginApi) => void): Partial<PluginLoader> => ({
  importModule: async () => ({
    activate: api => {
      given?.(api);
      api.registerPanel('list', {
        mount: element => {
          const note = Object.assign(document.createElement('p'), { id: 'test-note', textContent: 'Une note' });
          element.append(note);
          return () => note.remove();
        },
      });
    },
  }),
});
