// The plugins of the window: which ones are ready, and what they are given. See docs/plugins.md.
import type { Backend } from '../backend/backend';
import type { Plugin, Project } from '../backend/generated';
import { setPluginTypes } from '../document-types';
import { RunningPlugin, type Surroundings } from './plugin';

/** The page itself, that a test does not have. */
const page: Pick<Surroundings, 'importModule' | 'addStyle'> = {
  importModule: address => import(address),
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

export type HostOptions = Pick<Surroundings, 'announce' | 'report'> & { backend: Pick<Backend, 'plugins' | 'llm' | 'git'> } & Partial<typeof page>;

export class PluginHost {
  /** All that are installed, those that are off or refused included. */
  installed: Plugin[] = [];
  private readonly plugins = new Map<string, RunningPlugin>();
  private readonly listeners = new Set<(project: Project | null) => void>();
  private openProject: Project | null = null;

  constructor(private readonly options: HostOptions) {}

  /** Reads the plugins and declares what they add. None of them runs yet. */
  async load() {
    this.installed = await this.options.backend.plugins.list();
    setPluginTypes(this.installed);
    const { listeners } = this;
    const project = () => this.openProject;
    const around: Surroundings = {
      ...page,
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
    for (const { id, state } of this.installed) if (state.kind === 'ready') this.plugins.set(id, new RunningPlugin(state.manifest, around));
    await Promise.all([...this.plugins.values()].map(plugin => plugin.declare()));
  }

  /** A plugin that is ready. */
  get(id: string) {
    return this.plugins.get(id);
  }

  /** The project that is open, for every plugin. */
  setProject(project: Project | null) {
    if (project?.id === this.openProject?.id) return;
    this.openProject = project;
    [...this.listeners].forEach(listener => listener(project));
  }
}
