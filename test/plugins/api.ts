// What a plugin gets, in a unit test of its elements: the `api` of the real host, over a simulation.
import { vi } from 'vitest';
import type { PluginManifest, Project } from '../../src/backend/generated';
import type { Simulation } from '../../src/backend/simulation/simulation';
import { DocumentStore } from '../../src/documents/document-store';
import type { PluginApi } from '../../src/plugins/api';
import { PluginHost } from '../../src/plugins/host';

/** `save`: what the window answers when it is asked to save everything. */
export const pluginApi = async (backend: Simulation, needs: PluginManifest['needs'], project?: Project, save: () => Promise<boolean> = async () => true) => {
  const manifest: PluginManifest = {
    ...{ id: 'tested', version: '1.0.0', api: 1, app: '0.1.0', name: 'Essai', description: '', main: 'main.js', files: {}, styles: [], needs },
    ...{ textTypes: [], views: [], panels: [], bar: [], settings: [], welcome: [], shortcuts: [{ id: 'start', label: 'Essai', keys: 'Mod-Shift-y' }], editorPanels: [] },
  };
  const store = project && new DocumentStore(backend, project.id);
  const announced: string[] = [];
  const saveAll = vi.fn(save);
  let api!: PluginApi;
  const host = new PluginHost({
    backend,
    documents: { use: path => store!.use(path), front: undefined, show: () => {}, saveAll },
    entries: {
      create: async (path, text) => {
        await backend.documents.create(project!.id, path, text);
        host.entriesChanged();
      },
    },
    confirm: async () => true,
    announce: text => announced.push(text),
    report: () => () => {},
    openSettings: () => {},
    importModule: async () => ({
      activate: given => {
        api = given;
        given.registerShortcut('start', () => {});
      },
    }),
  });
  await host.load([{ id: manifest.id, version: manifest.version, name: manifest.name, state: { kind: 'ready', manifest } }]);
  if (project) host.setProject(project);
  await host.get(manifest.id)!.use('shortcuts', 'start');
  await backend.projects.onChange(() => host.entriesChanged());
  return { api, announced, saveAll };
};
