// The plugins of the window: which ones are ready, and what they are given. See docs/plugins.md.
import type { Backend } from '../backend/backend';
import type { Plugin, PluginManifest, Project } from '../backend/generated';
import { isMac, isPressed } from '../components/keys';
import { setPluginTypes } from '../document-types';
import { RunningPlugin, type Surroundings } from './plugin';
import { findShortcuts, pointKey, type PluginShortcut } from './shortcuts';
import { declareTextType } from './text-types';

/** How the files of the plugins are loaded. A test gives its own. */
export type PluginLoader = Pick<Surroundings, 'importModule' | 'addStyle' | 'patience'>;

type PointsOfWindow = 'views' | 'panels' | 'bar' | 'settings' | 'editorPanels';

/** A point of a plugin that has a place in the window. */
export type Point<Kind extends PointsOfWindow = PointsOfWindow> = PluginManifest[Kind][number] & {
  /** One for the whole window, that can be in the id of an element: an id of a plugin never has two hyphens together. */
  readonly key: string;
  readonly kind: Kind;
  readonly plugin: RunningPlugin;
};

export const pageLoader: PluginLoader = {
  importModule: address => import(/* @vite-ignore */ address),
  addStyle: address =>
    new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = address;
      link.onload = () => resolve(() => link.remove());
      link.onerror = () => {
        link.remove();
        reject(new Error(`${address} cannot be loaded`));
      };
      document.head.append(link);
    }),
};

export type HostOptions = Pick<Surroundings, 'confirm' | 'announce' | 'report' | 'openSettings'> & { backend: Pick<Backend, 'llm' | 'git'> } & Partial<PluginLoader>;

export class PluginHost {
  /** All that are installed, those that are off or refused included. */
  installed: Plugin[] = [];
  /** Those that are refused included. */
  shortcuts: PluginShortcut[] = [];
  private readonly plugins = new Map<string, RunningPlugin>();
  private readonly listeners = new Set<(project: Project | null) => void>();
  private openProject: Project | null = null;

  constructor(private readonly options: HostOptions) {}

  /** Declares what the plugins add. None of them runs yet. `asleep`: none will, and their documents are plain texts. */
  async load(installed: Plugin[], { asleep = false } = {}) {
    this.installed = installed;
    setPluginTypes(installed);
    const ready = installed.flatMap(({ state }) => (state.kind === 'ready' ? [state.manifest] : []));
    if (asleep) {
      const names = ready.flatMap(({ textTypes }) => textTypes.map(({ name }) => name));
      await Promise.all(names.map(name => declareTextType(name, () => Promise.reject(new Error('The plugins are asleep')))));
      return;
    }
    const { listeners } = this;
    const project = () => this.openProject;
    const around: Surroundings = {
      ...pageLoader,
      ...this.options,
      get project() {
        return project();
      },
      onProject: listener => {
        // Each call has its own: the same function can listen twice.
        const heard = (project: Project | null) => listener(project);
        listeners.add(heard);
        return () => void listeners.delete(heard);
      },
    };
    for (const manifest of ready) this.plugins.set(manifest.id, new RunningPlugin(manifest, around));
    this.shortcuts = findShortcuts([...this.plugins.values()]);
    await Promise.all([...this.plugins.values()].map(plugin => plugin.declare()));
  }

  /** A plugin that is ready. */
  get(id: string) {
    return this.plugins.get(id);
  }

  /** What the plugins declare of a kind, in their order. */
  points<Kind extends Point['kind']>(kind: Kind) {
    return [...this.plugins.values()].flatMap(plugin =>
      plugin.manifest[kind].map(declared => ({ ...declared, key: pointKey(plugin.manifest.id, declared.id), kind, plugin }) as unknown as Point<Kind>),
    );
  }

  /** The shortcut of a view or of a panel in the text, if it is not refused. */
  keysOf({ key, kind }: Point<'views' | 'editorPanels'>) {
    return this.shortcuts.find(shortcut => shortcut.key === key && shortcut.goesTo === kind && !shortcut.takenBy)?.keys;
  }

  /** The types of document that they add. */
  get textTypes() {
    return [...this.plugins.values()].flatMap(({ manifest }) => manifest.textTypes);
  }

  /** The shortcut that is pressed, if it is not refused. */
  shortcutOf(event: KeyboardEvent, mac = isMac()) {
    return this.shortcuts.find(({ keys, takenBy }) => !takenBy && isPressed(event, keys, mac));
  }

  /** The project that is open, for every plugin. */
  setProject(project: Project | null) {
    if (project?.id === this.openProject?.id) return;
    this.openProject = project;
    [...this.listeners].forEach(listener => listener(project));
  }
}
