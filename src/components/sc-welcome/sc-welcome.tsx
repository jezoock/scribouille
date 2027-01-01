import { Component, Element, Event, EventEmitter, Host, Method, Prop, State, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import type { Project } from '../../backend/generated';
import { fr as texts } from '../../i18n/fr';
import type { Point } from '../../plugins/host';
import type { ErrorDetail } from '../../zones';
import { NewProject, enterProject, failedContext, recentProjects, type ProjectChoice } from '../projects';

/** What is shown without an open project: open a folder, create a project, take up a recent one, or what the plugins offer. */
@Component({
  tag: 'sc-welcome',
  styleUrl: 'sc-welcome.scss',
})
export class ScWelcome {
  private busy = false;
  /** The action that was just closed: its button takes the keyboard back. */
  private closed?: Point<'welcome'>;

  @Element() host!: HTMLElement;

  @Prop() backend!: Backend;
  /** What the plugins offer. */
  @Prop() actions: Point<'welcome'>[] = [];

  @State() recent: Project[] = [];
  /** The action of a plugin that is open. */
  @State() action?: Point<'welcome'>;

  @Event() scProjectOpen!: EventEmitter<Project>;
  @Event() scError!: EventEmitter<ErrorDetail>;

  async componentWillLoad() {
    this.recent = await recentProjects(this.backend, detail => this.scError.emit(detail));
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
  private async enter(choice: ProjectChoice) {
    if (this.busy) return;
    this.busy = true;
    try {
      const project = await enterProject(this.backend, choice);
      if (project) this.scProjectOpen.emit(project);
    } catch (reason) {
      this.scError.emit({ reason, context: failedContext(choice) });
    } finally {
      this.busy = false;
    }
  }

  private closeAction(action: Point<'welcome'>) {
    this.closed = action;
    this.action = undefined;
  }

  componentDidRender() {
    console.log('R', this.closed, !!this.action);
    // A dialog that is still in the page keeps the keyboard.
    if (this.action || !this.closed) return;
    this.host.querySelector<HTMLElement>(`[data-welcome="${this.closed.key}"]`)?.focus();
    this.closed = undefined;
  }

  render() {
    const { action } = this;
    return (
      <Host>
        <div class="sc-welcome__body">
          <h1 class="sc-welcome__name">{texts.appName}</h1>
          <p class="sc-welcome__lead">{texts.welcomeLead}</p>

          <ds-trigger type="button" mods="stl-1" onClick={() => this.enter({ kind: 'open' })}>
            {texts.openFolder}
          </ds-trigger>
          {this.actions.map(point => (
            <ds-trigger key={point.key} type="button" mods="stl-2" data-welcome={point.key} onClick={() => (this.action = point)}>
              {point.label}
            </ds-trigger>
          ))}
          {action && (
            <sc-plugin-zone
              key={`open-${action.key}`}
              point={action}
              onScActionProject={(event: CustomEvent<Project>) => this.scProjectOpen.emit(event.detail)}
              onScActionClose={() => this.closeAction(action)}
              onScZoneFailed={() => this.closeAction(action)}
            />
          )}

          <NewProject class="sc-welcome__create" onCreate={name => this.enter({ kind: 'create', name })} />

          <h2 class="sc-welcome__title" id="sc-welcome-recent">
            {texts.recentProjects}
          </h2>
          {this.recent.length === 0 ? (
            <p class="sc-welcome__none">{texts.noRecentProject}</p>
          ) : (
            <ul class="sc-welcome__recent" aria-labelledby="sc-welcome-recent">
              {this.recent.map(project => (
                <li key={project.id}>
                  <button type="button" class="sc-welcome__project" onClick={() => this.enter({ kind: 'reopen', project })}>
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
