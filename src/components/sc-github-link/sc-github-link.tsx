import { Component, Element, Event, EventEmitter, Host, Prop, State, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import { errorText } from '../../backend/errors';
import type { Project } from '../../backend/generated';
import { fr } from '../../i18n/fr';
import { Dialog, openDialog } from '../dialog';
import { RepositoryField, readField } from '../sc-github/repository-field';

const texts = fr.github;

/** The dialog that links the project to a repository, then offers the first synchronisation, which it does not start itself. */
@Component({
  tag: 'sc-github-link',
  styleUrls: ['../dialog.scss', '../sc-github/dialog.scss'],
})
export class ScGithubLink {
  @Element() host!: HTMLElement;

  @Prop() backend!: Backend;
  @Prop() project!: Project;
  /** The repository the project is linked to, or ''. */
  @Prop() current = '';
  /** It is linked to a repository that is not on GitHub. */
  @Prop() foreign = false;
  /** Asks, once linked, whether to synchronise now. Without it, the dialog is then over. */
  @Prop() offerSync = true;
  /** Documents wait for a choice, which another repository would not ask. */
  @Prop() waiting = false;

  @State() value = '';
  @State() busy = false;
  @State() error?: string;
  /** The repository it is now linked to. */
  @State() linked?: string;

  /** The dialog is over. The detail: whether the user asks for the synchronisation now. */
  @Event() scClose!: EventEmitter<boolean>;

  componentWillLoad() {
    this.value = this.current;
  }

  componentDidLoad() {
    void openDialog(this.host, 'input');
  }

  componentDidUpdate() {
    if (this.linked && !this.host.querySelector('dialog')?.contains(document.activeElement)) void openDialog(this.host, '[data-answer="confirm"]');
  }

  private readonly link = async (event?: Event) => {
    event?.preventDefault();
    if (this.busy) return;
    this.error = undefined;
    const repository = readField(this.host, this.value);
    if (!repository) return;
    this.busy = true;
    try {
      // False: the user gave up in the question of the system.
      if (await this.backend.git.link(this.project.id, repository)) {
        if (this.offerSync) this.linked = repository;
        else this.scClose.emit(false);
      }
    } catch (reason) {
      this.error = errorText(reason);
    }
    this.busy = false;
  };

  private readonly close = () => this.scClose.emit(false);

  private renderForm() {
    return (
      <form onSubmit={this.link} noValidate>
        {this.foreign && <p>{texts.foreign}</p>}
        <RepositoryField value={this.value} disabled={this.busy} onValue={value => (this.value = value)} />
        <p>
          {texts.everythingSent} <strong>{texts.publicRepository}</strong>
        </p>
        <p>{texts.mustExist}</p>
        {this.waiting && <p>{texts.choicesDropped}</p>}
        <details class="sc-github__help">
          <summary>{texts.createSummary}</summary>
          <ol class="sc-github__steps">
            {texts.createSteps.map(step => (
              <li>{step}</li>
            ))}
          </ol>
        </details>
        <p class="sc-dialog__error" role="status">
          {this.error}
        </p>
        <div class="sc-dialog__buttons">
          <ds-trigger type="button" mods="stl-2" data-answer="cancel" onClick={this.close}>
            {fr.cancel}
          </ds-trigger>
          <ds-trigger type="button" mods="stl-1" data-answer="confirm" onClick={this.link}>
            {texts.link}
          </ds-trigger>
        </div>
      </form>
    );
  }

  private renderLinked(repository: string) {
    return (
      <div>
        <p role="status">{texts.linked(repository)}</p>
        <p>{texts.firstSync}</p>
        <div class="sc-dialog__buttons">
          <ds-trigger type="button" mods="stl-2" data-answer="cancel" onClick={this.close}>
            {texts.later}
          </ds-trigger>
          <ds-trigger type="button" mods="stl-1" data-answer="confirm" onClick={() => this.scClose.emit(true)}>
            {texts.sync}
          </ds-trigger>
        </div>
      </div>
    );
  }

  render() {
    return (
      <Host>
        <Dialog
          id="sc-github-link-title"
          title={this.current ? texts.change : texts.linkTitle}
          busy={this.busy}
          // Linked already: closing is "later".
          onClose={this.close}
        >
          {this.linked ? this.renderLinked(this.linked) : this.renderForm()}
        </Dialog>
      </Host>
    );
  }
}
