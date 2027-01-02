import { Component, Element, Host, Method, Prop, State, Watch, forceUpdate, h } from '@stencil/core';
import type { DocumentPage, LiveDocument, PluginApi } from '../../src/plugins/api';
import type { CardEntry } from './columns';
import { firstLines, type Block } from './first-lines';
import { fr as texts } from './fr';

/** How long a card is active before it unfolds: a key that is held down opens no page. */
const unfoldAfter = 120;

/**
 * An entry of the project: its name, its tags, and its text. The first lines at rest, which are light; the page of the document when it is
 * the active one, which the application lends. `columns-view` says where it is, and has the keys.
 */
@Component({ tag: 'columns-card', styleUrl: 'columns-card.scss' })
export class ColumnsCard {
  private live?: LiveDocument;
  private reading = false;
  /** Near enough to the screen to have its text. */
  private near = false;
  /** The changes of the project that were known when the text was read. */
  private readAt?: number;
  /** The text that `blocks` are the first lines of. */
  private source?: string;
  private blocks: Block[] = [];
  private pageElement?: HTMLElement;
  private page?: DocumentPage;
  private timer?: ReturnType<typeof setTimeout>;

  @Element() host!: HTMLElement;

  @Prop() api!: PluginApi;
  @Prop() entry!: CardEntry;
  /** The same for all the cards: how many times the project, or a text, may have changed. */
  @Prop() clock!: { changes: number };
  @Prop() active = false;

  /** Why the text cannot be read. */
  @State() failure?: string;
  /** The page is there, in the place of the first lines. */
  @State() unfolded = false;

  connectedCallback() {
    void this.read();
    this.unfoldSoon();
  }

  /** Also when it is only moved. */
  disconnectedCallback() {
    this.letGo();
  }

  /** It comes near the screen or leaves it, or the project changed: what could not be read may now be. */
  @Method()
  async see(near: boolean) {
    this.near = near;
    if (near && this.live && this.live.text !== this.source) this.textChanged();
    void this.read();
  }

  /** It may need another plugin now, or no longer. */
  @Watch('entry')
  onEntry() {
    if (!this.entry.type) void this.letGo();
    void this.read();
  }

  @Watch('active')
  onActive() {
    if (!this.active) return this.fold();
    void this.read();
    this.unfoldSoon();
  }

  /** Far from the screen: it keeps its first lines, and reads its document again when it comes back after a change. */
  @Method()
  async letGo() {
    this.fold();
    this.live?.release();
    this.live = undefined;
  }

  private async read() {
    if (this.live || this.reading || !this.entry.type || !(this.active || (this.near && this.readAt !== this.clock.changes))) return;
    this.reading = true;
    this.readAt = this.clock.changes;
    const { path } = this.entry;
    try {
      const live = await this.api.documents.use(path);
      if (!this.host.isConnected || this.entry.path !== path) live.release();
      else this.follow(live);
    } catch (reason) {
      this.failure = this.api.errorText(reason);
    }
    this.reading = false;
  }

  private follow(live: LiveDocument) {
    this.live = live;
    live.listen(event => {
      if (event === 'closed') {
        // In the trash, or its text was given up in its tab: the disk has another one then.
        void this.letGo();
        this.readAt = undefined;
        void this.read();
      }
      // Typed in its tab: nothing is done at each key for a card that nobody sees.
      else if (event !== 'typed' || this.near) this.textChanged();
    });
    this.failure = undefined;
    this.textChanged();
  }

  private textChanged() {
    forceUpdate(this);
    if (!this.page) this.unfoldSoon();
    else if (!this.live!.text.trim()) this.fold();
  }

  private unfoldSoon() {
    clearTimeout(this.timer);
    if (this.active) this.timer = setTimeout(() => void this.unfold(), unfoldAfter);
  }

  private async unfold() {
    // Without a text, the card says so. The page comes with the first word.
    if (!this.live?.text.trim() || this.page || !this.pageElement) return;
    const page = this.api.documents.mount(this.pageElement, this.live, { readonly: true });
    this.page = page;
    await page.shown;
    if (this.page === page) this.unfolded = true;
  }

  private fold() {
    clearTimeout(this.timer);
    // The user may be reading in it. Another card that becomes active takes the keyboard by itself.
    if (this.active && this.pageElement?.contains(document.activeElement)) this.host.focus({ preventScroll: true });
    this.page?.remove();
    this.page = undefined;
    this.unfolded = false;
  }

  /** What there is in the place of a text. */
  private get note() {
    const { type, missingPlugin, kind } = this.entry;
    if (missingPlugin) return texts.pluginNeeded(missingPlugin);
    if (!type) return kind === 'folder' ? texts.noText : texts.notReadable;
    return this.failure ?? (this.source !== undefined && !this.blocks.length ? texts.emptyText : undefined);
  }

  /** What the tab of the document says in full. */
  private get trouble() {
    const { problem } = this.live ?? {};
    return problem && (problem.kind === 'failure' ? texts.notSaved : texts.waits);
  }

  render() {
    const { entry, live, unfolded } = this;
    if (live && live.text !== this.source) {
      this.source = live.text;
      this.blocks = firstLines(live.text, live.type);
    }
    const { trouble, note } = this;
    return (
      <Host
        role="treeitem"
        aria-label={[entry.name, entry.tags.length && texts.tags(entry.tags.map(({ name }) => name))].filter(Boolean).join(', ')}
        aria-description={[trouble, note].filter(Boolean).join(' ') || undefined}
      >
        <div key="name" class="columns-card__name">
          {entry.name}
        </div>
        {entry.tags.length > 0 && (
          <div key="tags" class="columns-card__tags">
            {entry.tags.map(({ id, name, color }) => (
              <span key={id} class={`columns-card__tag --${color}`}>
                {name}
              </span>
            ))}
          </div>
        )}
        {trouble && (
          <p key="trouble" class="columns-card__trouble">
            {trouble}
          </p>
        )}
        {note ? (
          <p key="note" class="columns-card__note">
            {note}
          </p>
        ) : (
          <div key="lines" class="columns-card__lines" hidden={unfolded}>
            {this.blocks.map(({ text, level }, index) => (
              <p key={index} class={level ? `--heading --level-${level}` : undefined}>
                {text}
              </p>
            ))}
          </div>
        )}
        {/* The application fills it. */}
        <div key="page" class="columns-card__page" hidden={!unfolded} ref={element => (this.pageElement = element)}></div>
      </Host>
    );
  }
}
