// A plugin that is ready: started when it is first used, and stopped. What it does wrong stays its own.
import type { Backend } from '../backend/backend';
import type { PluginManifest, Project } from '../backend/generated';
import { fr as texts } from '../i18n/fr';
import type { ErrorDetail } from '../zones';
import type { Activate, Focusable, Mounted, PluginApi, Stop, View } from './api';
import { declareTextType, type TextTypeDefinition } from './text-types';

/** What each point of extension holds, by the name it has in the manifest. */
export interface Registrations {
  textTypes: TextTypeDefinition;
  views: View;
  panels: Focusable;
  bar: Mounted;
  settings: Mounted;
  shortcuts: () => void;
  editorPanels: Focusable;
}

export type PointKind = keyof Registrations;

/** What the window does for its plugins. */
export interface Surroundings {
  readonly backend: Pick<Backend, 'llm' | 'git'>;
  readonly project: Project | null;
  onProject(listener: (project: Project | null) => void): Stop;
  announce(text: string): void;
  report(detail: ErrorDetail): void;
  importModule(address: string): Promise<{ activate?: Activate }>;
  /** Adds a stylesheet, once it is loaded. */
  addStyle(address: string): Promise<Stop>;
}

const idOf = (point: { id: string } | { name: string }) => ('id' in point ? point.id : point.name);

export class RunningPlugin {
  private starting?: Promise<void>;
  private stopping: Promise<void> = Promise.resolve();
  private readonly registered = new Map<string, unknown>();
  /** What stops it, in the order of what it did. */
  private readonly undo: Stop[] = [];

  constructor(
    readonly manifest: PluginManifest,
    private readonly around: Surroundings,
  ) {}

  /** Tells the page what it adds, without running it. */
  async declare() {
    await Promise.all(this.manifest.textTypes.map(({ name }) => declareTextType(name, () => this.registration('textTypes', name))));
  }

  /** What the plugin registered for a point of its manifest. It starts if it has not. Rejects when it fails, which the user is told once. */
  async registration<Kind extends PointKind>(kind: Kind, id: string): Promise<Registrations[Kind]> {
    await this.start();
    const registration = this.registered.get(`${kind} ${id}`);
    if (registration) return registration as Registrations[Kind];
    const reason = new Error(`${this.manifest.id} registers nothing for ${id} of ${kind}`);
    this.failed(reason);
    throw reason;
  }

  start() {
    return (this.starting ??= this.stopping.then(() => this.activate()));
  }

  /** Its module and its elements stay in the page, without a use, until the page loads again. */
  stop() {
    if (this.starting) {
      this.stopping = this.starting.catch(() => undefined).then(() => this.end());
      this.starting = undefined;
    }
    return this.stopping;
  }

  private async activate() {
    const { id, version, main, styles } = this.manifest;
    const folder = `/plugins/${id}/${version}`;
    try {
      for (const style of styles) this.undo.push(await this.around.addStyle(`${folder}/${style}`));
      const { activate } = await this.around.importModule(`${folder}/${main}`);
      if (typeof activate !== 'function') throw new Error(`${main} does not export activate`);
      const stop = await activate(this.createApi());
      if (stop) this.undo.push(stop);
    } catch (reason) {
      this.undoAll();
      this.failed(reason);
      throw reason;
    }
  }

  private async end() {
    this.undoAll();
    // The editor keeps a type that it loaded: the next document has to ask for it again.
    await this.declare();
  }

  private undoAll() {
    // What `activate` gave comes first: it still has all that it was given.
    for (const undo of this.undo.splice(0).reverse()) this.isolate(undo);
    this.registered.clear();
  }

  private isolate(action: () => void) {
    try {
      action();
    } catch (reason) {
      this.failed(reason);
    }
  }

  private failed(reason: unknown) {
    this.around.report({ reason, context: texts.pluginFailed(this.manifest.name) });
  }

  private createApi(): PluginApi {
    const { manifest, around, registered, undo } = this;
    let isOver = false;
    undo.push(() => (isOver = true));
    const register = <Kind extends PointKind>(kind: Kind, id: string, registration: Registrations[Kind]) => {
      if (isOver) throw new Error(`${manifest.id} is stopped`);
      if (!manifest[kind].some(point => idOf(point) === id)) throw new Error(`${id} is not in ${kind} of the manifest`);
      if (registered.has(`${kind} ${id}`)) throw new Error(`${id} of ${kind} is registered twice`);
      registered.set(`${kind} ${id}`, registration);
    };
    const key = (name: string) => `sc-plugin:${manifest.id}:${name}`;
    const { llm, git } = around.backend;
    return {
      version: 1,
      registerTextType: (type, options) => register('textTypes', type.name, { type, ...options }),
      registerView: (id, view) => register('views', id, view),
      registerPanel: (id, panel) => register('panels', id, panel),
      registerBar: (id, bar) => register('bar', id, bar),
      registerSettings: (id, section) => register('settings', id, section),
      registerShortcut: (id, run) => register('shortcuts', id, run),
      registerEditorPanel: (id, panel) => register('editorPanels', id, panel),
      get project() {
        return around.project;
      },
      onProject: listener => {
        const stop = around.onProject(project => this.isolate(() => listener(project)));
        undo.push(stop);
        return stop;
      },
      native: { ...(manifest.needs.includes('llm') && { llm }), ...(manifest.needs.includes('git') && { git }) },
      storage: {
        get: name => JSON.parse(localStorage.getItem(key(name)) ?? 'null'),
        set: (name, value) => (value === undefined ? localStorage.removeItem(key(name)) : localStorage.setItem(key(name), JSON.stringify(value))),
      },
      announce: text => around.announce(text),
      report: (reason, context = texts.pluginFailed(manifest.name)) => around.report({ reason, context }),
    };
  }
}
