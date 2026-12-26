import { Component, Element, Event, EventEmitter, Host, Listen, Method, Prop, State, forceUpdate, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import { errorText, toBackendError } from '../../backend/errors';
import type { Conflict, GitStatus, Project, SyncProgress } from '../../backend/generated';
import { fr } from '../../i18n/fr';
import { nameOf, shortNameOf } from '../../names';
import type { EntryCreatedDetail } from '../../zones';
import { Dialog, openDialog } from '../dialog';
import { Help } from './help';
import { failureOf, isToSend, progressText, repositoryName, stateText, type Failure, type HelpKind, type Linked } from './words';

const texts = fr.github;

/** The changes that come together are one. */
const groupAfter = 500;
/** Longer than the pause before an autosave: what was typed is then on the disk. */
const typedAfter = 3000;

/** What the strip has open. */
type Open = { kind: 'link' } | { kind: 'choice'; conflict: Conflict } | { kind: 'help'; help?: HelpKind; text?: string };

/**
 * The synchronisation of a project with GitHub, at the bottom of the left panel: a single button while the project is not linked,
 * then a button that synchronises, what there is to send, and the documents that wait for a choice. It never uses the network
 * without a click.
 */
@Component({
  tag: 'sc-github',
  styleUrls: ['../dialog.scss', 'dialog.scss', 'sc-github.scss'],
})
export class ScGithub {
  private isGone = false;
  private stopWatching?: () => void;
  private groupTimer?: ReturnType<typeof setTimeout>;
  private typedTimer?: ReturnType<typeof setTimeout>;
  /** Makes the answers that another one has overtaken known. */
  private sequence = 0;
  private reading = false;
  private readAgain = false;
  /** What opened the dialog, to give it the keyboard back. */
  private opener?: HTMLElement;
  private waiting = 0;
  private pending: (() => unknown)[] = [];

  @Element() host!: HTMLElement;

  @Prop() backend!: Backend;
  @Prop() project!: Project;
  /** Saves every open document. False when one could not be: nothing is then sent. */
  @Prop() save!: () => Promise<boolean>;

  @State() status?: GitStatus;
  /** Why the state could not be read: said when the user asks for GitHub. */
  @State() unreadable?: unknown;
  /** A synchronisation is under way. Null: the documents are being saved. */
  @State() progress?: SyncProgress | null;
  @State() failure?: Failure;
  /** Nothing happened since a synchronisation: both sides have the same. */
  @State() synced = false;
  @State() note?: string;
  @State() open?: Open;

  /** What a screen reader is to hear, from a region that is never hidden. */
  @Event() scAnnounce!: EventEmitter<string>;
  /** A version was kept in a new document, which the backend does not tell back. */
  @Event() scEntryCreated!: EventEmitter<EntryCreatedDetail>;
  /** The number of documents that wait for a choice. */
  @Event() scChoicesWaiting!: EventEmitter<number>;

  componentWillLoad() {
    void this.read();
  }

  async connectedCallback() {
    const stop = await this.backend.projects.onChange(({ project }) => project === this.project.id && this.refresh());
    if (this.isGone) stop();
    else this.stopWatching = stop;
  }

  disconnectedCallback() {
    this.isGone = true;
    this.stopWatching?.();
    clearTimeout(this.groupTimer);
    clearTimeout(this.typedTimer);
  }

  componentDidRender() {
    this.pending.splice(0).forEach(action => action());
  }

  /** The project changed, by the application or another one: reads its state again, once the changes pause. */
  @Method()
  async refresh() {
    clearTimeout(this.groupTimer);
    this.groupTimer = setTimeout(() => this.read(), groupAfter);
  }

  /** Typing sends nothing to read while the state already says that there is something to send. */
  @Listen('kmInput', { target: 'window' })
  onTyped() {
    if (this.progress === undefined && (this.status?.kind !== 'repository' || isToSend(this.status))) return;
    clearTimeout(this.typedTimer);
    this.typedTimer = setTimeout(() => this.read(), typedAfter);
  }

  /** Reads the state, without the network. One at a time: what is asked meanwhile is read once, after. */
  private async read() {
    if (this.reading || this.progress !== undefined) {
      this.readAgain = true;
      return;
    }
    this.reading = true;
    const sequence = ++this.sequence;
    try {
      const status = await this.backend.git.status(this.project.id);
      if (!this.isGone && sequence === this.sequence) this.apply(status);
    } catch (reason) {
      if (!this.isGone && sequence === this.sequence && toBackendError(reason).details.code !== 'projectNotOpen') {
        this.status = undefined;
        this.unreadable = reason;
        this.tellWaiting(0);
      }
    }
    this.reading = false;
    this.readAfter();
  }

  private readAfter() {
    if (!this.readAgain || this.isGone || this.progress !== undefined) return;
    this.readAgain = false;
    void this.read();
  }

  private apply(status: GitStatus) {
    // The main button is not the same before and after the link: the keyboard follows it.
    const main = this.host.querySelector('.sc-github__main');
    if (main && main === document.activeElement) this.pending.push(() => !main.isConnected && this.host.querySelector<HTMLElement>('.sc-github__main')?.focus());
    this.status = status;
    this.unreadable = undefined;
    this.tellWaiting(status.kind === 'repository' ? status.conflicts.length : 0);
  }

  private tellWaiting(count: number) {
    if (count !== this.waiting) this.scChoicesWaiting.emit((this.waiting = count));
  }

  private async sync() {
    if (this.progress !== undefined) return;
    this.progress = null;
    this.failure = undefined;
    this.note = undefined;
    this.synced = false;
    // A state that is being read is older than what this gives.
    this.sequence++;
    this.scAnnounce.emit(texts.started);
    let failed = false;
    try {
      if (!(await this.save())) this.fail({ text: texts.notSaved });
      else if (!this.isGone) {
        const status = await this.backend.git.sync(this.project.id, progress => {
          if (!this.isGone && this.progress !== undefined) this.progress = progress;
        });
        if (this.isGone) return;
        this.apply(status);
        const count = status.kind === 'repository' ? status.conflicts.length : 0;
        this.synced = !count;
        this.scAnnounce.emit(count ? texts.waiting(count) : texts.done);
      }
    } catch (reason) {
      // The project was closed meanwhile, which the user knows.
      if (this.isGone || toBackendError(reason).details.code === 'projectNotOpen') return;
      failed = true;
      this.fail(failureOf(reason));
    }
    this.progress = undefined;
    // What was committed waits.
    if (failed) this.readAgain = true;
    this.readAfter();
  }

  private fail(failure: Failure) {
    this.failure = failure;
    this.scAnnounce.emit(failure.text);
  }

  private show(open: Open) {
    this.opener = document.activeElement as HTMLElement;
    this.open = open;
  }

  /** Closes the dialog, and gives the keyboard to the first of these that is there: what opened it, then the main button. */
  private close(...selectors: string[]) {
    this.host.querySelector('dialog')?.close?.();
    this.open = undefined;
    const { opener } = this;
    this.pending.push(() => {
      const targets = [...selectors.map(selector => this.host.querySelector<HTMLElement>(selector)), opener, this.host.querySelector<HTMLElement>('.sc-github__main')];
      targets.find(target => target?.isConnected && target !== document.body)?.focus();
    });
    forceUpdate(this);
  }

  private readonly offer = () => {
    const { status, unreadable } = this;
    if (unreadable) this.show({ kind: 'help', text: failureOf(unreadable).text });
    else if (status?.kind === 'unavailable') {
      const reason = status.outdated ? { code: 'gitTooOld', version: status.outdated } : { code: 'gitUnavailable' };
      this.show({ kind: 'help', help: 'install', text: errorText(reason) });
    } else this.show({ kind: 'link' });
  };

  /** The project may have another repository, given here or in the settings: what was said of the one before is over. */
  @Method()
  async linked() {
    this.failure = undefined;
    this.synced = false;
    await this.read();
  }

  private closeLink(sync: boolean) {
    this.close('.sc-github__main');
    void this.linked();
    if (sync) void this.sync();
  }

  private resolved(status: GitStatus, path: string, note?: string) {
    const list = status.kind === 'repository' ? status.conflicts : [];
    const before = (this.status as Linked).conflicts.findIndex(conflict => conflict.path === path);
    this.sequence++;
    this.apply(status);
    this.note = note;
    this.failure = undefined;
    this.synced = false;
    const next = list[Math.min(before, list.length - 1)];
    this.close(...(next ? [`[data-path="${next.path.replace(/["\\]/g, '\\$&')}"]`] : ['.sc-github__main']));
    if (list.length) this.scAnnounce.emit(texts.waiting(list.length));
    // Nothing waits any more: the synchronisation the user asked for can end.
    else {
      void this.sync();
      // Where the other version went is still to be read.
      this.note = note;
    }
  }

  private renderOffer() {
    return (
      <button key="offer" type="button" class="sc-github__main sc-github__offer" onClick={this.offer}>
        <ds-icon type="refresh"></ds-icon>
        <span>{texts.offer}</span>
      </button>
    );
  }

  private renderChoices({ conflicts }: Linked) {
    if (!conflicts.length) return null;
    return [
      <h3 key="title" class="sc-github__title" id="sc-github-choices">
        {texts.choices}
      </h3>,
      <ul key="choices" class="sc-github__choices" aria-labelledby="sc-github-choices">
        {conflicts.map(conflict => (
          <li key={conflict.path}>
            <button
              type="button"
              class="sc-github__choice"
              data-path={conflict.path}
              title={conflict.path}
              aria-disabled={this.progress !== undefined ? 'true' : undefined}
              onClick={() => this.progress === undefined && this.show({ kind: 'choice', conflict })}
            >
              <span class="sc-github__name">{shortNameOf(nameOf(conflict.path))}</span>
              <span class="sc-github__detail">{texts.kinds[conflict.kind]}</span>
            </button>
          </li>
        ))}
      </ul>,
    ];
  }

  private renderLinked(status: Linked, repository: string) {
    const running = this.progress !== undefined;
    return [
      <div key="row" class="sc-github__row">
        <button type="button" class="sc-github__main sc-github__sync" aria-disabled={running ? 'true' : undefined} aria-describedby="sc-github-state" onClick={() => this.sync()}>
          <ds-icon type={running ? 'loading' : 'refresh'}></ds-icon>
          <span>{running ? texts.syncing : texts.sync}</span>
        </button>
        <button
          type="button"
          class="sc-icon-button sc-github__change"
          aria-label={texts.change}
          title={texts.change}
          aria-disabled={running ? 'true' : undefined}
          onClick={() => !running && this.show({ kind: 'link' })}
        >
          <ds-icon type="ellipsis"></ds-icon>
        </button>
      </div>,
      <p key="state" class="sc-github__state" id="sc-github-state">
        {running ? progressText(this.progress!) : stateText(status, this.synced)}
      </p>,
      <p key="repository" class="sc-github__detail">
        {texts.repository(repository)}
      </p>,
    ];
  }

  private renderFailure() {
    const { failure } = this;
    if (!failure) return null;
    return (
      <div key="failure" class="sc-github__failure">
        <p>{failure.text}</p>
        {failure.help && (
          <button type="button" class="sc-github__help-button" onClick={() => this.show({ kind: 'help', help: failure.help })}>
            {texts.whatToDo}
          </button>
        )}
      </div>
    );
  }

  private renderDialog(status?: GitStatus) {
    const { open } = this;
    if (!open) return null;
    if (open.kind === 'link') {
      const remote = status?.kind === 'repository' ? status.remote : null;
      return (
        <sc-github-link
          key="link"
          backend={this.backend}
          project={this.project}
          current={repositoryName(remote) ?? ''}
          foreign={!!remote && !repositoryName(remote)}
          waiting={status?.kind === 'repository' && status.conflicts.length > 0}
          onScClose={(event: CustomEvent<boolean>) => this.closeLink(event.detail)}
        ></sc-github-link>
      );
    }
    if (open.kind === 'choice') {
      return (
        <sc-github-choice
          key={open.conflict.path}
          backend={this.backend}
          project={this.project}
          conflict={open.conflict}
          save={this.save}
          onScClose={() => {
            this.close();
            void this.read();
          }}
          onScEntryCreated={(event: CustomEvent<EntryCreatedDetail>) => {
            event.stopPropagation();
            this.scEntryCreated.emit(event.detail);
          }}
          onScResolved={(event: CustomEvent<{ status: GitStatus; note?: string }>) => this.resolved(event.detail.status, open.conflict.path, event.detail.note)}
        ></sc-github-choice>
      );
    }
    return (
      <Dialog id="sc-github-help-title" title={open.help ? texts.help.titles[open.help] : texts.help.title} onClose={() => this.close()}>
        {open.text && <p>{open.text}</p>}
        {open.help && <Help kind={open.help} />}
        <div class="sc-dialog__buttons">
          <ds-trigger type="button" mods="stl-2" data-answer="cancel" onClick={() => this.close()}>
            {texts.close}
          </ds-trigger>
        </div>
      </Dialog>
    );
  }

  componentDidUpdate() {
    if (this.open?.kind === 'help' && !this.host.querySelector('dialog')?.open) void openDialog(this.host, '[data-answer="cancel"]');
  }

  render() {
    const { status } = this;
    const repository = status?.kind === 'repository' ? repositoryName(status.remote) : undefined;
    return (
      <Host role="region" aria-label={texts.region}>
        {status?.kind === 'repository' && repository ? this.renderLinked(status, repository) : (status || this.unreadable) && this.renderOffer()}
        {this.renderFailure()}
        {this.note && (
          <p key="note" class="sc-github__detail">
            {this.note}
          </p>
        )}
        {status?.kind === 'repository' && this.renderChoices(status)}
        {this.renderDialog(status)}
      </Host>
    );
  }
}
