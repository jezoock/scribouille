import { Component, Element, Event, EventEmitter, Host, Method, Prop, State, h } from '@stencil/core';
import type { GitStatus } from '../../src/backend/generated';
import type { PluginApi } from '../../src/plugins/api';
import { fr } from './fr';
import { Help } from './help';
import { repositoryName, stateText } from './words';

const texts = fr.settings;

/** The section of the settings: the repository of the open project, and how this computer connects to GitHub. */
@Component({
  tag: 'github-settings',
  styleUrls: ['dialog.scss', 'github-settings.scss'],
})
export class GithubSettings {
  private toFocus = false;

  @Element() host!: HTMLElement;

  @Prop() api!: PluginApi;

  @State() status?: GitStatus;
  /** Why the state could not be read. */
  @State() unreadable?: unknown;
  /** The form of the link is open. */
  @State() linking = false;
  @State() announcement = '';

  /** The project was linked to a repository. */
  @Event({ bubbles: false }) githubLinked!: EventEmitter<void>;

  componentWillLoad() {
    // Not waited for: the section is there at once.
    void this.read();
  }

  componentDidRender() {
    if (!this.toFocus) return;
    this.toFocus = false;
    this.host.querySelector<HTMLElement>('[data-action="link"]')?.focus();
  }

  /** Without the network. */
  @Method()
  async read() {
    const { project, native } = this.api;
    if (!project) return;
    try {
      this.status = await native.git!.status(project.id);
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
    this.announcement = fr.linked(repository);
    this.githubLinked.emit();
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
    const { api, status, unreadable, repository } = this;
    const { project, errorText } = api;
    if (!project) return <p key="closed">{texts.noProject}</p>;
    if (unreadable) return <p key="unreadable">{errorText(unreadable)}</p>;
    if (!status) return null;
    if (status.kind === 'unavailable') {
      return <p key="unavailable">{errorText(status.outdated ? { code: 'gitTooOld', version: status.outdated } : { code: 'gitUnavailable' })}</p>;
    }
    if (status.kind === 'repository' && repository) {
      return [
        <dl key="linked" class="github-settings__state">
          <dt>{fr.field}</dt>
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
    return [<p key="unlinked">{isForeign ? fr.foreign : texts.notLinked(project.name)}</p>, this.renderLinkButton(texts.link)];
  }

  private renderLink() {
    const { status, repository } = this;
    return (
      <github-link
        key="form"
        api={this.api}
        project={this.api.project!}
        current={repository ?? ''}
        foreign={status?.kind === 'repository' && !!status.remote && !repository}
        waiting={status?.kind === 'repository' && status.conflicts.length > 0}
        offerSync={false}
        onGithubClose={this.closeLink}
      ></github-link>
    );
  }

  render() {
    const { status } = this;
    return (
      <Host>
        <section class="sc-settings__section">
          <h3>{fr.region}</h3>
          {this.renderRepository()}
        </section>
        <section class="sc-settings__section">
          <h3>{texts.connection}</h3>
          {status?.kind === 'unavailable' ? <Help kind="install" /> : <Help kind="signedOut" Title="h4" calm />}
        </section>
        {this.linking && this.renderLink()}
        <p class="ds-visually-hidden" role="status">
          {this.announcement}
        </p>
      </Host>
    );
  }
}
