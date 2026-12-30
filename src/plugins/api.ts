// The contract of a plugin: what its module exports, and what it gets. This file is what its authors read, with docs/plugins.md. The types of
// `plugin.json` are in src/backend/generated.ts (`PluginManifest`).
import type { TextType } from 'k-meleon';
import type { Git, Llm } from '../backend/backend';
import type { Project } from '../backend/generated';
import type { Line } from '../components/sc-editor/rewriting';

export type { Line };

/** Undoes something. */
export type Stop = () => void;

/** The module `main` of a plugin exports it as `activate`. It runs when the plugin is first used, and gives what stops it. */
export type Activate = (api: PluginApi) => void | Stop | Promise<void | Stop>;

export interface TextTypeOptions {
  /**
   * The lines of a source, in the only form that two harmless writings of it have. A document is first shown as its source when the editor
   * would write one of these lines in another way. By default, each line as it is.
   */
  lines?(source: string): Line[];
}

/** What fills an empty element that the application gives. It gives what empties it. */
export interface Mounted {
  mount(element: HTMLElement): void | Stop;
}

export interface Focusable extends Mounted {
  /** Takes the keyboard. */
  focus?(): void;
}

export interface View extends Focusable {
  /** Saves everything, before the view, the project or the window closes. False: something could not be saved, and the user knows it. */
  save?(): Promise<boolean>;
}

/** What a plugin gets. Each `register…` takes a point that its manifest declares, by its name or its id, once. */
export interface PluginApi {
  readonly version: 1;

  registerTextType(type: TextType, options?: TextTypeOptions): void;
  /** In the place of the tree and of the text. */
  registerView(id: string, view: View): void;
  registerPanel(id: string, panel: Focusable): void;
  registerBar(id: string, bar: Mounted): void;
  registerSettings(id: string, section: Mounted): void;
  registerShortcut(id: string, run: () => void): void;
  /** In the text of a document. */
  registerEditorPanel(id: string, panel: Focusable): void;

  /** The one that is open. */
  readonly project: Project | null;
  /** Tells each change of `project`, until the plugin stops. */
  onProject(listener: (project: Project | null) => void): Stop;

  /** The native code that the manifest `needs`. */
  readonly native: { readonly llm?: Llm; readonly git?: Git };

  /** What the plugin keeps on this computer, as JSON, whatever the project. */
  readonly storage: {
    get(key: string): unknown;
    /** `undefined` removes it. */
    set(key: string, value: unknown): void;
  };

  /** Reads a sentence out, for a user who does not see the screen. */
  announce(text: string): void;
  /** Tells the user that something failed. `context`: a sentence before the error. */
  report(error: unknown, context?: string): void;
}
