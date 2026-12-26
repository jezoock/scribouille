import { Component, Element, Event, EventEmitter, Host, Prop, State, Watch, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import { errorText } from '../../backend/errors';
import type { GitStatus, Project } from '../../backend/generated';
import { fr } from '../../i18n/fr';
import { Help } from '../sc-github/help';
import { repositoryName, stateText } from '../sc-github/words';

const texts = fr.settings.data;

/** The settings of the data: where the texts are, the repository of the open project, and how this computer connects to GitHub. */
@Component({
  tag: 'sc-settings-data',
  styleUrls: ['../sc-github/dialog.scss', 'sc-settings-data.scss'],
})
export class ScSettingsData {
  private toFocus = false;

  @Element() host!: HTMLElement;

  @Prop() backend!: Backend;
  @Prop() project?: Project;
  /** Its state is read again each time. */
  @Prop() shown = false;

  @State() status?: GitStatus;
  /** Why the state could not be read. */
  @State() unreadable?: unknown;
  /** The form of the link is open. */
  @State() linking = false;
  @State() announcement = '';

  /** The project was linked to a repository. */
  @Event({ bubbles: false }) scLinked!: EventEmitter<void>;

  componentWillLoad() {
    // Not waited for: the section is there at once.
    void this.read();
  }

  @Watch('shown')
  onShown(shown: boolean) {
    if (shown) void this.read();
  }

  componentDidRender() {
    if (!this.toFocus) return;
    this.toFocus = false;
    this.host.querySelector<HTMLElement>('[data-action="link"]')?.focus();
  }

  /** Without the network. */
  private async read() {
    if (!this.project) return;
    try {
      this.status = await this.backend.git.status(this.project.id);
      this.unreadable = undefined;
    } catch (reason) {
      this.status = undefined;
      this.unreadable = reason;
    }
  }

  private get repository() {
    return this.status?.kind === 'repository' ? repositoryName(this.status.remote) : undefined;
  }

  private readonly closeLink = async () => {
    const before = this.repository;
    this.host.querySelector('dialog')?.close?.();
    this.linking = false;
    this.toFocus = true;
    await this.read();
    const { repository } = this;
    if (!repository || repository === before) return;
    this.announcement = fr.github.linked(repository);
    this.scLinked.emit();
  };

  private renderLinkButton(label: string) {
    return (
      <ds-trigger
        key="link"
        type="button"
        mods="stl-3"
        data-action="link"
        onClick={() => {
          this.announcement = '';
          this.linking = true;
        }}
      >
        {label}
      </ds-trigger>
    );
  }

  private renderRepository() {
    const { project, status, unreadable, repository } = this;
    if (!project) return <p key="closed">{texts.noProject}</p>;
    if (unreadable) return <p key="unreadable">{errorText(unreadable)}</p>;
    if (!status) return null;
    if (status.kind === 'unavailable') {
      return <p key="unavailable">{errorText(status.outdated ? { code: 'gitTooOld', version: status.outdated } : { code: 'gitUnavailable' })}</p>;
    }
    if (status.kind === 'repository' && repository) {
      return [
        <dl key="linked" class="sc-settings-data__state">
          <dt>{fr.github.field}</dt>
          <dd>{repository}</dd>
          <dt>{texts.state}</dt>
          <dd>{stateText(status, false)}</dd>
        </dl>,
        <p key="sync" class="sc-settings__note">
          {texts.whereToSync}
        </p>,
        this.renderLinkButton(texts.changeRepository),
      ];
    }
    const isForeign = status.kind === 'repository' && !!status.remote;
    return [<p key="unlinked">{isForeign ? fr.github.foreign : texts.notLinked(project.name)}</p>, this.renderLinkButton(texts.link)];
  }

  private renderLink(project: Project) {
    const { status, repository } = this;
    return (
      <sc-github-link
        key="form"
        backend={this.backend}
        project={project}
        current={repository ?? ''}
        foreign={status?.kind === 'repository' && !!status.remote && !repository}
        waiting={status?.kind === 'repository' && status.conflicts.length > 0}
        offerSync={false}
        onScClose={this.closeLink}
      ></sc-github-link>
    );
  }

  render() {
    const { project, status } = this;
    return (
      <Host>
        <section class="sc-settings__section">
          <h3>{texts.files}</h3>
          <p>{texts.whereTheyAre}</p>
        </section>
        <section class="sc-settings__section">
          <h3>{fr.github.region}</h3>
          {this.renderRepository()}
        </section>
        <section class="sc-settings__section">
          <h3>{texts.connection}</h3>
          {status?.kind === 'unavailable' ? <Help kind="install" /> : <Help kind="signedOut" Title="h4" calm />}
        </section>
        {this.linking && project && this.renderLink(project)}
        <p class="ds-visually-hidden" role="status">
          {this.announcement}
        </p>
      </Host>
    );
  }
}
