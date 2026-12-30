import { Component, Element, Event, EventEmitter, Host, Listen, Prop, State, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import type { Project, ProjectId } from '../../backend/generated';
import { fr as texts } from '../../i18n/fr';
import type { ErrorDetail } from '../../zones';
import { Dialog, openDialog } from '../dialog';
import { untilSeen } from '../keyboard';
import { NewProject, recentProjects, type ProjectChoice } from '../projects';
import { matching } from './matching';

/** What the user can do from the chooser. */
export type ChooserChoice = ProjectChoice | { kind: 'close' };

/** The space left around the chooser, in pixels. */
const margin = 4;

interface Option {
  id: string;
  label: string;
  /** Where the project is. */
  location?: string;
  pick: () => void;
}

/**
 * The chooser of the projects, to go to another one without closing the open one: a combobox (WAI-ARIA) in a modal dialog. Typing
 * filters the recent projects, the arrows and Enter choose, Escape closes. It only says what the user chose; `sc-app` does it, and
 * removes it when it is done.
 */
@Component({
  tag: 'sc-projects',
  styleUrls: ['../dialog.scss', 'sc-projects.scss'],
})
export class ScProjects {
  @Element() host!: HTMLElement;

  @Prop() backend!: Backend;
  /** The open project, which is not listed. */
  @Prop() current!: ProjectId;
  /** What it opens under. Without one, it is at the top of the window. */
  @Prop() anchor?: HTMLElement;
  /** Does what the user chose: it stays busy until this is over. */
  @Prop() choose!: (choice: ChooserChoice) => Promise<void>;

  /** Undefined until they are read. */
  @State() recent?: Project[];
  @State() query = '';
  /** The option the user went to. Without one, the first that matches. */
  @State() moved?: string;
  /** The name of a new project is asked. */
  @State() creating = false;
  @State() busy = false;

  @Event() scProjectsClose!: EventEmitter<void>;
  @Event() scError!: EventEmitter<ErrorDetail>;

  /** The page shows another step: where the keyboard goes. */
  private next?: string;

  componentWillLoad() {
    // Not waited for: what is typed meanwhile must not go to the text behind.
    void recentProjects(this.backend, detail => this.scError.emit(detail)).then(recent => (this.recent = recent.filter(({ id }) => id !== this.current)));
  }

  componentDidLoad() {
    this.place();
    void openDialog(this.host, '.sc-projects__search');
  }

  componentDidRender() {
    this.place();
    this.host.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
    const { next } = this;
    this.next = undefined;
    if (next) void untilSeen(() => this.host.querySelector(next)).then(() => this.host.querySelector<HTMLElement>(next)?.focus());
  }

  @Listen('resize', { target: 'window' })
  place() {
    const dialog = this.host.querySelector('dialog');
    if (!dialog?.style) return;
    const box = this.anchor?.isConnected && this.anchor.checkVisibility?.() ? this.anchor.getBoundingClientRect() : undefined;
    const top = box && box.bottom + margin;
    dialog.style.margin = box ? '0' : '';
    dialog.style.left = box ? `${Math.max(margin, Math.min(box.left, window.innerWidth - dialog.offsetWidth - margin))}px` : '';
    dialog.style.top = box ? `${top}px` : '';
    dialog.style.maxHeight = box ? `calc(100vh - ${top! + margin}px)` : '';
  }

  private async pick(choice: ChooserChoice) {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.choose(choice);
    } finally {
      this.busy = false;
    }
  }

  private step(creating: boolean) {
    this.creating = creating;
    this.next = creating ? 'input[name="name"]' : '.sc-projects__search';
  }

  private get projects(): Option[] {
    return matching(this.recent ?? [], this.query).map(project => ({
      id: `sc-projects-${project.id}`,
      label: project.name,
      location: project.location,
      pick: () => void this.pick({ kind: 'reopen', project }),
    }));
  }

  private get actions(): Option[] {
    return [
      { id: 'sc-projects-open', label: texts.openFolder, pick: () => void this.pick({ kind: 'open' }) },
      { id: 'sc-projects-create', label: texts.projects.create, pick: () => this.step(true) },
      { id: 'sc-projects-close', label: texts.closeProject, pick: () => void this.pick({ kind: 'close' }) },
    ];
  }

  /** The option Enter takes. None when the list is not read, or nothing has the name typed: Enter then does nothing. */
  private activeOf(projects: Option[], actions: Option[]) {
    if (this.moved) return this.moved;
    if (!this.recent) return undefined;
    return projects[0]?.id ?? (this.query.trim() ? undefined : actions[0].id);
  }

  private readonly onInput = (event: Event) => {
    this.query = (event.target as HTMLInputElement).value;
    this.moved = undefined;
  };

  private readonly onKeyDown = (event: KeyboardEvent) => {
    const { projects, actions } = this;
    const options = [...projects, ...actions];
    const at = options.findIndex(({ id }) => id === this.activeOf(projects, actions));
    const move = (index: number) => (this.moved = options[(index + options.length) % options.length].id);
    if (event.key === 'ArrowDown') move(at + 1);
    else if (event.key === 'ArrowUp') move(at < 0 ? -1 : at - 1);
    else if (event.key === 'Enter') options[at]?.pick();
    // Nothing else of the dialog takes the keyboard.
    else if (event.key !== 'Tab') return;
    event.preventDefault();
  };

  private renderOption({ id, label, location, pick }: Option, active?: string) {
    return (
      <div key={id} id={id} class="sc-projects__option" role="option" aria-selected={String(id === active)} onClick={pick} onPointerMove={() => (this.moved = id)}>
        <span class="sc-projects__name">{label}</span>
        {location && <span class="sc-projects__location">{location}</span>}
      </div>
    );
  }

  private renderList() {
    const { projects, actions } = this;
    const active = this.activeOf(projects, actions);
    return [
      <input
        key="search"
        type="text"
        class="sc-projects__search"
        role="combobox"
        aria-label={texts.projects.search}
        aria-expanded="true"
        aria-controls="sc-projects-list"
        aria-activedescendant={active}
        aria-autocomplete="list"
        autocomplete="off"
        spellcheck="false"
        placeholder={texts.projects.search}
        value={this.query}
        onInput={this.onInput}
        onKeyDown={this.onKeyDown}
      />,
      // The keyboard stays in the field.
      <div key="list" id="sc-projects-list" role="listbox" aria-label={texts.projects.list} onMouseDown={(event: MouseEvent) => event.preventDefault()}>
        {projects.length > 0 && (
          <div key="recent" class="sc-projects__group --recent" role="group" aria-label={texts.recentProjects}>
            {projects.map(option => this.renderOption(option, active))}
          </div>
        )}
        <div key="actions" class="sc-projects__group" role="group" aria-label={texts.projects.others}>
          {actions.map(option => this.renderOption(option, active))}
        </div>
      </div>,
      <p key="none" class="sc-projects__none" role="status">
        {this.recent && this.query.trim() && !projects.length ? texts.projects.none : ''}
      </p>,
    ];
  }

  private renderForm() {
    return (
      <NewProject class="sc-projects__create" onCreate={name => void this.pick({ kind: 'create', name })}>
        <ds-trigger type="button" mods="stl-2" data-answer="cancel" onClick={() => this.step(false)}>
          {texts.projects.back}
        </ds-trigger>
      </NewProject>
    );
  }

  render() {
    return (
      <Host class={{ '--creating': this.creating }}>
        <Dialog id="sc-projects-title" title={this.creating ? texts.projects.createTitle : texts.projects.title} busy={this.busy} onClose={() => this.scProjectsClose.emit()}>
          {this.creating ? this.renderForm() : this.renderList()}
        </Dialog>
      </Host>
    );
  }
}
