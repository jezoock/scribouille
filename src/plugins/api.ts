// The contract of a plugin: what its module exports, and what it gets. This file is what its authors read, with docs/plugins.md. The types of
// `plugin.json` are in src/backend/generated.ts (`PluginManifest`).
import type { SelectedValue, TextType } from 'k-meleon';
import type { Git, Llm } from '../backend/backend';
import type { DocumentType, EntryPath, Project } from '../backend/generated';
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

/**
 * In the text of a document, beside it or in its place. Its button is beside the tabs: it starts the plugin. What fills the element is laid
 * out in the column of the text, under it. It lives as long as its project.
 */
export interface EditorPanel {
  mount(element: HTMLElement, place: EditorPlace): void | Stop;
  /**
   * The user pressed the button, or the shortcut: opens what the panel shows, goes to what it has, or closes it. It has 10 seconds: what is
   * longer goes on by itself. When it fails, the element is emptied, and the next time fills it again.
   */
  toggle(): void | Promise<void>;
  /** Takes the keyboard, when the panel is in the place of the text. */
  focus?(): void;
}

/** What a panel in the text gets of the editor. */
export interface EditorPlace {
  /** The one in front. Undefined: there is none, or it cannot be edited here. The button is then disabled, but not the shortcut. */
  readonly document: OpenDocument | undefined;
  /** Those that have a tab, once they are read. */
  readonly documents: readonly OpenDocument[];
  /**
   * Tells each change of these two, of a path, and of a text by another hand than the one of the user in its tab: read it again. An error
   * ends the panel, as one of `toggle`.
   */
  onChange(listener: () => void): Stop;
  /** Puts the keyboard in the text of the document in front, where it was, or in the panel that has its place. */
  focusText(): Promise<void>;
  /** Hides the text of this document, whose place the panel takes each time it is in front. Without a document, the text is back at once. */
  cover(document?: OpenDocument): void;
  /** What the button says of the panel: that it is open, or not. */
  setOpen(open: boolean): void;
  /** To tell a click on it from a click elsewhere. */
  readonly button: HTMLElement;
  /** What the editor would make of a text. With `asIs`, it only loses the characters that no view keeps. */
  rewrite(text: string, form: TextForm): Promise<Rewritten>;
}

/** A document of the tabs: the same object as long as its tab is there. */
export interface OpenDocument {
  /** It changes when the document is moved. */
  readonly path: EntryPath;
  /** The name that the user reads. */
  readonly name: string;
  /** Puts it in front, with the keyboard in it. */
  show(): Promise<void>;
  /** What its tab has now. Undefined: it is closed. */
  read(): Promise<ReadText | undefined>;
  /**
   * Puts a text in the place of the selection that `read` gave, or of the whole text, as the user would: one step to undo, and a save. False,
   * without a change: this text is no longer the one that was read, or is read-only.
   */
  replace(text: string, read: { selection: SelectedValue } | { expected: string }): Promise<boolean>;
}

/** How a document has its text. */
export interface TextForm {
  type: DocumentType;
  /** A plain text, or the source of a document. Otherwise the editor writes the text in its own way: compare it with what `rewrite` gives. */
  asIs: boolean;
}

export interface ReadText extends TextForm {
  /** The whole text. The front matter is never in it. */
  text: string;
  readonly: boolean;
  selected: SelectedValue;
  /** The selection is inside a block of code, where a text is written as it is. */
  inCode: boolean;
}

export interface Rewritten {
  text: string;
  /** The first line that the editor cannot keep as it is. */
  lost?: string;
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
  registerEditorPanel(id: string, panel: EditorPanel): void;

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
