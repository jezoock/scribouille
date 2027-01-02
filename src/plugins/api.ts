// The contract of a plugin: what its module exports, and what it gets. This file is what its authors read, with docs/plugins.md. The types of
// `plugin.json` are in src/backend/generated.ts (`PluginManifest`).
import type { SelectedValue, TextType } from 'k-meleon';
import type { Git, Llm } from '../backend/backend';
import type { DocumentType, EntryPath, Project, Tag } from '../backend/generated';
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

/** An entry of the project: a document, a folder, both at once (PAR-1), or a file that is not a document. */
export interface TreeEntry {
  readonly kind: 'folder' | 'file';
  /** The one of its document, when it has one. */
  readonly path: EntryPath;
  /** As the tree shows it: two entries of a folder never have the same. */
  readonly name: string;
  /** The type of its document. Null: it has none, or it cannot be read here. */
  readonly type: DocumentType | null;
  /** The name of the plugin that its document needs, and that is not there. */
  readonly missingPlugin?: string;
  /** In the order of their names. */
  readonly tags: readonly Tag[];
  /** In the order of the project. */
  readonly children: readonly TreeEntry[];
}

/** The page of a document that the application put in a place of a plugin. */
export interface DocumentPage {
  /** Once its text is there. */
  readonly shown: Promise<void>;
  /** Before the document is released. */
  remove(): void;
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
  registerEditorPanel(id: string, panel: EditorPanel): void;

  /** The one that is open. */
  readonly project: Project | null;
  /** Tells each change of `project`, until the plugin stops. */
  onProject(listener: (project: Project | null) => void): Stop;

  /** Those of the open project. */
  readonly documents: {
    /** The document at this path, once it is read: the same text, autosave and problem as in the tabs. Release it after. Rejects when it cannot be read. */
    use(path: EntryPath): Promise<LiveDocument>;
    /** The one in front in the text, seen or not. Undefined: there is none. */
    readonly front: EntryPath | undefined;
    /** Leaves the view for the text, with this document in front and the keyboard in it. */
    show(path: EntryPath): void;
    /**
     * Puts the page of a document that `use` gave in an empty element: its text as the editor shows it, as high as it is, without a
     * scroller. It follows the document. For now, it is only to be read, and the plugin says itself when the document has a `problem`.
     */
    mount(element: HTMLElement, document: LiveDocument, options: { readonly: true }): DocumentPage;
    /** Saves everything, before something else reads the files. False: something could not be saved, and the user sees what. Never from `save()` of a view. */
    saveAll(): Promise<boolean>;
  };

  /** The tree of the open project. */
  readonly entries: {
    /** The name of an entry as the tree shows it: a document has no extension. */
    nameOf(path: EntryPath): string;
    /** Those at the root of the project, with all they hold, as the disk has them now. */
    tree(): Promise<TreeEntry[]>;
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
