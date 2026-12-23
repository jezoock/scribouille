import { Component, Element, Event, EventEmitter, Host, Method, Prop, State, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import type { Project } from '../../backend/generated';
import { fr as texts } from '../../i18n/fr';
import type { ErrorDetail } from '../../zones';

/** What is shown without an open project: open a folder, get one from GitHub, create a project, or take up a recent one. */
@Component({
  tag: 'sc-welcome',
  styleUrl: 'sc-welcome.scss',
})
export class ScWelcome {
  private busy = false;

  @Element() host!: HTMLElement;

  @Prop() backend!: Backend;

  @State() recent: Project[] = [];
  @State() name = '';
  @State() cloning = false;

  @Event() scProjectOpen!: EventEmitter<Project>;
  @Event() scError!: EventEmitter<ErrorDetail>;

  async componentWillLoad() {
    try {
      this.recent = await this.backend.projects.recent();
    } catch (reason) {
      this.scError.emit({ reason, context: texts.recentUnread });
    }
  }

  /** Puts the keyboard on the first action. */
  @Method()
  async focusFirst() {
    const action = this.host.querySelector('ds-trigger');
    // It takes the focus once rendered.
    await action?.componentOnReady?.();
    action?.focus();
  }

  /** One project at a time: a second action waits for the first, and its native dialog. */
  private async run(action: () => Promise<Project | null>, context?: string) {
    if (this.busy) return;
    this.busy = true;
    try {
      const project = await action();
      if (project) this.scProjectOpen.emit(project);
    } catch (reason) {
      this.scError.emit({ reason, context });
    } finally {
      this.busy = false;
    }
  }

  private readonly open = () => this.run(() => this.backend.projects.open());

  private readonly reopen = ({ id, name }: Project) => this.run(() => this.backend.projects.reopen(id), texts.reopenFailed(name));

  private closeClone() {
    this.host.querySelector('dialog')?.close?.();
    this.cloning = false;
    this.host.querySelector<HTMLElement>('[data-action="clone"]')?.focus();
  }

  private readonly create = () => {
    const name = this.name.trim();
    if (!name) {
      const input = this.host.querySelector('input');
      input?.setCustomValidity?.(texts.projectNameMissing);
      input?.reportValidity?.();
      return;
    }
    return this.run(() => this.backend.projects.create(name));
  };

  private readonly onSubmit = (event: Event) => {
    event.preventDefault();
    this.create();
  };

  private readonly onInput = (event: Event) => {
    const input = event.target as HTMLInputElement;
    input.setCustomValidity?.('');
    this.name = input.value;
  };

  render() {
    return (
      <Host>
        <div class="sc-welcome__body">
          <h1 class="sc-welcome__name">{texts.appName}</h1>
          <p class="sc-welcome__lead">{texts.welcomeLead}</p>

          <ds-trigger type="button" mods="stl-1" onClick={this.open}>
            {texts.openFolder}
          </ds-trigger>
          <ds-trigger type="button" mods="stl-2" data-action="clone" onClick={() => (this.cloning = true)}>
            {texts.github.cloneOffer}
          </ds-trigger>
          {/* The project it opens is told to the window like the others: its event goes up through this component. */}
          {this.cloning && <sc-github-clone backend={this.backend} onScClose={() => this.closeClone()}></sc-github-clone>}

          <form class="sc-welcome__create" onSubmit={this.onSubmit} noValidate>
            <ds-field label={texts.newProject} hint={texts.newProjectHint}>
              <input type="text" name="name" autocomplete="off" spellcheck="false" value={this.name} onInput={this.onInput} />
            </ds-field>
            <ds-trigger type="button" mods="stl-2" onClick={this.create}>
              {texts.createProject}
            </ds-trigger>
          </form>

          <h2 class="sc-welcome__title" id="sc-welcome-recent">
            {texts.recentProjects}
          </h2>
          {this.recent.length === 0 ? (
            <p class="sc-welcome__none">{texts.noRecentProject}</p>
          ) : (
            <ul class="sc-welcome__recent" aria-labelledby="sc-welcome-recent">
              {this.recent.map(project => (
                <li key={project.id}>
                  <button type="button" class="sc-welcome__project" onClick={() => this.reopen(project)}>
                    <span class="sc-welcome__project-name">{project.name}</span>
                    <span class="sc-welcome__location">{project.location}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Host>
    );
  }
}
