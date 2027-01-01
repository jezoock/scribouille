import { Component, Element, Event, EventEmitter, Host, Prop, State, h } from '@stencil/core';
import type { Project, SyncProgress } from '../../src/backend/generated';
import { Dialog, openDialog } from '../../src/components/dialog';
import type { PluginApi } from '../../src/plugins/api';
import { fr as texts } from './fr';
import { Help } from './help';
import { RepositoryField, readField } from './repository-field';
import { errorOf, failureOf, progressText, type Failure } from './words';

/** The dialog of the welcome screen that gets a project from GitHub, in a new folder, and opens it. */
@Component({
  tag: 'github-clone',
  styleUrls: ['../../src/components/dialog.scss', 'dialog.scss'],
})
export class GithubClone {
  @Element() host!: HTMLElement;

  @Prop() api!: PluginApi;

  @State() value = '';
  @State() progress?: SyncProgress;
  @State() busy = false;
  @State() failure?: Failure;

  @Event() githubClose!: EventEmitter<void>;
  @Event() githubProject!: EventEmitter<Project>;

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
      const project = await this.api.native.git!.clone(repository, progress => (this.progress = progress));
      // Null: the user gave up in the choice of the folder.
      if (project) return void this.githubProject.emit(project);
    } catch (reason) {
      const error = errorOf(reason);
      this.failure = error?.code === 'alreadyExists' ? { text: texts.cloneExists(error.path) } : failureOf(reason, this.api.errorText);
    }
    this.progress = undefined;
    this.busy = false;
  };

  private readonly close = () => {
    if (!this.busy) this.githubClose.emit();
  };

  render() {
    const { busy, failure, progress } = this;
    return (
      <Host>
        <Dialog id="github-clone-title" title={texts.cloneTitle} busy={busy} onClose={this.close}>
          <form onSubmit={this.clone} noValidate>
            <RepositoryField value={this.value} disabled={busy} onValue={value => (this.value = value)} />
            <p>{texts.cloneWhere}</p>
            {/* Said once: the percentage that follows is only seen. */}
            <p class="ds-visually-hidden" role="status">
              {busy && progress ? texts.cloneStarted : ''}
            </p>
            {busy && progress && <p class="github__state">{progressText(progress)}</p>}
            <p class="sc-dialog__error" role="status">
              {failure?.text}
            </p>
            {failure?.help && <Help kind={failure.help} />}
            <div class="sc-dialog__buttons">
              <ds-trigger type="button" mods="stl-2" data-answer="cancel" aria-disabled={busy ? 'true' : undefined} onClick={this.close}>
                {texts.cancel}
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
