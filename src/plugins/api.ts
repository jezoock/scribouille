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

/**
 * What fills an empty element that the application gives. It gives what empties it. A view lives as long as its project, and a panel as
 * long as the window: they are hidden, never moved. A line of the bar and a section of the settings are filled again each time they come back.
 */
export interface Mounted {
  mount(element: HTMLElement): void | Stop;
}

/** A section of the settings. */
export interface Section {
  mount(element: HTMLElement, settings: SettingsDialog): void | Stop;
}

/** What the settings give to a section. */
export interface SettingsDialog {
  /** Native dialogs are open over the settings, which stay there until they no longer are. */
  setBusy(busy: boolean): void;
}

export interface Focusable extends Mounted {
  /** Takes the keyboard. Without it, the element of the application has it. */
  focus?(): void;
}

export interface View extends Focusable {
  /**
   * Saves everything, before the user leaves the view, or the project or the window closes. False: something could not be saved, the user
   * knows it, and the view stays. It has 10 seconds, and asks nothing to the user. What is typed in a live document needs nothing here.
   */
  save?(): Promise<boolean>;
}

export interface Question {
  /** The question itself. */
  title: string;
  /** What to know before the answer. */
  text?: string;
  /** The text of the button that says yes: what it does, not « Oui ». */
  action: string;
  /** The text of the button that gives up. By default, « Annuler ». */
  dismiss?: string;
}

/** What a plugin gets. Each `register…` takes a point that its manifest declares, by its name or its id, once. */
export interface PluginApi {
  readonly version: 1;

  registerTextType(type: TextType, options?: TextTypeOptions): void;
  /** In the place of the tree and of the text. */
  registerView(id: string, view: View): void;
  registerPanel(id: string, panel: Focusable): void;
  registerBar(id: string, bar: Mounted): void;
  registerSettings(id: string, section: Section): void;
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

  /** Asks the user, in a dialog of the application. False when the user gives up. Several questions come one after the other. */
  confirm(question: Question): Promise<boolean>;
  /** Reads a sentence out, for a user who does not see the screen. */
  announce(text: string): void;
  /**
   * Tells the user that something failed, in a message of the window that does not take the keyboard. `context`: a sentence before the error,
   * or all there is to say when the error is `undefined`. Gives what takes the message back, once it is no longer true.
   */
  report(error: unknown, context?: string): Stop;
  /** The text of an error, as the application says it: for a message where the user is, in the place of `report`. */
  errorText(reason: unknown): string;
  /** Opens the settings on a section of the plugin. */
  openSettings(id: string): void;
}
