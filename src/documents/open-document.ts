// The life of an open document (docs/contracts.md), without the page: what is typed, what is on the disk, and what to do when
// they differ. One instance per document, which `DocumentStore` makes and shares. Everything it asks to the disk goes one at a time, in
// `work`.
import type { Documents } from '../backend/backend';
import { BackendError, toBackendError } from '../backend/errors';
import type { DocumentContent, DocumentType, EntryPath, ProjectId, Revision } from '../backend/generated';
import type { Problem } from './live-document';

/** The times, in milliseconds. */
export const pauses = {
  /** Without typing, before a save. */
  autosave: 1000,
  /** A text that never pauses is saved this often. */
  longest: 10_000,
  /** Before the first try after a failure. It doubles each time. */
  retry: 2000,
  longestRetry: 60_000,
};

/** The failures in a row before the user is told: a file that another program holds is most often free soon. */
const quietFailures = 2;

const codeOf = (reason: unknown) => toBackendError(reason).details.code;

/** The IPC cannot carry half of a surrogate pair. As `toWellFormed`, which the older web views do not have. */
const wellFormed = (text: string) => text.replace(/\p{Surrogate}/gu, '\ufffd');

/** The same text, whatever its end: a file keeps its own (rule DOC-4). */
const sameText = (one: string, other: string) => one === other || one.replace(/\n+$/, '') === other.replace(/\n+$/, '');

export class OpenDocument {
  /** The whole text, as the user sees it now. */
  text = '';
  type: DocumentType = 'plain';
  /** `changed`: something that the page shows of the document. `text`: the text is another one, that the user did not type. */
  listener?: (event: 'changed' | 'text') => void;

  private current?: Problem;
  private failures = 0;
  /** The writes in a row that were refused for a change of the disk. */
  private refusals = 0;
  /** A save the user waits for failed: it is told at once. */
  private told = false;
  /** The text as of `revision`. */
  private saved = '';
  private revision?: Revision;

  private toCheck = false;
  private toWrite = false;
  private writing = false;
  private readonly choices: { run: () => Promise<void>; cancel: () => void }[] = [];
  private working?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  /** When the oldest change that is not saved was typed. */
  private changedAt?: number;
  private opening?: Promise<void>;
  private closed = false;
  /** What the page was last told. */
  private shown: unknown[] = [];

  constructor(
    private readonly documents: Documents,
    private readonly project: ProjectId,
    public path: EntryPath,
  ) {}

  get unsaved() {
    // The text may be again the one that a write under way replaces.
    return this.writing || this.text !== this.saved;
  }

  /** What the user has to know. */
  get problem(): Problem | undefined {
    if (this.current?.kind !== 'failure') return this.current;
    return this.unsaved && (this.told || this.failures > quietFailures) ? this.current : undefined;
  }

  /** Whether the disk has the text: closing the document loses nothing. */
  get isSafe() {
    return !this.unsaved && this.current?.kind !== 'gone';
  }

  /** Waits for a decision of the user: nothing is written. */
  private get waits() {
    return this.current?.kind === 'conflict' || this.current?.kind === 'gone';
  }

  /** Reads the document for the first time, once for all who ask. Rejects when it cannot be read: asked again, it reads again. */
  open(): Promise<void> {
    this.opening ??= this.takeTheirs().catch(reason => {
      this.opening = undefined;
      throw reason;
    });
    return this.opening;
  }

  /** The user typed: this is the whole text now. */
  edit(text: string) {
    if (text === this.text || this.closed) return;
    this.text = text;
    // After a failure, the next try has its time.
    if (!this.waits && !this.failures) this.waitForPause();
    this.tell();
  }

  /** Saves now what waits for a pause. */
  flush() {
    if (!this.unsaved || this.waits || this.failures || this.closed) return;
    this.toWrite = true;
    void this.work();
  }

  /** Saves now, with one try. False when the disk does not have the text after it: `problem` says why. */
  async save(): Promise<boolean> {
    while (this.unsaved && !this.waits && !this.closed) {
      this.toWrite = true;
      await this.work();
      if (this.current?.kind !== 'failure') continue;
      this.told = true;
      this.tell();
      return false;
    }
    return this.isSafe;
  }

  /** The disk may have another version. */
  check() {
    if (!this.opening || this.closed) return;
    this.toCheck = true;
    void this.work();
  }

  /** The application moved the document. */
  move(path: EntryPath) {
    this.path = path;
    this.tell();
    // The type may have changed with the name; and a save that came in between did not find the document.
    this.check();
  }

  /** In a conflict: writes the text over the version of the disk. */
  keepMine() {
    return this.decide(async () => {
      const { text, revision } = await this.read();
      this.current = undefined;
      this.revision = revision;
      this.saved = text;
      this.toWrite = true;
    });
  }

  /** Gives up the text for the version of the disk. */
  takeTheirs() {
    return this.decide(async () => this.accept(await this.read()));
  }

  /** Puts the text in a new document, at the first of these paths that is free, and goes on with this one. */
  saveCopy(paths: Iterable<EntryPath>) {
    return this.decide(async () => {
      for (const path of paths) {
        const { text } = this;
        try {
          this.revision = await this.documents.create(this.project, path, wellFormed(text));
        } catch (reason) {
          if (codeOf(reason) === 'alreadyExists') continue;
          throw reason;
        }
        this.path = path;
        this.saved = text;
        this.toCheck = false;
        this.current = undefined;
        return;
      }
    });
  }

  /** The document is gone: creates it again with its text, and its folders. */
  recreate() {
    return this.decide(async () => {
      const { path, text } = this;
      const folders = path.split('/').slice(0, -1);
      for (let depth = 1; depth <= folders.length; depth++) {
        await this.documents.createFolder(this.project, folders.slice(0, depth).join('/')).catch(reason => {
          if (codeOf(reason) !== 'alreadyExists') throw reason;
        });
      }
      this.revision = await this.documents.create(this.project, path, wellFormed(text));
      this.saved = text;
      this.current = undefined;
    });
  }

  /**
   * The document is no longer used, or its project is closed: nothing more is read nor written, but for what is under way, whose end is
   * the one of the promise.
   */
  async close() {
    this.closed = true;
    this.listener = undefined;
    clearTimeout(this.timer);
    this.choices.splice(0).forEach(({ cancel }) => cancel());
    await this.working;
  }

  /** What the disk has at the path of now. */
  private async read(): Promise<DocumentContent> {
    for (;;) {
      const { path } = this;
      const answer = await this.documents.read(this.project, path).then(
        content => () => content,
        reason => () => {
          throw reason;
        },
      );
      if (this.closed) throw this.closedError();
      // The application moved it meanwhile: it is no longer at the old path, where there may be another document.
      if (path === this.path) return answer();
    }
  }

  private closedError() {
    return new BackendError({ code: 'notFound', path: this.path });
  }

  /** Does something for the user between two accesses to the disk. Rejects with its failure, which changes nothing. */
  private async decide(choice: () => Promise<void>) {
    await new Promise<void>((resolve, reject) => {
      const cancel = () => reject(this.closedError());
      if (this.closed) return cancel();
      this.choices.push({ run: () => choice().then(resolve, reject), cancel });
      void this.work();
    });
    this.tell();
  }

  private waitForPause() {
    this.changedAt ??= Date.now();
    this.wait(Math.min(pauses.autosave, this.changedAt + pauses.longest - Date.now()));
  }

  private wait(time: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.toWrite = true;
      void this.work();
    }, time);
  }

  /** Does all there is to do, one thing at a time. The same work goes on for whoever asks meanwhile. */
  private work(): Promise<void> {
    this.working ??= (async () => {
      // `working` is set before anything is done.
      await Promise.resolve();
      try {
        while (!this.closed) {
          const choice = this.choices.shift();
          if (choice) await choice.run();
          else if (this.toCheck) await this.compare();
          else if (this.toWrite && this.unsaved && !this.waits) await this.write();
          else break;
          this.tell();
        }
        if (!this.closed && !this.waits) this.recover();
      } catch (reason) {
        this.fail(reason);
      } finally {
        this.working = undefined;
      }
      this.tell();
    })();
    return this.working;
  }

  private async write() {
    this.toWrite = false;
    this.changedAt = undefined;
    const { text } = this;
    this.writing = true;
    try {
      this.revision = await this.documents.write(this.project, this.path, wellFormed(text), this.revision!);
      this.saved = text;
      this.refusals = 0;
    } catch (reason) {
      this.toWrite = true;
      const isChange = ['conflict', 'notFound', 'notUtf8', 'notEditable', 'tooLarge'].includes(codeOf(reason));
      // Refused again and again when nothing changed on the disk: the next try waits, as for any failure.
      if (!isChange || this.refusals === 2) throw reason;
      this.refusals++;
      this.toCheck = true;
    } finally {
      this.writing = false;
    }
  }

  /** Reads the document again, to compare it. */
  private async compare() {
    this.toCheck = false;
    let content: DocumentContent | undefined;
    let reason: unknown;
    try {
      content = await this.read();
    } catch (error) {
      reason = error;
    }
    if (content?.revision !== this.revision) this.refusals = 0;
    if (content) {
      if (content.revision === this.revision) {
        if (this.waits) this.current = undefined;
        this.setType(content.type);
      } else if (!this.unsaved || sameText(content.text, this.text)) {
        this.accept(content);
      } else {
        this.current = { kind: 'conflict', reason: { code: 'conflict', path: this.path } };
      }
    } else if (codeOf(reason) === 'notFound') {
      this.current = { kind: 'gone', reason };
    } else if (['notUtf8', 'notEditable', 'tooLarge', 'outsideProject'].includes(codeOf(reason))) {
      // Another application made it something that is never written.
      this.current = { kind: 'conflict', reason };
    } else {
      this.toCheck = true;
      throw reason;
    }
  }

  /** The disk is right. */
  private accept({ text, revision, type }: DocumentContent) {
    this.current = undefined;
    this.revision = revision;
    this.changedAt = undefined;
    const isOther = !sameText(text, this.text) || type !== this.type;
    // The same text, but for its end: the page keeps the one it has.
    if (isOther) this.text = text;
    this.saved = this.text;
    this.type = type;
    if (isOther) this.listener?.('text');
  }

  private setType(type: DocumentType) {
    if (type === this.type) return;
    this.type = type;
    this.listener?.('text');
  }

  private recover() {
    if (this.failures) clearTimeout(this.timer);
    this.failures = 0;
    this.told = false;
    if (this.current?.kind === 'failure') this.current = undefined;
    // What waited for the end of a problem.
    if (this.unsaved) this.waitForPause();
  }

  private fail(reason: unknown) {
    if (this.closed) return;
    this.failures++;
    if (!this.waits) this.current = { kind: 'failure', reason };
    this.wait(Math.min(pauses.retry * 2 ** (this.failures - 1), pauses.longestRetry));
  }

  /** Tells the page, when what it shows is no longer right. */
  private tell() {
    const { path, type, unsaved, problem } = this;
    const shown = [path, type, unsaved, problem];
    if (this.closed || shown.every((value, index) => value === this.shown[index])) return;
    this.shown = shown;
    this.listener?.('changed');
  }
}
