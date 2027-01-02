import { Component, Element, Event, EventEmitter, Host, Method, Prop, State, forceUpdate, h } from '@stencil/core';
import type { SelectedValue } from 'k-meleon';
import { fr as editorLabels } from 'k-meleon/labels/fr';
import { errorText, toBackendError } from '../../backend/errors';
import type { DocumentType, EntryPath } from '../../backend/generated';
import type { LiveDocument } from '../../documents/live-document';
import { fr as texts } from '../../i18n/fr';
import { nameOf } from '../../names';
import type { ReadText } from '../../plugins/api';
import { isHidden, untilSeen, watchKeyboard } from '../keyboard';
import { frontMatterOf, join, split, type Parts } from '../sc-editor/parts';
import { loadRewrite, protectionOf, type Protection } from '../sc-editor/protection';
import { caretOf, follow, placeCaret } from './caret';

interface Choice {
  label: string;
  run: () => unknown;
}

/**
 * The page of an open document: its text in `<km-editor>`, and above it what the user has to know or decide, which never takes the
 * keyboard. `sc-editor` has one for each document that was shown, and hides those that are not in front.
 */
@Component({
  tag: 'sc-document',
  styleUrl: 'sc-document.scss',
})
export class ScDocument {
  private editor?: HTMLKmEditorElement;
  private scroller?: HTMLElement;
  private parts!: Parts;
  private type!: DocumentType;
  /** What `<km-editor>` starts with: it is then its own master. A new `generation` makes a new editor. */
  private initial = '';
  private generation = 0;
  private scrollTop = 0;
  /** Where the caret goes when the text gets the focus, after a change that came without it. */
  private caret?: number;
  private rewrite?: Awaited<ReturnType<typeof loadRewrite>>;
  /** Until `<km-editor>` has the last text that came from elsewhere. */
  private replacing?: Promise<void>;
  /** What waits for the page to show the new state. */
  private pending: (() => void)[] = [];
  /** The text was on the screen when the page was last rendered. */
  private wasShown = false;
  private stopListening?: () => void;
  /** The text is on the screen: its tab is in front, no panel covers it, and nothing around it is hidden. */
  private isSeen = false;
  /** The user typed in another place, and the text here is still the old one. */
  private isStale = false;

  @Element() host!: HTMLElement;

  /** One that no other page has: `DocumentStore` gives each place its own. */
  @Prop() document!: LiveDocument;
  /** Whether it is the one in front. */
  @Prop() front = false;
  /** A panel of a plugin is in the place of the text: only the messages are shown. */
  @Prop() covered = false;
  /** Only to read it, in a place of a plugin: no toolbar nor message, and the height of its text. */
  @Prop() reading = false;

  @State() mode: 'rich' | 'source' = 'rich';
  @State() protection: Protection = { kind: 'free' };
  /** The user chose to write in the rich view of a protected document. */
  @State() accepted = false;
  /** Why the last choice of the user failed. */
  @State() failed?: string;

  /** The user keeps both versions: this page goes on with a new document, and the detail is the path it had. */
  @Event({ bubbles: false }) scDocumentCopy!: EventEmitter<EntryPath>;
  /** The user created again the document, which was gone. */
  @Event({ bubbles: false }) scDocumentRecreate!: EventEmitter<void>;

  connectedCallback() {
    this.stopListening = this.document.listen(event => {
      if (event === 'text') this.replace();
      else if (event === 'changed') this.refresh();
      else if (event === 'typed') {
        this.isStale = true;
        // Nothing is done at each key for a page that nobody sees.
        if (this.isSeen) this.catchUp();
      }
    });
  }

  disconnectedCallback() {
    this.stopListening?.();
  }

  async componentWillLoad() {
    this.rewrite = await loadRewrite(this.document.type);
    this.read();
    this.mode = this.isFree ? 'rich' : 'source';
  }

  componentDidLoad() {
    const scroller = this.scroller!;
    // Called before the page is painted: the old text is never shown.
    new ResizeObserver(() => {
      this.isSeen = scroller.clientHeight > 0;
      if (this.isSeen) this.catchUp();
    }).observe(scroller);
  }

  componentWillRender() {
    // Hidden, the page forgets how far it was scrolled.
    if (!this.isShown && this.wasShown && this.scroller) this.scrollTop = this.scroller.scrollTop;
  }

  componentDidRender() {
    this.wasShown = this.isShown;
    if (this.isShown && this.scrollTop && this.scroller) {
      this.scroller.scrollTop = this.scrollTop;
      this.scrollTop = 0;
    }
    this.pending.splice(0).forEach(action => action());
  }

  /** Puts the keyboard in the text, unless the user takes it elsewhere before the text is ready. */
  @Method()
  async focusText() {
    if (!this.editor) return;
    const hasMoved = watchKeyboard(this.host.closest('sc-editor') ?? this.host);
    this.catchUp();
    await this.replacing;
    const { editor } = this;
    // The text comes back in the place of a panel: it is there once the page is rendered.
    if (this.isShown && this.scroller?.hidden) await new Promise<void>(resolve => this.pending.push(resolve));
    // It is loaded when first used. A test in the simulated DOM has no `componentOnReady`.
    await editor.componentOnReady?.();
    do {
      await untilSeen(() => this.content);
      if (hasMoved()) return;
      await editor.setFocus?.();
    } while (isHidden(this.content));
    if (this.caret === undefined) return;
    placeCaret(this.content!, this.caret);
    this.caret = undefined;
  }

  /** What the page has now, to read it or to replace it. */
  @Method()
  async readContent(): Promise<ReadText> {
    this.catchUp();
    await this.replacing;
    const editor = this.editor!;
    await editor.componentOnReady?.();
    const { anchorNode, focusNode } = getSelection() ?? {};
    const code = (anchorNode?.nodeType === Node.ELEMENT_NODE ? (anchorNode as Element) : anchorNode?.parentElement)?.closest('pre');
    const inCode = this.mode === 'rich' && !!code && !!this.content?.contains(code) && code.contains(focusNode ?? null);
    const selected = await editor.getSelectedValue();
    return { text: editor.value, type: this.type, asIs: this.mode === 'source' || this.type === 'plain', readonly: this.isReadonly, selected, inCode };
  }

  /**
   * Puts a text in the place of a selection that `readContent` gave, or of the whole text, as a change of the user: one undo step,
   * saved like any other. False, changing nothing, when this text is no longer the one that was read (`expected`).
   */
  @Method()
  async replaceContent(value: string, read: { selection: SelectedValue } | { expected: string }): Promise<boolean> {
    this.catchUp();
    await this.replacing;
    const editor = this.editor!;
    if (this.isReadonly) return false;
    if ('selection' in read) return editor.replaceSelection(value, { selection: read.selection });
    if (editor.value !== read.expected) return false;
    await editor.setValue(value, { addToHistory: true, emit: true, keepSelection: true });
    return true;
  }

  private get isShown() {
    return this.front && !this.covered;
  }

  private get content() {
    return this.editor?.querySelector<HTMLElement>('.km-editor__content');
  }

  private get isFree() {
    return this.protection.kind === 'free';
  }

  private get isReadonly() {
    return this.reading || this.protection.kind === 'locked' || (this.mode === 'rich' && !this.isFree && !this.accepted);
  }

  private refresh() {
    this.failed = undefined;
    forceUpdate(this);
  }

  private read() {
    const { text, type } = this.document;
    this.isStale = false;
    this.type = type;
    this.parts = split(text, type);
    this.protection = this.reading ? { kind: 'free' } : protectionOf(this.parts, type, this.rewrite!);
    this.initial = this.parts.body;
    this.accepted = false;
  }

  /** Takes the text that was typed in another place. */
  private catchUp() {
    if (this.isStale) this.replace();
  }

  /** The text of the document is another one, that was not typed here. */
  private replace() {
    // Not shown yet: the text is read when it is.
    if (!this.rewrite) return;
    const [wasFree, type] = [this.isFree, this.type];
    const { content, scroller } = this;
    const before = content?.textContent ?? '';
    const caret = this.caret ?? (content ? caretOf(content) : undefined);
    const hadFocus = !!content && content === document.activeElement;
    const scrollTop = this.isShown && scroller ? scroller.scrollTop : this.scrollTop;
    this.read();

    let done = () => {};
    this.replacing = new Promise(resolve => (done = resolve));
    const restore = async () => {
      done();
      if (caret !== undefined && this.content) this.caret = follow(before, this.content.textContent ?? '', caret);
      if (hadFocus) await this.focusText();
      if (this.isShown && scroller) scroller.scrollTop = scrollTop;
      else this.scrollTop = scrollTop;
    };
    if (this.isFree && this.mode === 'rich' && type === this.type) {
      // The history of the changes starts again: undoing does not bring the old text back.
      void Promise.resolve(this.editor?.setValue?.(this.initial)).then(restore);
    } else {
      // The two views each have a history, which a new editor starts again.
      if (!this.isFree) this.mode = 'source';
      else if (!wasFree) this.mode = 'rich';
      this.generation++;
      requestAnimationFrame(async () => {
        await this.editor?.componentOnReady?.();
        await restore();
      });
    }
    this.refresh();
  }

  private onInput(event: CustomEvent<{ value: string }>, generation: number) {
    // An editor whose text was replaced stays until the page is rendered: what is typed there would bring its old text back.
    if (generation !== this.generation) return;
    // Nor would it be right to lose what was typed elsewhere: the text of now first.
    if (this.isStale) return this.catchUp();
    this.caret = undefined;
    this.document.edit(join({ ...this.parts, body: event.detail.value }));
  }

  private readonly onModeChange = ({ detail: { mode } }: CustomEvent<{ mode: 'rich' | 'source' }>) => {
    if (mode === this.mode) return;
    // The source may be another one now, with what the rich view cannot write, or without it.
    if (mode === 'rich' && this.protection.kind !== 'locked') {
      this.protection = protectionOf({ ...this.parts, body: this.editor!.value }, this.type, this.rewrite!);
    }
    this.mode = mode;
  };

  private async choose({ run }: Choice) {
    this.failed = undefined;
    try {
      await run();
    } catch (reason) {
      this.failed = errorText(reason);
    }
    // The button of the choice is no longer there.
    if (this.front && (!document.activeElement || document.activeElement === document.body || this.host.contains(document.activeElement))) {
      // A panel has the keyboard in the place of the text.
      await (this.covered ? this.host.closest('sc-editor') : this)?.focusText();
    }
  }

  private async copy() {
    const { path } = this.document;
    await this.document.saveCopy();
    this.scDocumentCopy.emit(path);
  }

  private async recreate() {
    await this.document.recreate();
    this.scDocumentRecreate.emit();
  }

  private get problem(): { message: string; choices: Choice[] } | undefined {
    const { problem, path } = this.document;
    if (!problem) return undefined;
    const saveCopy = { label: texts.saveCopy, run: () => this.copy() };
    const close = { label: texts.closeUnsaved, run: () => this.document.giveUp() };
    if (problem.kind === 'gone') {
      return { message: texts.isGone(nameOf(path)), choices: [{ label: texts.recreate, run: () => this.recreate() }, close] };
    }
    if (problem.kind === 'failure') {
      return { message: `${texts.notSaved} ${errorText(problem.reason)}`, choices: [{ label: texts.retry, run: () => this.document.save() }, saveCopy, close] };
    }
    if (toBackendError(problem.reason).details.code !== 'conflict') {
      return { message: `${errorText(problem.reason)} ${texts.noLongerDocument}`, choices: [saveCopy, close] };
    }
    return {
      message: texts.inConflict(nameOf(path)),
      choices: [
        { label: texts.keepMine, run: () => this.document.keepMine() },
        { label: texts.takeTheirs, run: () => this.document.takeTheirs() },
        { label: texts.keepBoth, run: () => this.copy() },
      ],
    };
  }

  private readonly setMode = (mode: 'rich' | 'source') => async () => {
    this.editor!.mode = mode;
  };

  private renderMessage(kind: 'problem' | 'protection', message: unknown, choices: Choice[]) {
    return (
      <div key={kind} class={`sc-document__message --${kind}`}>
        <p>{message}</p>
        {choices.length > 0 && (
          <div class="sc-document__choices">
            {choices.map(choice => (
              <button key={choice.label} type="button" class="sc-document__choice" onClick={() => this.choose(choice)}>
                {choice.label}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  private renderProtection() {
    const { protection } = this;
    if (protection.kind === 'locked') return this.renderMessage('protection', texts.isLocked, []);
    if (protection.kind === 'free' || this.accepted) return null;
    if (this.mode === 'rich') {
      return this.renderMessage('protection', texts.isPreview, [
        { label: texts.backToSource, run: this.setMode('source') },
        { label: texts.editAnyway, run: () => void (this.accepted = true) },
      ]);
    }
    const message = [texts.isProtected, ' ', texts.protectedLine(protection.line), ' ', <code>{protection.excerpt || '\u00a0'}</code>];
    return this.renderMessage('protection', message, [{ label: texts.showPreview, run: this.setMode('rich') }]);
  }

  render() {
    const { failed, generation, reading } = this;
    const problem = reading ? undefined : this.problem;
    const frontMatter = !reading && this.parts && frontMatterOf(this.parts);
    return (
      <Host hidden={!this.front} class={{ '--source': this.mode === 'source', '--covered': this.covered, '--reading': reading }}>
        {/* Always there: what is put in it is read out. */}
        <div key="messages" class="sc-document__messages" role="status">
          {problem && this.renderMessage('problem', failed ? `${problem.message} ${failed}` : problem.message, problem.choices)}
          {this.renderProtection()}
        </div>
        <div key="scroller" class="sc-document__scroller" hidden={this.covered} ref={element => (this.scroller = element)}>
          <div class="sc-document__page">
            {frontMatter && (
              <details key="front-matter" class="sc-document__front-matter">
                <summary>{texts.frontMatter}</summary>
                <pre>{frontMatter}</pre>
              </details>
            )}
            <km-editor
              key={`editor-${generation}`}
              ref={element => element && (this.editor = element)}
              type={this.type}
              mode={this.mode}
              readonly={this.isReadonly}
              toolbar={!reading && this.type !== 'plain'}
              label={texts.editorLabel(nameOf(this.document.path))}
              labels={editorLabels}
              placeholder={texts.editorPlaceholder}
              value={this.initial}
              onKmInput={(event: CustomEvent<{ value: string }>) => this.onInput(event, generation)}
              onKmModeChange={this.onModeChange}
            ></km-editor>
          </div>
        </div>
      </Host>
    );
  }
}
