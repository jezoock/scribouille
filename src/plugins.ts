// TRIAL (T26), not for a release: starts the plugins that Rust serves under `/plugins/`. See docs/plugins.md.
import type { TextType } from 'k-meleon';
import type { Backend } from './backend/backend';
import type { EntryPath, ProjectId } from './backend/generated';

interface Manifest {
  id: string;
  version: string;
  main: string;
  styles?: string[];
  textTypes?: { name: string; extensions: string[] }[];
  views?: { id: string; name: string }[];
}

interface View {
  mount(element: HTMLElement): void | (() => void);
}

/** What `activate` gets. */
export interface PluginApi {
  readonly version: 1;
  registerTextType(type: TextType): void;
  registerView(id: string, view: View): void;
  readonly documents: Pick<Backend['documents'], never> & {
    tree(): ReturnType<Backend['documents']['tree']>;
    read(path: EntryPath): ReturnType<Backend['documents']['read']>;
    write(path: EntryPath, text: string, base: string): ReturnType<Backend['documents']['write']>;
  };
  open(path: EntryPath): void;
}

/** What the window does for the plugins. */
export interface PluginHost {
  backend: Backend;
  project(): ProjectId;
  open(path: EntryPath): void;
}

interface Registry {
  has(name: string): boolean;
  load(name: string): Promise<TextType>;
  register(name: string, loader: () => Promise<unknown>): void;
}

/** The text types of the page, for every copy of k-meleon. */
export const textTypes = () => (globalThis as unknown as Record<symbol, Registry | undefined>)[Symbol.for('k-meleon.text-type-registry.v1')];

export class Plugin {
  private starting?: Promise<void>;
  private stopIt?: () => void;
  private readonly types = new Map<string, TextType>();
  private readonly views = new Map<string, View>();
  private links: HTMLLinkElement[] = [];

  constructor(
    readonly manifest: Manifest,
    private readonly host: PluginHost,
  ) {
    // Only the manifest is read at the start: the code runs when a document of this type is opened.
    for (const { name } of manifest.textTypes ?? []) {
      textTypes()!.register(name, async () => {
        await this.start();
        return this.types.get(name);
      });
    }
  }

  start() {
    return (this.starting ??= this.activate());
  }

  private async activate() {
    const { id, version, main, styles = [] } = this.manifest;
    const folder = `/plugins/${id}/${version}`;
    this.links = styles.map(style => Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `${folder}/${style}` }));
    document.head.append(...this.links);
    const { activate } = (await import(`${folder}/${main}`)) as { activate: (api: PluginApi) => void | (() => void) };
    const { backend, project, open } = this.host;
    this.stopIt =
      activate({
        version: 1,
        registerTextType: type => void this.types.set(type.name, type),
        registerView: (view, definition) => void this.views.set(view, definition),
        documents: {
          tree: () => backend.documents.tree(project()),
          read: path => backend.documents.read(project(), path),
          write: (path, text, base) => backend.documents.write(project(), path, text, base),
        },
        open,
      }) ?? undefined;
  }

  async mount(view: string, element: HTMLElement) {
    await this.start();
    return this.views.get(view)!.mount(element) ?? (() => {});
  }

  /** Its module and its elements stay in the page, without a use, until the page loads again. */
  stop() {
    this.stopIt?.();
    this.links.forEach(link => link.remove());
    this.types.clear();
    this.views.clear();
    this.starting = undefined;
  }
}

export const readPlugins = async (host: PluginHost) => {
  if (!(globalThis as { isTauri?: boolean }).isTauri) return [];
  const manifests = (await (await fetch('/plugins/index.json')).json()) as Manifest[];
  return manifests.map(manifest => new Plugin(manifest, host));
};
