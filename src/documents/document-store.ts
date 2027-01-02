// The live documents of the open project: one for each path, whoever asks. `sc-app` makes a store for each project.
import type { Backend } from '../backend/backend';
import type { EntryPath, ProjectId } from '../backend/generated';
import { fr as texts } from '../i18n/fr';
import { copyPaths, isWithin } from '../names';
import type { DocumentEvent, LiveDocument } from './live-document';
import { OpenDocument } from './open-document';

/** What a place has of a document it uses. */
export class Place implements LiveDocument {
  private readonly listeners = new Set<(event: DocumentEvent) => void>();

  constructor(
    private readonly document: OpenDocument,
    private readonly places: Set<Place>,
    private readonly store: DocumentStore,
  ) {
    places.add(this);
  }

  get path() {
    return this.document.path;
  }

  get type() {
    return this.document.type;
  }

  get text() {
    return this.document.text;
  }

  get unsaved() {
    return this.document.unsaved;
  }

  get problem() {
    return this.document.problem;
  }

  open() {
    return this.document.open();
  }

  edit(text: string) {
    const before = this.text;
    this.document.edit(text);
    if (this.text !== before) this.places.forEach(place => place !== this && place.tell('typed'));
  }

  save() {
    return this.document.save();
  }

  listen(listener: (event: DocumentEvent) => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  keepMine() {
    return this.document.keepMine();
  }

  takeTheirs() {
    return this.document.takeTheirs();
  }

  saveCopy() {
    return this.document.saveCopy(this.store.pathsOfCopy(this.path));
  }

  recreate() {
    return this.document.recreate();
  }

  giveUp() {
    this.store.discard(this.document);
  }

  release() {
    this.listeners.clear();
    if (this.places.delete(this)) this.store.released(this.document);
  }

  tell(event: DocumentEvent) {
    this.listeners.forEach(listener => listener(event));
  }
}

export class DocumentStore {
  /** The places of each document. One without a place is being saved, or waits for the user. */
  private readonly documents = new Map<OpenDocument, Set<Place>>();
  private stopWatching?: () => void;
  private closed = false;

  /** No place has this document any more, and its text could not be saved: the user has to see it. */
  onLeft?: (path: EntryPath) => void;

  constructor(
    private readonly backend: Backend,
    private readonly project: ProjectId,
  ) {
    window.addEventListener('blur', this.onBlur);
    void backend.projects
      .onChange(change => change.project === project && this.check(change.paths))
      .then(stop => {
        if (this.closed) stop();
        else this.stopWatching = stop;
      });
  }

  /** The document at this path, for a place that shows it before it is read: `open` reads it. */
  hold(path: EntryPath): Place {
    const document = this.at(path) ?? this.add(path);
    return new Place(document, this.documents.get(document)!, this);
  }

  /** The document at this path, once it is read. Rejects when it cannot be. */
  async use(path: EntryPath): Promise<LiveDocument> {
    const place = this.hold(path);
    try {
      await place.open();
    } catch (reason) {
      place.release();
      throw reason;
    }
    return place;
  }

  /** Saves every document. Gives the paths of those that could not be: their `problem` says why. */
  async save(): Promise<EntryPath[]> {
    const documents = [...this.documents.keys()];
    const saved = await Promise.all(documents.map(document => document.save()));
    return documents.filter((document, index) => !saved[index] && this.documents.has(document)).map(({ path }) => path);
  }

  /** The application moved an entry, or sent it to the trash (`to` null): the documents follow. */
  entryMoved(from: EntryPath, to: EntryPath | null) {
    for (const document of [...this.documents.keys()]) {
      if (!isWithin(document.path, from)) continue;
      if (to !== null) {
        const path = to + document.path.slice(from.length);
        this.makeRoom(path, document);
        document.move(path);
      }
      // Typed since `sc-documents` asked to save: the document is then gone, and the user decides.
      else if (document.unsaved) document.check();
      else this.discard(document);
    }
  }

  /** The project is closed: `sc-app` saved everything before, and what is left is what the user gave up. */
  close() {
    this.closed = true;
    this.stopWatching?.();
    window.removeEventListener('blur', this.onBlur);
    for (const document of this.documents.keys()) void document.close();
    this.documents.clear();
  }

  // For `Place`.

  released(document: OpenDocument) {
    void document.save().then(isSaved => {
      this.dropIfUnused(document);
      if (!isSaved && this.documents.get(document)?.size === 0) this.onLeft?.(document.path);
    });
  }

  /** The document is closed for all its places, whatever its text. */
  discard(document: OpenDocument) {
    const places = [...(this.documents.get(document) ?? [])];
    this.drop(document);
    places.forEach(place => place.tell('closed'));
  }

  /** Where a copy can go: not in the place of a document that is gone, whose text is only here. */
  *pathsOfCopy(path: EntryPath): Generator<EntryPath> {
    for (const copy of copyPaths(path, texts.copyName)) if (!this.at(copy)) yield copy;
  }

  private at(path: EntryPath) {
    return [...this.documents.keys()].find(document => document.path === path);
  }

  private add(path: EntryPath) {
    const document = new OpenDocument(this.backend.documents, this.project, path);
    const places = new Set<Place>();
    this.documents.set(document, places);
    document.listener = event => {
      places.forEach(place => place.tell(event));
      this.dropIfUnused(document);
    };
    return document;
  }

  /**
   * A document that moves to the path of another one: the disk had nothing there, so this one is gone. What the disk does not have of it
   * goes on under the name of a copy, where the user can create it again.
   */
  private makeRoom(path: EntryPath, moved: OpenDocument) {
    const other = this.at(path);
    if (!other || other === moved) return;
    if (other.isSafe) this.discard(other);
    else other.move(this.pathsOfCopy(path).next().value!);
  }

  /** One that another program deleted is not kept for having been read: the user only decides of what was typed since. */
  private dropIfUnused(document: OpenDocument) {
    if (!document.unsaved && this.documents.get(document)?.size === 0) this.drop(document);
  }

  private drop(document: OpenDocument) {
    this.documents.delete(document);
    // A write that was under way may end after another place asked for the same path.
    void document.close().then(() => this.at(document.path)?.check());
  }

  /** Another application changed these entries: none when it is not known which ones. */
  private check(paths: EntryPath[]) {
    for (const document of this.documents.keys()) {
      if (!paths.length || paths.some(path => isWithin(document.path, path))) document.check();
    }
  }

  private readonly onBlur = () => {
    for (const document of this.documents.keys()) document.flush();
  };
}
