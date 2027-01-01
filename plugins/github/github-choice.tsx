import { Component, Element, Event, EventEmitter, Host, Prop, State, h } from '@stencil/core';
import type { Conflict, ConflictSide, EntryPath, GitStatus, OtherVersion, Project } from '../../src/backend/generated';
import { Dialog, openDialog } from '../../src/components/dialog';
import { differences, fold, type Block, type Line } from '../../src/differences';
import { copyPaths } from '../../src/names';
import type { PluginApi } from '../../src/plugins/api';
import { fr } from './fr';
import { dateText, errorOf } from './words';

const texts = fr.choice;

type Keep = ConflictSide | 'both';

/** What each version of a document in conflict holds. `mine` null: removed here, or not a text. */
interface Versions {
  mine: string | null;
  other: OtherVersion;
}

/**
 * The dialog where the user sees the two versions of a document that both sides changed, and chooses one, or keeps both. It saves
 * before it reads and before it writes, and asks again before a choice that removes the document.
 */
@Component({
  tag: 'github-choice',
  styleUrls: ['../../src/components/dialog.scss', 'dialog.scss', 'github-choice.scss'],
})
export class GithubChoice {
  /** The copy of the other version, once made: it is made once. */
  private copy?: EntryPath;
  private blocks: Block[] = [];
  private toCancel = false;

  @Element() host!: HTMLElement;

  @Prop() api!: PluginApi;
  @Prop() project!: Project;
  @Prop() conflict!: Conflict;

  @State() versions?: Versions;
  @State() busy = false;
  @State() error?: string;
  /** The choice that removes the document, which the user is asked to confirm. */
  @State() removal?: ConflictSide;

  @Event() githubClose!: EventEmitter<void>;
  /** A version is kept: the state that the backend gives, and what to say of a copy. */
  @Event() githubResolved!: EventEmitter<{ status: GitStatus; note?: string }>;

  componentWillLoad() {
    void this.load();
  }

  componentDidLoad() {
    void openDialog(this.host, '[data-answer="cancel"]');
  }

  private get name() {
    return this.api.entries.nameOf(this.conflict.path);
  }

  private async load() {
    const { documents, native } = this.api;
    const { path, kind } = this.conflict;
    try {
      // The choice is between two files.
      if (!(await documents.saveAll())) {
        this.error = texts.notSaved;
        return;
      }
      const mine = kind === 'removedHere' ? null : await this.readMine();
      const other = await native.git!.otherVersion(this.project.id, path);
      if (mine !== null && other.text !== null) this.blocks = differences(mine, other.text);
      this.versions = { mine, other };
    } catch (reason) {
      this.error = this.api.errorText(reason);
    }
  }

  /** Null: a picture, or another file that the application does not show. */
  private async readMine() {
    try {
      const document = await this.api.documents.use(this.conflict.path);
      const { text } = document;
      document.release();
      return text;
    } catch (reason) {
      if (['notEditable', 'notUtf8', 'tooLarge'].includes(errorOf(reason)?.code ?? '')) return null;
      throw reason;
    }
  }

  /** Puts the other version in a new document next to this one, at the first free name. */
  private async copyOther() {
    const { entries, native } = this.api;
    const { path } = this.conflict;
    const { text } = await native.git!.otherVersion(this.project.id, path);
    if (text === null) return false;
    for (const to of copyPaths(path, texts.otherName)) {
      try {
        await entries.create(to, text);
      } catch (reason) {
        if (errorOf(reason)?.code === 'alreadyExists') continue;
        throw reason;
      }
      this.copy = to;
      return true;
    }
    return false;
  }

  private async keep(choice: Keep) {
    if (this.busy) return;
    this.busy = true;
    this.error = undefined;
    const { path } = this.conflict;
    try {
      if (!(await this.api.documents.saveAll())) this.error = texts.notSaved;
      else if (choice === 'both' && !this.copy && !(await this.copyOther())) this.error = texts.noCopy;
      else {
        const status = await this.api.native.git!.resolve(this.project.id, path, choice === 'theirs' ? 'theirs' : 'mine');
        this.githubResolved.emit({ status, note: this.copy && texts.copyMade(this.api.entries.nameOf(this.copy)) });
        return;
      }
    } catch (reason) {
      // The copy stays, and nothing else was changed.
      this.error = [this.api.errorText(reason), this.copy && texts.copyKept(this.api.entries.nameOf(this.copy))].filter(Boolean).join(' ');
    }
    this.removal = undefined;
    this.busy = false;
  }

  /** Whether this choice leaves no document. */
  private removes(side: ConflictSide) {
    const { kind } = this.conflict;
    return (kind === 'removedHere' && side === 'mine') || (kind === 'removedThere' && side === 'theirs');
  }

  private choose(side: ConflictSide) {
    if (!this.removes(side)) return void this.keep(side);
    this.removal = side;
    // The button that was pressed goes: the keyboard goes to the way back.
    this.toCancel = true;
  }

  componentDidRender() {
    if (!this.toCancel) return;
    this.toCancel = false;
    void openDialog(this.host, '[data-answer="cancel"]');
  }

  private renderLine(line: Line) {
    return <span class="github__line">{line.length ? line.map(({ text, changed }) => (changed ? <mark>{text}</mark> : text)) : '\u00a0'}</span>;
  }

  private renderSide(lines: Line[], label: string, side: 'mine' | 'theirs') {
    return (
      <div class={`github__side --${side}`}>
        <span class="github__label">{label}</span>
        {lines.length ? lines.map(line => this.renderLine(line)) : <span class="github__line github__nothing">{texts.nothing}</span>}
      </div>
    );
  }

  private renderSame(lines: string[], first: boolean, last: boolean) {
    const { before, left, after } = fold(lines, first, last);
    const line = (text: string) => <span class="github__line">{text || '\u00a0'}</span>;
    return (
      <div class="github__same">
        {before.map(line)}
        {left.length > 0 && <span class="github__skipped">{texts.sameLines(left.length)}</span>}
        {after.map(line)}
      </div>
    );
  }

  private renderTexts(mine: string | null, theirs: string | null) {
    // Only one version has a text: the other side removed it.
    if (mine === null || theirs === null) {
      const text = (mine ?? theirs)!;
      return (
        <div class="github__comparison --single" tabindex="0" role="group" aria-label={mine === null ? texts.there : texts.here}>
          <div class="github__same">
            <span class="github__label">{mine === null ? texts.there : texts.here}</span>
            {text
              .replace(/\n$/, '')
              .split('\n')
              .map(line => (
                <span class="github__line">{line || '\u00a0'}</span>
              ))}
          </div>
        </div>
      );
    }
    const identical = this.blocks.every(block => !block.changed);
    return [
      identical && <p>{texts.identical}</p>,
      <div class="github__comparison" tabindex="0" role="group" aria-label={texts.comparison}>
        {this.blocks.map((block, index) =>
          block.changed ? (
            <div class="github__passage">
              {this.renderSide(block.before, texts.here, 'mine')}
              {this.renderSide(block.after, texts.there, 'theirs')}
            </div>
          ) : (
            this.renderSame(block.lines, index === 0, index === this.blocks.length - 1)
          ),
        )}
      </div>,
    ];
  }

  private renderVersions({ mine, other }: Versions) {
    const { kind } = this.conflict;
    const textless = kind === 'removedHere' ? other.text === null : mine === null || (kind !== 'removedThere' && other.text === null);
    return [
      <dl class="github__dates">
        <div>
          <dt>{texts.here}</dt>
          <dd>{other.changedHere === null ? texts.removed : texts.changedOn(dateText(other.changedHere))}</dd>
        </div>
        <div>
          <dt>{texts.there}</dt>
          <dd>
            {other.changedThere === null
              ? kind === 'removedThere'
                ? texts.removed
                : texts.changed
              : (kind === 'removedThere' ? texts.removedOn : texts.changedOn)(dateText(other.changedThere))}
          </dd>
        </div>
      </dl>,
      textless ? <p>{texts.noPreview}</p> : this.renderTexts(mine, kind === 'removedThere' ? null : other.text),
    ];
  }

  private renderButton(label: string, run: () => void, choice: string, mods = 'stl-2') {
    return (
      <ds-trigger type="button" mods={mods} data-choice={choice} onClick={run}>
        {label}
      </ds-trigger>
    );
  }

  private renderButtons() {
    const { kind } = this.conflict;
    const { versions, removal } = this;
    if (removal)
      return [
        <p class="github__question" role="alert">
          <strong>{(kind === 'removedThere' ? texts.confirmRemoveHere : texts.confirmRemoveThere)(this.name)}</strong> {texts.confirmText}
        </p>,
        <div class="sc-dialog__buttons">
          <ds-trigger
            type="button"
            mods="stl-2"
            data-answer="cancel"
            onClick={() => {
              this.removal = undefined;
              this.toCancel = true;
            }}
          >
            {fr.cancel}
          </ds-trigger>
          {this.renderButton(texts.remove, () => this.keep(removal), 'remove')}
        </div>,
      ];
    const both = kind === 'bothChanged' && versions?.other.text != null;
    return [
      versions && <p class="github__note">{texts.kept}</p>,
      <div class="sc-dialog__buttons">
        <ds-trigger type="button" mods="stl-2" data-answer="cancel" onClick={() => !this.busy && this.githubClose.emit()}>
          {versions ? fr.later : fr.close}
        </ds-trigger>
        {versions &&
          kind === 'bothChanged' && [
            this.renderButton(texts.keepMine, () => this.choose('mine'), 'mine'),
            this.renderButton(texts.keepTheirs, () => this.choose('theirs'), 'theirs'),
            // The one that puts nothing aside.
            both && this.renderButton(texts.keepBoth, () => this.keep('both'), 'both', 'stl-1'),
          ]}
        {versions &&
          kind === 'removedHere' && [
            this.renderButton(texts.keepRemoved, () => this.choose('mine'), 'mine'),
            this.renderButton(texts.restore, () => this.choose('theirs'), 'theirs'),
          ]}
        {versions &&
          kind === 'removedThere' && [
            this.renderButton(texts.removeToo, () => this.choose('theirs'), 'theirs'),
            this.renderButton(texts.keepMine, () => this.choose('mine'), 'mine'),
          ]}
      </div>,
    ];
  }

  render() {
    const { versions, error } = this;
    return (
      <Host>
        <Dialog
          id="github-choice-title"
          title={(this.conflict.kind === 'bothChanged' ? texts.title : texts.removedTitle)(this.name)}
          busy={this.busy}
          wide
          onClose={() => this.githubClose.emit()}
        >
          <p class="github__path">{this.conflict.path}</p>
          <p>{texts.intro[this.conflict.kind]}</p>
          {versions ? this.renderVersions(versions) : !error && <p>{texts.loading}</p>}
          <p class="sc-dialog__error" role="status">
            {error}
          </p>
          {this.renderButtons()}
        </Dialog>
      </Host>
    );
  }
}
