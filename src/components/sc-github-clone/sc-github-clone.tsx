import { Component, Element, Event, EventEmitter, Host, Prop, State, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import { toBackendError } from '../../backend/errors';
import type { Project, SyncProgress } from '../../backend/generated';
import { fr } from '../../i18n/fr';
import { Dialog, openDialog } from '../dialog';
import { Help } from '../sc-github/help';
import { RepositoryField, readField } from '../sc-github/repository-field';
import { failureOf, progressText, type Failure } from '../sc-github/words';

const texts = fr.github;

/** The dialog of the welcome screen that gets a project from GitHub, in a new folder, and opens it. */
@Component({
  tag: 'sc-github-clone',
  styleUrls: ['../dialog.scss', '../sc-github/dialog.scss'],
})
export class ScGithubClone {
  @Element() host!: HTMLElement;

  @Prop() backend!: Backend;

  @State() value = '';
  @State() progress?: SyncProgress;
  @State() busy = false;
  @State() failure?: Failure;

  @Event() scClose!: EventEmitter<void>;
  @Event() scProjectOpen!: EventEmitter<Project>;

  componentDidLoad() {
    void openDialog(this.host, 'input');
  }

  private readonly clone = async (event?: Event) => {
    event?.preventDefault();
    if (this.busy) return;
    this.failure = undefined;
    const repository = readField(this.host, this.value);
    if (!repository) return;
    this.busy = true;
    try {
      const project = await this.backend.git.clone(repository, progress => (this.progress = progress));
      // Null: the user gave up in the choice of the folder.
      if (project) return void this.scProjectOpen.emit(project);
    } catch (reason) {
      const { details } = toBackendError(reason);
      this.failure = details.code === 'alreadyExists' ? { text: texts.cloneExists(details.path) } : failureOf(reason);
    }
    this.progress = undefined;
    this.busy = false;
  };

  private readonly close = () => {
    if (!this.busy) this.scClose.emit();
  };

  render() {
    const { busy, failure, progress } = this;
    return (
      <Host>
        <Dialog id="sc-github-clone-title" title={texts.cloneTitle} busy={busy} onClose={this.close}>
          <form onSubmit={this.clone} noValidate>
            <RepositoryField value={this.value} disabled={busy} onValue={value => (this.value = value)} />
            <p>{texts.cloneWhere}</p>
            {/* Said once: the percentage that follows is only seen. */}
            <p class="ds-visually-hidden" role="status">
              {busy && progress ? texts.cloneStarted : ''}
            </p>
            {busy && progress && <p class="sc-github__state">{progressText(progress)}</p>}
            <p class="sc-dialog__error" role="status">
              {failure?.text}
            </p>
            {failure?.help && <Help kind={failure.help} />}
            <div class="sc-dialog__buttons">
              <ds-trigger type="button" mods="stl-2" data-answer="cancel" aria-disabled={busy ? 'true' : undefined} onClick={this.close}>
                {fr.cancel}
              </ds-trigger>
              <ds-trigger type="button" mods="stl-1" data-answer="confirm" aria-disabled={busy ? 'true' : undefined} onClick={this.clone}>
                {texts.clone}
              </ds-trigger>
            </div>
          </form>
        </Dialog>
      </Host>
    );
  }
}
