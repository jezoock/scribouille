import { Component, Element, Event, EventEmitter, Host, Listen, Method, Prop, State, forceUpdate, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import type { Entry, EntryPath, Project } from '../../backend/generated';
import { fr as texts } from '../../i18n/fr';
import { nameOf } from '../../names';
import { countWords } from '../../words';
import type { EntryCreatedDetail, ErrorDetail } from '../../zones';
import { IconButton } from '../icon-button';
import { untilSeen, watchKeyboard } from '../keyboard';
import { isMac } from '../keys';
import type { ReviewState } from '../sc-review/sc-review';
import { OpenDocument } from '../../documents/open-document';
import { split } from './protection';
import { ariaClose, ariaReview, closeLabel, editorCommandOf, reviewLabel } from './shortcuts';
import { loadTabs, saveTabs, tabNames, type StoredTabs } from './tabs';

interface Tab {
  id: number;
  document: OpenDocument;
  /** The first read of the document, once its tab is shown. */
  opening?: Promise<void>;
  /** The document was read: it has its page. */
  isOpen: boolean;
}

/** The pause without typing before the words are counted again. */
const countAfter = 500;

let lastId = 0;

/** The paths of all the documents of a tree. */
const pathsOf = (entries: Entry[]): EntryPath[] => entries.flatMap(entry => [...(entry.kind === 'file' ? [entry.path] : []), ...pathsOf(entry.children ?? [])]);

/**
 * The middle: the open documents of a project, in tabs. Each has an `OpenDocument`, which reads and saves it, and once it was shown
 * a page (`sc-document`) that stays there, hidden, with its caret and its history. `sc-app` makes a new one for each project.
 */
@Component({
  tag: 'sc-editor',
  styleUrl: 'sc-editor.scss',
})
export class ScEditor {
  private readonly mac = isMac();
  /** The tab that will be in front, once its document is read. */
  private wanted?: Tab;
  private current?: EntryPath;
  private review?: HTMLScReviewElement;
  private reviewButton?: HTMLElement;
  private restoring?: Promise<void>;
  private stopWatching?: () => void;
  private isGone = false;
  private countTimer?: ReturnType<typeof setTimeout>;
  /** What waits for the page to show the new state. */
  private pending: (() => void)[] = [];

  @Element() host!: HTMLElement;

  @Prop() backend!: Backend;
  @Prop() project!: Project;
  /** Only the text is shown: no tab, no toolbar. */
  @Prop() focusMode = false;

  @State() tabs: Tab[] = [];
  @State() front?: Tab;
  /** The tabs of the last time are there. */
  @State() ready = false;
  @State() words?: number;
  @State() announcement = '';
  /** What the review of a text by an LLM shows. */
  @State() reviewing: ReviewState = { choosing: false };

  /** The document that is shown changed: null when none is. */
  @Event() scCurrentDocument!: EventEmitter<EntryPath | null>;
  /** The user kept a text in a new document, or created again one that was gone. */
  @Event() scEntryCreated!: EventEmitter<EntryCreatedDetail>;
  @Event() scError!: EventEmitter<ErrorDetail>;

  componentWillLoad() {
    this.restoring = this.restore();
  }

  async connectedCallback() {
    const stop = await this.backend.projects.onChange(({ project, paths }) => project === this.project.id && this.checkOnDisk(paths));
    if (this.isGone) stop();
    else this.stopWatching = stop;
  }

  disconnectedCallback() {
    // `sc-app` saved everything before: what is left is what the user gave up.
    this.isGone = true;
    this.stopWatching?.();
    clearTimeout(this.countTimer);
    this.tabs.forEach(({ document }) => document.close());
  }

  componentDidRender() {
    this.pending.splice(0).forEach(action => action());
  }

  /** Once the page shows the state of now. */
  private rendered() {
    return new Promise<void>(resolve => {
      this.pending.push(resolve);
      forceUpdate(this);
    });
  }

  /** Shows a document, in its tab. */
  @Method()
  async openDocument(path: EntryPath) {
    await this.restoring;
    await this.show(this.tabs.find(({ document }) => document.path === path) ?? this.add(path));
  }

  /**
   * Saves every document that is not. False when one could not be, and the project must stay: the editor says why. `sc-app`
   * calls it before it closes the project.
   */
  @Method()
  async save() {
    const open = this.tabs.filter(({ isOpen }) => isOpen);
    const saved = await Promise.all(open.map(({ document }) => document.save()));
    const refused = open.filter((_tab, index) => !saved[index]);
    if (!refused.length) return true;
    // The message is in the page of the document.
    if (!refused.includes(this.front!)) await this.show(refused[0]);
    return false;
  }

  /** The application moved an entry, or sent it to the trash (`to` null): the open documents follow. */
  @Method()
  async entryMoved(from: EntryPath, to: EntryPath | null) {
    for (const tab of this.tabs) {
      const { document } = tab;
      if (document.path !== from && !document.path.startsWith(`${from}/`)) continue;
      if (to !== null) document.move(to + document.path.slice(from.length));
      // Typed since `sc-documents` asked to save: the document is then gone, and the user decides.
      else if (document.unsaved) document.check();
      else this.forget(tab);
    }
    this.changed();
  }

  /** Whether a document is open, once the tabs of the last time are back. */
  @Method()
  async hasDocument() {
    await this.restoring;
    return !!this.front;
  }

  /** Puts the keyboard in the text, unless the user takes it elsewhere before the text is ready. */
  @Method()
  async focusText() {
    const hasMoved = watchKeyboard(this.host);
    await this.restoring;
    await this.wanted?.opening?.catch(() => undefined);
    // The page of a document that was just read is not there yet.
    await this.rendered();
    const page = this.front && this.pageOf(this.front);
    await page?.componentOnReady?.();
    await untilSeen(() => page ?? this.host.querySelector('.sc-editor__empty'));
    if (hasMoved()) return;
    if (page && this.reviewing.covered === this.front!.document) {
      await this.review?.focusProposal?.();
    } else if (page) {
      await page.focusText?.();
    } else {
      this.host.querySelector<HTMLElement>('.sc-editor__empty')?.focus();
    }
  }

  private readonly focusTextNow = () => this.focusText();

  @Listen('blur', { target: 'window' })
  onBlur() {
    this.tabs.forEach(({ document }) => document.flush());
  }

  /** The mark that goes away from the tab says it to those who see it. */
  private async saveFront({ document }: Tab) {
    this.announcement = '';
    if (await document.save()) this.announcement = texts.documentSaved(nameOf(document.path));
  }

  @Listen('keydown', { target: 'window' })
  onKeyDown(event: KeyboardEvent) {
    const command = editorCommandOf(event, this.mac);
    if (!command) return;
    // Always, even without a tab: the web view would close the window or save the page.
    event.preventDefault();
    if (event.repeat || !this.front) return;
    if (command === 'review') void this.review?.toggle();
    else if (command === 'save') void this.saveFront(this.front);
    else if (command === 'close') void this.close(this.front);
    else {
      const { length } = this.tabs;
      const index = this.tabs.indexOf(this.front) + (command === 'next' ? 1 : -1);
      void this.show(this.tabs[(index + length) % length]);
    }
  }

  @Listen('kmInput')
  onInput() {
    clearTimeout(this.countTimer);
    this.countTimer = setTimeout(() => this.countWords(), countAfter);
  }

  private pageOf(tab: Tab) {
    return this.host.querySelector<HTMLScDocumentElement>(`#sc-document-${tab.id}`);
  }

  private readonly pageOfDocument = (document: OpenDocument) => {
    const tab = this.tabs.find(other => other.document === document);
    return tab ? this.pageOf(tab) : null;
  };

  private readonly showDocument = async (document: OpenDocument) => {
    const tab = this.tabs.find(other => other.document === document);
    if (tab) await this.show(tab);
  };

  private add(path: EntryPath, index = this.tabs.length): Tab {
    const tab: Tab = { id: ++lastId, document: new OpenDocument(this.backend.documents, this.project.id, path), isOpen: false };
    this.tabs = [...this.tabs.slice(0, index), tab, ...this.tabs.slice(index)];
    return tab;
  }

  /** The tabs of the last time: only the one in front reads its document now. */
  private async restore() {
    const stored: StoredTabs = loadTabs(this.project.id);
    if (stored.paths.length) {
      // Without the tree, a document that is gone is told when its tab is shown.
      const known = await this.backend.documents.tree(this.project.id).then(pathsOf, () => stored.paths);
      if (this.isGone) return;
      stored.paths.filter(path => known.includes(path)).forEach(path => this.add(path));
      const front = this.tabs.find(({ document }) => document.path === stored.front) ?? this.tabs[0];
      if (front) await this.show(front, { focus: false });
    }
    this.ready = true;
  }

  private async show(tab: Tab, { focus = true } = {}) {
    this.wanted = tab;
    const from = document.activeElement;
    if (!tab.isOpen) {
      try {
        await (tab.opening ??= tab.document.open());
      } catch (reason) {
        // Asked for twice, it is told once.
        if (this.isGone || !this.tabs.includes(tab)) return;
        this.forget(tab);
        this.scError.emit({ reason, context: texts.openFailed });
        return;
      }
      tab.isOpen = true;
    }
    // Something else was asked for meanwhile, or the tab was closed.
    if (this.isGone || this.wanted !== tab || !this.tabs.includes(tab)) return;
    this.front = tab;
    this.changed();
    await this.rendered();
    this.host.querySelector(`#sc-tab-${tab.id}`)?.closest('.sc-tab')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    // A long document takes time: the keyboard stays where the user went meanwhile.
    const active = document.activeElement;
    if (focus && (!active || active === from || active === document.body || this.host.contains(active))) await this.focusText();
  }

  /** Saves the document, then closes its tab. The tab stays when the text would be lost: its page says why. */
  private async close(tab: Tab) {
    if (tab.isOpen && !(await tab.document.save())) await this.show(tab);
    else this.forget(tab);
  }

  private forget(tab: Tab) {
    const index = this.tabs.indexOf(tab);
    if (index < 0) return;
    tab.document.close();
    this.tabs = this.tabs.filter(other => other !== tab);
    const hadFocus = this.host.contains(document.activeElement);
    if (this.wanted === tab) this.wanted = this.front;
    if (this.front === tab || !this.front) {
      this.front = undefined;
      const next = this.tabs[index] ?? this.tabs[index - 1];
      if (next) void this.show(next, { focus: hadFocus });
      else if (hadFocus) void this.focusText();
    }
    this.changed();
  }

  /** The tabs, or one of their documents, changed: tells it, and keeps it for the next start. */
  private changed() {
    this.tabs = [...this.tabs];
    const path = this.front?.document.path;
    if (this.ready || path) saveTabs(this.project.id, { paths: this.tabs.map(({ document }) => document.path), front: path });
    if (path !== this.current) {
      this.current = path;
      this.scCurrentDocument.emit(path ?? null);
      this.countWords();
    }
  }

  /** Another application changed these entries: none when it is not known which ones. */
  private checkOnDisk(paths: EntryPath[]) {
    for (const { document } of this.tabs) {
      if (!paths.length || paths.some(path => document.path === path || document.path.startsWith(`${path}/`))) document.check();
    }
  }

  private countWords() {
    const { document } = this.front ?? {};
    this.words = document && countWords(split(document.text, document.type).body);
  }

  /** The user keeps both versions: the page goes on with its copy, and the other version has a tab before it. */
  private copied(tab: Tab, original: EntryPath) {
    this.add(original, this.tabs.indexOf(tab));
    this.announcement = texts.copySaved(nameOf(tab.document.path));
    this.changed();
    this.scEntryCreated.emit({ path: tab.document.path });
  }

  private readonly onTabKeyDown = (event: KeyboardEvent) => {
    const buttons = Array.from(this.host.querySelectorAll<HTMLElement>('[role="tab"]'));
    const index = buttons.indexOf(event.target as HTMLElement);
    if (index < 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    const { length } = buttons;
    const target = { ArrowRight: (index + 1) % length, ArrowLeft: (index - 1 + length) % length, Home: 0, End: length - 1 }[event.key];
    if (event.key === 'Delete') void this.close(this.tabs[index]);
    else if (target === undefined) return;
    // A document is read when it is chosen, not when the keyboard goes over it.
    else buttons[target].focus();
    event.preventDefault();
  };

  private readonly onWheel = (event: WheelEvent) => {
    const list = event.currentTarget as HTMLElement;
    if (!event.deltaX && list.scrollWidth > list.clientWidth) list.scrollLeft += event.deltaY;
  };

  private renderTab(tab: Tab, { name, folder }: ReturnType<typeof tabNames>[number]) {
    const { path, unsaved, problem } = tab.document;
    const selected = tab === this.front;
    return (
      <div key={tab.id} role="presentation" class={{ 'sc-tab': true, '--front': selected }}>
        <button
          id={`sc-tab-${tab.id}`}
          type="button"
          role="tab"
          class="sc-tab__name"
          title={path}
          aria-selected={String(selected)}
          aria-controls={tab.isOpen ? `sc-document-${tab.id}` : undefined}
          aria-keyshortcuts={`Delete${selected ? ` ${ariaClose(this.mac)}` : ''}`}
          tabindex={selected ? '0' : '-1'}
          onClick={() => this.show(tab)}
          onAuxClick={(event: MouseEvent) => event.button === 1 && this.close(tab)}
        >
          <span class="sc-tab__text">{name}</span>
          {folder && <span class="sc-tab__folder">{folder}</span>}
          {problem ? (
            <span class="sc-tab__sign --trouble">
              <span class="ds-visually-hidden">, {texts.documentInTrouble}</span>
            </span>
          ) : (
            unsaved && (
              <span class="sc-tab__sign">
                <span class="ds-visually-hidden">, {texts.documentUnsaved}</span>
              </span>
            )
          )}
        </button>
        {/* The keyboard has Delete on the tab, and the shortcut: a list of tabs only holds tabs. */}
        <button
          type="button"
          class="sc-tab__close"
          tabindex="-1"
          aria-hidden="true"
          aria-label={texts.closeDocument(name)}
          title={`${texts.closeDocument(name)}${selected ? ` (${closeLabel(this.mac)})` : ''}`}
          onMouseDown={(event: MouseEvent) => event.preventDefault()}
          onClick={() => this.close(tab)}
        >
          <ds-icon type="cancel"></ds-icon>
        </button>
      </div>
    );
  }

  render() {
    const { tabs, front, focusMode } = this;
    const names = tabNames(tabs.map(({ document }) => document.path));
    const elsewhere = focusMode ? tabs.find(tab => tab !== front && tab.document.problem) : undefined;
    return (
      <Host class={{ '--focus': focusMode }}>
        <div key="tabs" class="sc-editor__tabs" hidden={focusMode || !tabs.length}>
          <div class="sc-editor__list" role="tablist" aria-label={texts.openDocuments} onKeyDown={this.onTabKeyDown} onWheel={this.onWheel}>
            {tabs.map((tab, index) => this.renderTab(tab, names[index]))}
          </div>
          {this.words !== undefined && <span class="sc-editor__words">{texts.wordCount(this.words)}</span>}
          <span class="sc-editor__review" ref={element => (this.reviewButton = element)}>
            <IconButton
              icon="review"
              label={texts.review.open}
              tooltip={`${texts.review.open} (${reviewLabel(this.mac)})`}
              position="bottom-right"
              disabled={!front}
              aria-haspopup="dialog"
              aria-expanded={String(this.reviewing.choosing)}
              aria-keyshortcuts={ariaReview(this.mac)}
              // The keyboard and the selection stay in the text.
              onMouseDown={(event: MouseEvent) => event.preventDefault()}
              aria-controls={this.reviewing.choosing ? 'sc-review-actions' : undefined}
              onClick={() => {
                // What it opens is at the place of its tooltip, which would also take the first Escape.
                this.reviewButton?.querySelector('ds-tooltip')?.dispatchEvent(new CustomEvent('request_tooltipHide_event'));
                void this.review?.toggle();
              }}
            />
          </span>
        </div>
        <div key="elsewhere" role="status" class="sc-editor__elsewhere">
          {elsewhere && (
            <p>
              {texts.troubleElsewhere(nameOf(elsewhere.document.path))}{' '}
              <button type="button" class="sc-document__choice" onClick={() => this.show(elsewhere)}>
                {texts.seeDocument}
              </button>
            </p>
          )}
        </div>
        {tabs
          .filter(({ isOpen }) => isOpen)
          .map(tab => (
            <sc-document
              key={tab.id}
              id={`sc-document-${tab.id}`}
              role="tabpanel"
              aria-labelledby={`sc-tab-${tab.id}`}
              document={tab.document}
              front={tab === front}
              covered={tab.document === this.reviewing.covered}
              onScDocumentChange={() => this.changed()}
              onScDocumentClose={() => this.forget(tab)}
              onScDocumentCopy={(event: CustomEvent<EntryPath>) => this.copied(tab, event.detail)}
              onScDocumentRecreate={() => this.scEntryCreated.emit({ path: tab.document.path })}
            ></sc-document>
          ))}
        <sc-review
          key="review"
          ref={element => (this.review = element)}
          backend={this.backend}
          document={front?.document}
          documents={tabs.map(({ document }) => document)}
          pageOf={this.pageOfDocument}
          showDocument={this.showDocument}
          focusText={this.focusTextNow}
          mac={this.mac}
          anchor={this.reviewButton}
          onScReviewState={(event: CustomEvent<ReviewState>) => (this.reviewing = event.detail)}
        ></sc-review>
        {this.ready && !tabs.length && (
          <div key="empty" class="sc-editor__empty" tabindex="-1">
            <p class="sc-editor__nothing">{texts.noDocument}</p>
            <p>{texts.noDocumentHint}</p>
          </div>
        )}
        <p key="status" class="ds-visually-hidden" role="status">
          {this.announcement}
        </p>
      </Host>
    );
  }
}
