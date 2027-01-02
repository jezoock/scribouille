import { Component, Element, Host, Listen, Method, Prop, State, h } from '@stencil/core';
import type { EntryPath } from '../../src/backend/generated';
import { untilSeen, watchKeyboard } from '../../src/components/keyboard';
import type { PluginApi, Stop } from '../../src/plugins/api';
import { afterChange, commandOf, inFrontOf, layOut, litBy, moveFrom, type Board, type Card, type Command } from './columns';
import { fr as texts } from './fr';

/** The changes that come together are one. */
const groupAfter = 100;
/** The time of a double click: what was clicked stays under the mouse meanwhile. */
const scrollAfterClick = 300;
/** How long the columns take to go to their place. */
const scrollFor = 600;
/** The cards far from the screen that keep their document. Beyond, each change that nobody can name would read all the project again. */
const keptFar = 200;

/** Where the view was left in a project. */
interface Place {
  path: EntryPath;
  /** The project was left in the view, and not in the text. */
  inView: boolean;
}

/**
 * The whole project, in columns of cards: each column has what the cards of the one before hold. One card is active, and has the keyboard:
 * it stands in front of its parents and of its first child. It is there from its first use until its project closes.
 */
@Component({ tag: 'columns-view', styleUrl: 'columns-view.scss' })
export class ColumnsView {
  private strip?: HTMLElement;
  private stopWatching?: Stop;
  private sizes?: ResizeObserver;
  private sights?: IntersectionObserver;
  private readonly near = new Set<HTMLColumnsCardElement>();
  /** Those that left the screen, and may still have their document: the last one at the end. */
  private readonly far = new Set<HTMLColumnsCardElement>();
  private readonly clock = { changes: 0 };
  private isGone = false;
  private groupTimer?: ReturnType<typeof setTimeout>;
  private scrollTimer?: ReturnType<typeof setTimeout>;
  /** When the columns are at their place. */
  private scrollsUntil = 0;
  private readonly elements = new Map<EntryPath, HTMLColumnsCardElement>();
  private project!: string;
  private sequence = 0;
  private lit = new Set<Card>();
  private visited = new Map<EntryPath, EntryPath>();
  /** How far the active card is read, in pixels from its top. */
  private readTo = 0;
  /** The user scrolled: the columns stay where they are until another card is active. */
  private isFree = false;
  private byPointer = false;
  /** The cards must go to their place once the page is rendered. Undefined: they are there. */
  private moving?: ScrollBehavior;
  private boardChanged = false;
  private hadKeyboard = false;
  private wasShown?: boolean;
  /** The document to go to, which the tree did not have yet. */
  private wanted?: EntryPath;
  private ready!: () => void;
  private readonly whenReady = new Promise<void>(resolve => (this.ready = resolve));

  @Element() host!: HTMLElement;

  @Prop() api!: PluginApi;

  /** Undefined until the first read. */
  @State() board?: Board;
  @State() active?: Card;
  /** Why the tree could not be read the first time. */
  @State() failure?: string;

  connectedCallback() {
    this.stopWatching = this.api.entries.onChange(() => {
      clearTimeout(this.groupTimer);
      this.groupTimer = setTimeout(() => void this.read(), groupAfter);
    });
  }

  componentWillLoad() {
    this.project = this.api.project!.id;
    const place = this.storedPlace;
    const { front } = this.api.documents;
    this.wanted = place?.inView ? place.path : (front ?? place?.path);
    void this.read();
  }

  componentDidLoad() {
    // Another size of the window, a text that came or that is longer: each card goes back to its place, before it is painted.
    this.sizes = new ResizeObserver(() => {
      const isShown = this.host.clientHeight > 0;
      if (isShown && this.wasShown === false) this.shownAgain();
      if (isShown !== this.wasShown && this.active) this.keepPlace(isShown);
      this.wasShown = isShown;
      if (isShown && !this.isFree && this.scrollTimer === undefined) this.place(performance.now() < this.scrollsUntil ? 'smooth' : 'instant');
    });
    this.sizes.observe(this.host);
    // `scrollMargin`: the cards that a column hides, a screen away. Without it, a text comes when its card does.
    this.sights = new IntersectionObserver(entries => entries.forEach(({ target, isIntersecting }) => this.seen(target as HTMLColumnsCardElement, isIntersecting)), {
      scrollMargin: '100%',
    } as IntersectionObserverInit);
  }

  disconnectedCallback() {
    this.isGone = true;
    this.stopWatching?.();
    this.sizes?.disconnect();
    this.sights?.disconnect();
    clearTimeout(this.groupTimer);
    clearTimeout(this.scrollTimer);
  }

  componentWillRender() {
    this.hadKeyboard ||= this.host.contains(document.activeElement);
  }

  componentDidRender() {
    if (this.boardChanged) {
      this.boardChanged = false;
      this.sights!.disconnect();
      this.elements.clear();
      this.host.querySelectorAll('columns-card').forEach(card => {
        this.elements.set(card.entry.path, card);
        this.sights!.observe(card);
      });
      this.host.querySelectorAll('.columns__cards').forEach(cards => this.sizes!.observe(cards));
    }
    // The card that had it is another one now, or was moved in the page.
    if (this.hadKeyboard) this.focusActive();
    this.hadKeyboard = false;
    if (this.moving) {
      const behavior = this.moving;
      this.moving = undefined;
      clearTimeout(this.scrollTimer);
      this.scrollTimer = undefined;
      if (!this.byPointer) this.go(behavior);
      else this.scrollTimer = setTimeout(() => this.go(behavior), scrollAfterClick);
    }
    if (this.board || this.failure) this.ready();
  }

  /** The view has the keyboard: gives it to the active card once it is there, unless the user went elsewhere. */
  @Method()
  async takeKeyboard() {
    const hasMoved = watchKeyboard(this.host);
    await this.whenReady;
    await untilSeen(() => this.target);
    if (!hasMoved()) this.focusActive();
  }

  private get target() {
    return this.host.querySelector<HTMLElement>('[tabindex="0"], .columns__empty');
  }

  private focusActive() {
    const { target } = this;
    if (target && !target.contains(document.activeElement)) target.focus({ preventScroll: true });
  }

  // The project.

  /** One at a time counts: the answer of the last read. */
  private async read() {
    const sequence = ++this.sequence;
    try {
      const entries = await this.api.entries.tree();
      if (!this.isGone && sequence === this.sequence) this.apply(layOut(entries, this.board));
    } catch (reason) {
      if (this.isGone || sequence !== this.sequence || (reason as { details?: { code: string } }).details?.code === 'projectNotOpen') return;
      if (this.board) this.api.report(reason, texts.unread);
      else this.failure = this.api.errorText(reason);
    }
  }

  private apply(board: Board) {
    const before = this.board;
    this.board = board;
    this.boardChanged = true;
    this.clock.changes++;
    this.failure = undefined;
    const wanted = this.wanted !== undefined ? board.cards.get(this.wanted) : undefined;
    const next = wanted ?? (before && this.active && afterChange(before, board, this.active)) ?? board.columns[0]?.[0][0];
    if (next && next.entry.path === this.active?.entry.path) {
      this.active = next;
      this.lit = litBy(next);
      if (!this.isFree) this.moving = 'instant';
    } else if (next) this.activate(next, 'instant');
    else this.active = undefined;
  }

  // Where the user is.

  private get storageKey() {
    return `place:${this.project}`;
  }

  private get storedPlace() {
    return this.api.storage.get(this.storageKey) as Place | null;
  }

  private keepPlace(inView: boolean) {
    if (this.active) this.api.storage.set(this.storageKey, { path: this.active.entry.path, inView } satisfies Place);
  }

  /** The user comes back from the text: to its document. */
  private shownAgain() {
    // What was typed in a tab is only told to the cards that still have their document.
    this.clock.changes++;
    const { front } = this.api.documents;
    if (front === undefined) return;
    const card = this.board?.cards.get(front);
    if (!card) this.wanted = front;
    else if (card !== this.active) this.activate(card, 'instant');
  }

  private activate(card: Card, behavior: ScrollBehavior = 'smooth') {
    this.wanted = undefined;
    this.active = card;
    this.lit = litBy(card);
    for (let child = card; child.parent; child = child.parent) this.visited.set(child.parent.entry.path, child.entry.path);
    this.readTo = 0;
    this.isFree = false;
    this.moving = behavior;
    if (this.wasShown) this.keepPlace(true);
  }

  private open({ entry }: Card) {
    // The tab of a document without its plugin leads to this plugin.
    if (entry.type || entry.missingPlugin) this.api.documents.show(entry.path);
    else this.api.announce(entry.kind === 'folder' ? texts.noText : texts.notReadable);
  }

  // The keyboard and the mouse.

  @Listen('keydown')
  onKeyDown(event: KeyboardEvent) {
    this.byPointer = false;
    const command = commandOf(event);
    if (!command || !this.active || event.defaultPrevented || (event.target as HTMLElement).closest('[contenteditable="true"], input, textarea')) return;
    // At an end too: the page has nothing to scroll.
    event.preventDefault();
    this.run(command, event.repeat);
  }

  private run(command: Command, isRepeated: boolean) {
    const { board, active } = this;
    if (command === 'open') {
      if (!isRepeated) this.open(active!);
    } else if (command === 'readOn' || command === 'readBack') this.readFurther(command === 'readOn' ? 1 : -1);
    else {
      const card = moveFrom(board!, active!, command, this.visited);
      if (card && card !== active) this.activate(card);
    }
  }

  @Listen('pointerdown', { capture: true })
  onPointerDown() {
    this.byPointer = true;
  }

  /** By a click, or by what reads the screen. */
  @Listen('focusin')
  onFocusin({ target }: FocusEvent) {
    const card = this.cardAt(target);
    if (card && card !== this.active) this.activate(card);
  }

  @Listen('dblclick')
  onDoubleClick({ target }: MouseEvent) {
    const card = this.cardAt(target);
    if (card) this.open(card);
  }

  @Listen('wheel', { passive: true })
  onWheel() {
    this.isFree = true;
  }

  private cardAt(target: EventTarget | null) {
    const element = (target as Element | null)?.closest('columns-card');
    return element ? this.board?.cards.get(element.entry.path) : undefined;
  }

  // What is on the screen.

  /** What changes the height of a card meanwhile does not stop the movement. */
  private go(behavior: ScrollBehavior) {
    this.scrollTimer = undefined;
    this.scrollsUntil = behavior === 'smooth' ? performance.now() + scrollFor : 0;
    this.place(behavior);
  }

  /** Puts the active card, its parents and its first child on one line, and its column in the middle. */
  private place(behavior: ScrollBehavior) {
    const { active, strip } = this;
    if (!active || !strip) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : behavior;
    for (const card of inFrontOf(active, this.visited)) {
      const element = this.elements.get(card.entry.path);
      const column = element?.closest('.columns__column');
      if (!column) continue;
      const top = element!.offsetTop - lineOf(column) + (card === active ? this.readTo : 0);
      // What is far away is not read on the way.
      const isFar = Math.abs(top - column.scrollTop) > 2 * column.clientHeight;
      column.scrollTo({ top, behavior: isFar ? 'instant' : motion });
      if (card === active) strip.scrollTo({ left: (column as HTMLElement).offsetLeft - (strip.clientWidth - column.clientWidth) / 2, behavior: motion });
    }
  }

  /** Reads a card that is longer than the window. */
  private readFurther(direction: 1 | -1) {
    const element = this.elements.get(this.active!.entry.path);
    const column = element?.closest('.columns__column');
    if (!column) return;
    const [line, page] = [lineOf(column), column.clientHeight];
    // Its last line stays clear of the bottom of the window.
    const longest = Math.max(element!.offsetHeight + line / 4 - (page - line), 0);
    const readTo = Math.min(Math.max(this.readTo + direction * page * 0.8, 0), longest);
    if (readTo === this.readTo && !this.isFree) return;
    this.readTo = readTo;
    this.isFree = false;
    this.go('smooth');
  }

  private seen(card: HTMLColumnsCardElement, near: boolean) {
    void card.see(near);
    if (near) {
      this.near.add(card);
      this.far.delete(card);
    } else if (this.near.delete(card)) this.far.add(card);
    for (const oldest of this.far) {
      if (this.far.size <= keptFar) break;
      this.far.delete(oldest);
      if (!oldest.active) void oldest.letGo();
    }
  }

  private renderCard(card: Card) {
    const isActive = card === this.active;
    return (
      <columns-card
        key={card.entry.path}
        class={{ '--lit': this.lit.has(card), '--active': isActive }}
        api={this.api}
        entry={card.entry}
        clock={this.clock}
        active={isActive}
        tabindex={isActive ? '0' : '-1'}
        aria-selected={String(isActive)}
        aria-level={card.depth + 1}
        aria-posinset={card.index + 1}
        aria-setsize={card.parent?.children.length ?? this.board!.columns[0][0].length}
      ></columns-card>
    );
  }

  render() {
    const { board, failure } = this;
    if (!board?.cards.size) {
      return (
        <Host>
          {(board || failure) && (
            <div key="empty" class="columns__empty" tabindex="-1">
              <p>{failure ?? texts.empty}</p>
              {!failure && <p>{texts.emptyHint}</p>}
            </div>
          )}
        </Host>
      );
    }
    return (
      <Host>
        <div key="strip" class="columns__strip" role="tree" aria-label={texts.view} ref={element => (this.strip = element)}>
          {board.columns.map((groups, depth) => (
            <div key={depth} class="columns__column" role="none">
              <div class="columns__cards" role="none">
                {groups.map(group => (
                  <div key={group[0].parent?.entry.path ?? ''} class="columns__group" role="none">
                    {group.map(card => this.renderCard(card))}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Host>
    );
  }
}

/** Where the top of the cards in front goes, from the top of a column: its first card is there at the start. */
const lineOf = (column: Element) => parseFloat(getComputedStyle(column).paddingBlockStart);
