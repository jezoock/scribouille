import type { DocumentType, EntryPath } from '../backend/generated';

export interface Problem {
  /**
   * - `failure`: the disk refuses; it is tried again.
   * - `conflict`: the document changed on the disk while its text was not saved. It waits for the user.
   * - `gone`: the document is no longer there. It waits for the user.
   */
  kind: 'failure' | 'conflict' | 'gone';
  /** What the backend rejected with. */
  reason: unknown;
}

/**
 * - `changed`: its path, its type, its problem, or whether it is saved.
 * - `text`: the text is another one, from the disk.
 * - `typed`: the text is another one, that the user typed in another place. It comes at each key: what is hidden waits to be shown.
 * - `closed`: the document is in the trash, or the user gave its text up. Nothing that is typed in it is kept: stop showing it.
 */
export type DocumentEvent = 'changed' | 'text' | 'typed' | 'closed';

/**
 * A document of the project, as one place of the page has it: a tab, a card. All the places of a document share its text, its autosave
 * and its problem, and each hears what the others do. It is read and saved by itself. See docs/editor.md.
 */
export interface LiveDocument {
  /** It changes when the document is moved, or goes on in a copy. */
  readonly path: EntryPath;
  readonly type: DocumentType;
  /** The whole text, as the user sees it now. */
  readonly text: string;
  readonly unsaved: boolean;
  /** What the user has to know, and mostly to decide. */
  readonly problem: Problem | undefined;

  /** The user typed here: this is the whole text now. The other places hear `typed`, this one does not. */
  edit(text: string): void;
  /** Saves now, with one try. False when the disk does not have the text after it: `problem` says why. */
  save(): Promise<boolean>;
  /** Calls it after each change, until the function it gives is called, or the document is released. */
  listen(listener: (event: DocumentEvent) => void): () => void;

  // What the user chooses when there is a problem, once for all the places. Each rejects when it fails, and then changes nothing.

  /** Writes the text over the version of the disk. */
  keepMine(): Promise<void>;
  /** Gives up the text for the version of the disk. */
  takeTheirs(): Promise<void>;
  /** Goes on with the text in a new document, next to this one. */
  saveCopy(): Promise<void>;
  /** The document is gone: creates it again. */
  recreate(): Promise<void>;
  /** Gives the text up: the document is closed in all its places. */
  giveUp(): void;

  /** This place no longer needs it. The last one that says so loses nothing: the text is saved, or kept until the user decides. */
  release(): void;
}
