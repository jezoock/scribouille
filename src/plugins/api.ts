// The contract of a plugin: what its module exports, and what it gets. This file is what its authors read, with docs/plugins.md. The types of
// `plugin.json` are in src/backend/generated.ts (`PluginManifest`).
import type { TextType } from 'k-meleon';
import type { Git, Llm } from '../backend/backend';
import type { EntryPath, Project } from '../backend/generated';
import type { Line } from '../components/sc-editor/rewriting';
import type { LiveDocument } from '../documents/live-document';

export type { Line, LiveDocument };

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

/**
 * What a button of the welcome screen opens: most often a dialog. It is there until the plugin closes it, or a project is open. The button
 * comes from the manifest.
 */
export interface WelcomeAction {
  mount(element: HTMLElement, screen: WelcomeScreen): void | Stop;
}

/** What the welcome screen gives to an action. */
export interface WelcomeScreen {
  /** Opens this project in the window, as if the user had chosen its folder. */
  openProject(project: Project): void;
  /** The user gave up: the keyboard goes back to the button. */
  close(): void;
}

export interface Focusable extends Mounted {
  /** Takes the keyboard. Without it, the element of the application has it. */
  focus?(): void;
}

export interface Panel extends Pick<Focusable, 'focus'> {
  mount(element: HTMLElement, place: PanelPlace): void | Stop;
}

/** What the window gives to a panel. */
export interface PanelPlace {
  /**
   * Something in the panel waits for the user, which this sentence says. The button that shows its side has a mark, with the sentence, while
   * the side is hidden. `undefined`: nothing waits any more.
   */
  setWaiting(sentence: string | undefined): void;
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
  registerPanel(id: string, panel: Panel): void;
  registerBar(id: string, bar: Mounted): void;
  registerSettings(id: string, section: Section): void;
  registerWelcome(id: string, action: WelcomeAction): void;
  registerShortcut(id: string, run: () => void): void;
  /** In the text of a document. */
  registerEditorPanel(id: string, panel: Focusable): void;

  /** The one that is open. */
  readonly project: Project | null;
  /** Tells each change of `project`, until the plugin stops. */
  onProject(listener: (project: Project | null) => void): Stop;

  /** Those of the open project. */
  readonly documents: {
    /** The document at this path, once it is read: the same text, autosave and problem as in the tabs. Release it after. Rejects when it cannot be read. */
    use(path: EntryPath): Promise<LiveDocument>;
    /** Saves everything, before something else reads the files. False: something could not be saved, and the user sees what. Never from `save()` of a view. */
    saveAll(): Promise<boolean>;
  };

  /** The tree of the open project. */
  readonly entries: {
    /** The name of an entry as the tree shows it: a document has no extension. */
    nameOf(path: EntryPath): string;
    /** Creates a document, which the tree then shows. Rejects with `alreadyExists` when something has this path. */
    create(path: EntryPath, text: string): Promise<void>;
    /**
     * Tells that the project changed, whoever did it: a document, a folder, their order, a tag. Several changes may come together. What the
     * user types is not told. Until the plugin stops.
     */
    onChange(listener: () => void): Stop;
  };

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
