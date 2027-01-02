// A plugin that is ready: started when it is first used, and stopped. What it does wrong stays its own.
import type { Backend } from '../backend/backend';
import { errorText } from '../backend/errors';
import type { PluginManifest, Project } from '../backend/generated';
import { fr as texts } from '../i18n/fr';
import { nameOf, shortNameOf } from '../names';
import type { ErrorDetail } from '../zones';
import type { Activate, EditorPanel, Mounted, Panel, PluginApi, Question, Section, Stop, View, WelcomeAction } from './api';
import { mountDocument } from './page';
import { pointKey } from './shortcuts';
import { declareTextType, type TextTypeDefinition } from './text-types';

/** What each point of extension holds, by the name it has in the manifest. */
export interface Registrations {
  textTypes: TextTypeDefinition;
  views: View;
  panels: Panel;
  bar: Mounted;
  settings: Section;
  welcome: WelcomeAction;
  shortcuts: () => void;
  editorPanels: EditorPanel;
}

export type PointKind = keyof Registrations;

/** What fills a place of the window, once it is filled. Nothing here throws: the plugin tells what it does wrong. */
export interface Filled {
  /** Takes the keyboard, if it knows how to. False: it failed, and the user knows it. */
  focus(): Promise<boolean>;
  /** False: something could not be saved, and the user knows it. */
  save(): Promise<boolean>;
  /** False: as for `focus`. */
  toggle(): Promise<boolean>;
  empty(): void;
}

interface Fillable<Given> extends Partial<Pick<View, 'focus' | 'save'>>, Partial<Pick<EditorPanel, 'toggle'>> {
  mount(element: HTMLElement, given: Given): void | Stop;
}

/** How long a plugin has to start, or to save. It then has failed: neither a document nor the user waits for it any more. */
const defaultPatience = 10_000;

const within = async <T>(patience: number, what: string, work: Promise<T>) => {
  let timer!: ReturnType<typeof setTimeout>;
  const end = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`${what} did not end in ${patience / 1000} s`)), patience)));
  return Promise.race([work, end]).finally(() => clearTimeout(timer));
};

/** What the window does for its plugins. */
export interface Surroundings {
  readonly backend: Pick<Backend, 'llm' | 'git'>;
  readonly project: Project | null;
  onProject(listener: (project: Project | null) => void): Stop;
  readonly documents: Omit<PluginApi['documents'], 'mount'>;
  readonly entries: Omit<PluginApi['entries'], 'nameOf'>;
  confirm(question: Question): Promise<boolean>;
  announce(text: string): void;
  /** Gives what takes the message back. */
  report(detail: ErrorDetail): Stop;
  /** `tab`: the key of a section. */
  openSettings(tab: string): void;
  importModule(address: string): Promise<{ activate?: Activate }>;
  /** Adds a stylesheet, once it is loaded. */
  addStyle(address: string): Promise<Stop>;
  /** In milliseconds. By default, 10 s. */
  readonly patience?: number;
}

const idOf = (point: { id: string } | { name: string }) => ('id' in point ? point.id : point.name);

export class RunningPlugin {
  private starting?: Promise<void>;
  private stopping: Promise<void> = Promise.resolve();
  private readonly registered = new Map<string, unknown>();
  /** What stops it, in the order of what it did. */
  private readonly undo: Stop[] = [];
  /** Why it could not start. */
  private failure?: { reason: unknown };
  /** What the user knows already. */
  private readonly told = new Set<unknown>();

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

  /** The same, for what the user asks for now: a failure that was told at another time is told again, or nothing would seem to happen. */
  async use<Kind extends PointKind>(kind: Kind, id: string): Promise<Registrations[Kind]> {
    if (this.failure) {
      this.failed(this.failure.reason);
      throw this.failure.reason;
    }
    return this.registration(kind, id);
  }

  /** Fills an element with what the plugin registered. `given`: what this place gives to it. Throws when it fails, which the user is told. */
  fill<Given>(registration: Fillable<Given>, element: HTMLElement, given?: Given): Filled {
    let empty: void | Stop;
    try {
      empty = registration.mount(element, given as Given);
    } catch (reason) {
      element.replaceChildren();
      this.failed(reason);
      throw reason;
    }
    return {
      focus: () => this.follow(() => registration.focus?.(), registration),
      save: async () => {
        try {
          return (await within(this.patience, 'save', Promise.resolve(registration.save?.()))) !== false;
        } catch (reason) {
          // The documents are saved by the application: the user is not kept in a view that does not work.
          this.failed(reason, registration);
          return true;
        }
      },
      toggle: () => this.follow(() => within(this.patience, 'toggle', Promise.resolve(registration.toggle?.()))),
      empty: () => this.isolate(() => empty?.()),
    };
  }

  /** Runs one of its shortcuts. */
  async press(id: string) {
    const run = await this.use('shortcuts', id).catch(() => undefined);
    if (run) await this.follow(run);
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

  private get patience() {
    return this.around.patience ?? defaultPatience;
  }

  private async activate() {
    const life = { isOver: false };
    this.undo.push(() => (life.isOver = true));
    try {
      await within(this.patience, 'activate', this.run(life));
      this.failure = undefined;
    } catch (reason) {
      this.undoAll();
      this.failure = { reason };
      this.failed(reason);
      throw reason;
    }
  }

  /** What comes after the end of its life is undone at once. */
  private async run(life: { isOver: boolean }) {
    const { id, version, main, styles } = this.manifest;
    const folder = `/plugins/${id}/${version}`;
    const keep = (undo: Stop) => (life.isOver ? this.isolate(undo) : void this.undo.push(undo));
    for (const style of styles) keep(await this.around.addStyle(`${folder}/${style}`));
    const { activate } = await this.around.importModule(`${folder}/${main}`);
    if (typeof activate !== 'function') throw new Error(`${main} does not export activate`);
    if (life.isOver) return;
    const stop = await activate(this.createApi(life));
    if (stop) keep(stop);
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

  /** The same, for what may end later: its type says `void`, which an `async` function fits. False when it failed. */
  async follow(action: () => unknown, once?: unknown) {
    try {
      await action();
      return true;
    } catch (reason) {
      this.failed(reason, once);
      return false;
    }
  }

  /** `once`: what does it. Its next errors are not told. */
  private failed(reason: unknown, once?: unknown) {
    if (this.told.has(once)) return;
    if (once) this.told.add(once);
    this.around.report({ reason, context: texts.pluginFailed(this.manifest.name) });
  }

  private createApi(life: { isOver: boolean }): PluginApi {
    const { manifest, around, registered, undo } = this;
    const register = <Kind extends PointKind>(kind: Kind, id: string, registration: Registrations[Kind]) => {
      if (life.isOver) throw new Error(`${manifest.id} is stopped`);
      if (!manifest[kind].some(point => idOf(point) === id)) throw new Error(`${id} is not in ${kind} of the manifest`);
      if (registered.has(`${kind} ${id}`)) throw new Error(`${id} of ${kind} is registered twice`);
      registered.set(`${kind} ${id}`, registration);
    };
    /** The end of the plugin stops it too. */
    const until = (stop: Stop) => {
      undo.push(stop);
      return stop;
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
      registerWelcome: (id, action) => register('welcome', id, action),
      registerShortcut: (id, run) => register('shortcuts', id, run),
      registerEditorPanel: (id, panel) => register('editorPanels', id, panel),
      get project() {
        return around.project;
      },
      onProject: listener => until(around.onProject(project => this.isolate(() => listener(project)))),
      documents: {
        use: path => around.documents.use(path),
        get front() {
          return around.documents.front;
        },
        show: path => around.documents.show(path),
        mount: mountDocument,
        saveAll: () => around.documents.saveAll(),
      },
      entries: {
        nameOf: path => shortNameOf(nameOf(path)),
        tree: () => around.entries.tree(),
        create: (path, text) => around.entries.create(path, text),
        onChange: listener => until(around.entries.onChange(() => this.isolate(listener))),
      },
      native: { ...(manifest.needs.includes('llm') && { llm }), ...(manifest.needs.includes('git') && { git }) },
      storage: {
        get: name => JSON.parse(localStorage.getItem(key(name)) ?? 'null'),
        set: (name, value) => (value === undefined ? localStorage.removeItem(key(name)) : localStorage.setItem(key(name), JSON.stringify(value))),
      },
      confirm: question => around.confirm(question),
      announce: text => around.announce(text),
      report: (reason, context = texts.pluginFailed(manifest.name)) => around.report({ reason, context }),
      errorText,
      openSettings: id => around.openSettings(pointKey(manifest.id, id)),
    };
  }
}
