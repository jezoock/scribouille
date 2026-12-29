import { Component, Element, Host, Listen, Method, Prop, State, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import { errorText } from '../../backend/errors';
import type { EntryPath, Preferences, Project, ProjectId } from '../../backend/generated';
import { loadBackend } from '../../backend/load';
import { fr as texts } from '../../i18n/fr';
import { readPlugins, type Plugin } from '../../plugins';
import { applyPreferences, defaultPreferences } from '../../preferences';
import type { EntryMovedDetail, ErrorDetail, OpenDocumentDetail } from '../../zones';
import { IconButton } from '../icon-button';
import { isMac } from '../keys';
import type { SettingsTab } from '../sc-settings/tabs';
import { fit, limits, loadPanels, maxWidth, narrowBelow, savePanels, sides, type Panels, type Side } from './layout';
import { ariaShortcut, commandOf, shortcutLabel } from './shortcuts';

/** Where Escape already means something: it does not leave the focus mode from there. */
const escapeOwners = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"], [role="listbox"], km-editor';

const panelTexts = {
  left: { name: texts.documents, width: texts.documentsWidth, show: texts.showDocuments, hide: texts.hideDocuments, command: 'documents', id: 'sc-app-documents' },
  right: { name: texts.music, width: texts.musicWidth, show: texts.showMusic, hide: texts.hideMusic, command: 'music', id: 'sc-app-music' },
} as const;

/** A click on a button that leaves the keyboard where it was, in the text. */
const keepFocus = (event: MouseEvent) => event.preventDefault();

/**
 * The window of the application: the welcome screen, or the documents, the text and the music side by side. It owns the project,
 * the look, the panels and the focus mode, and passes what a zone says to another one.
 */
@Component({
  tag: 'sc-app',
  styleUrl: 'sc-app.scss',
})
export class ScApp {
  private documents?: HTMLScDocumentsElement;
  private github?: HTMLScGithubElement;
  private editor?: HTMLScEditorElement;
  private welcome?: HTMLScWelcomeElement;
  private main?: HTMLElement;
  private asides: Partial<Record<Side, HTMLElement>> = {};
  /** What had the keyboard when a panel opened over the text. */
  private returnFocus?: Element | null;
  /** What waits for the page to show the new state, mostly to move the focus. */
  private pending: (() => void)[] = [];
  /** What had the keyboard when the settings opened. */
  private settingsFrom?: Element | null;
  private closing = false;
  private plugins: Plugin[] = [];
  private viewElement?: HTMLElement;
  private unmountView?: () => void;
  private stopListening?: () => void;
  private readonly mac = isMac();

  @Element() host!: HTMLElement;

  /**
   * What gives access to the files, the settings and the LLMs. By default, the one of the page (`loadBackend`); a test gives its own.
   * A component that needs it gets it from its parent in the same property.
   */
  @Prop({ mutable: true }) backend?: Backend;

  @State() project?: Project;
  @State() preferences: Preferences = defaultPreferences;
  @State() panels!: Panels;
  @State() viewport = window.innerWidth;
  /** In a narrow window, the panel that is open over the text. */
  @State() overlay?: Side;
  @State() focusMode = false;
  @State() settingsOpen = false;
  /** The one seen last. */
  @State() settingsTab: SettingsTab = 'appearance';
  @State() current?: EntryPath;
  @State() notice?: string;
  /** What the player says while its panel, where its own messages are, is out of sight. */
  @State() musicNotice?: string;
  @State() announcement = '';
  /** The documents that wait for a choice after a synchronisation. */
  @State() waiting = 0;
  /** The window was displayed once: the player can start. */
  @State() displayed = false;
  /** The view of a plugin that is in the place of the workspace. */
  @State() view?: string;

  async componentWillLoad() {
    this.panels = loadPanels();
    this.backend ??= await loadBackend();
    this.plugins = await readPlugins({
      backend: this.backend,
      project: () => this.project!.id,
      open: path => {
        this.closeView();
        this.openDocument({ path });
      },
    });
    this.stopListening = await this.backend.window.onCloseRequest(() => this.closeWindow());
    let last: ProjectId | null = null;
    try {
      const { preferences, lastProject } = await this.backend.settings.read();
      this.applyPreferences(preferences);
      last = lastProject;
    } catch (reason) {
      this.report({ reason, context: texts.settingsUnread });
    }
    if (last) await this.reopen(last);
  }

  disconnectedCallback() {
    this.stopListening?.();
  }

  componentDidLoad() {
    if (this.project) this.focusTextIfFree();
    // The player reads its state and looks for its files, which may be on a slow disk: neither the window nor the text waits for it.
    setTimeout(() => (this.displayed = true));
  }

  componentWillRender() {
    if (this.project && this.isOpen('right')) this.musicNotice = undefined;
  }

  componentDidRender() {
    this.pending.splice(0).forEach(action => action());
  }

  private get narrow() {
    return this.viewport < narrowBelow;
  }

  private isOpen(side: Side) {
    return !this.focusMode && (this.narrow ? this.overlay === side : this.panels[side].open);
  }

  private async openView(plugin: Plugin, view: string) {
    if (!(await this.save())) return;
    this.view = view;
    this.unmountView = await plugin.mount(view, this.viewElement!);
  }

  private closeView() {
    this.unmountView?.();
    this.unmountView = undefined;
    this.view = undefined;
  }

  /** TRIAL (T26): what the settings will do. */
  @Method()
  async stopPlugins() {
    this.closeView();
    this.plugins.forEach(plugin => plugin.stop());
  }

  private async reopen(id: ProjectId) {
    try {
      this.project = await this.backend!.projects.reopen(id);
    } catch (reason) {
      // The name, when the project is still in the list, says which one is missing.
      const recent = await this.backend!.projects.recent().catch(() => []);
      this.report({ reason, context: texts.reopenFailed(recent.find(project => project.id === id)?.name) });
    }
  }

  private report({ reason, context }: ErrorDetail) {
    this.notice = [context, errorText(reason)].filter(Boolean).join(' ');
  }

  /** A message of the player, for the user who does not see it. One of the application is never replaced by it. */
  private reportMusic(message?: string) {
    const hidden = !this.project || !this.isOpen('right');
    this.musicNotice = message && hidden ? texts.trackFailed(message) : undefined;
  }

  private readonly dismissNotice = () => {
    if (this.notice) this.notice = undefined;
    else this.musicNotice = undefined;
  };

  private readonly applyPreferences = (preferences: Preferences) => {
    this.preferences = preferences;
    applyPreferences(preferences);
  };

  private openSettings(tab = this.settingsTab) {
    if (this.settingsOpen) return;
    this.settingsTab = tab;
    this.settingsFrom = document.activeElement;
    this.settingsOpen = true;
  }

  private closeSettings() {
    const back = this.settingsFrom as HTMLElement | null | undefined;
    this.settingsFrom = undefined;
    this.settingsOpen = false;
    this.pending.push(() => {
      const isThere = !!back?.isConnected && back !== document.body && back.checkVisibility();
      // The text finds its selection again by itself.
      if (this.project && (!isThere || this.isText(back))) this.focusText();
      else (isThere ? back : this.host.querySelector<HTMLElement>('[data-settings]'))?.focus();
    });
  }

  private openProject(project: Project) {
    this.project = project;
    this.notice = undefined;
    this.current = undefined;
    this.overlay = undefined;
    this.waiting = 0;
    this.pending.push(() => this.focusTextIfFree());
  }

  private readonly save = async () => (await this.editor?.save()) ?? true;

  private readonly closeProject = async () => {
    if (this.closing || !this.project) return;
    this.closing = true;
    try {
      if (!(await this.save())) return;
      try {
        await this.backend!.projects.close(this.project.id);
      } catch (reason) {
        this.report({ reason, context: texts.closeFailed });
      }
      this.project = undefined;
      this.current = undefined;
      this.overlay = undefined;
      this.waiting = 0;
      this.pending.push(() => this.welcome?.focusFirst());
    } finally {
      this.closing = false;
    }
  };

  /** The user closes the window, which waits for the answer. When it is not saved, the user is asked. */
  private async closeWindow() {
    const saved = await this.save().catch(() => false);
    await this.backend!.window.close(saved);
  }

  /** The application itself changed an entry or a tag, which `project-changed` does not tell. */
  private projectWritten() {
    void this.github?.refresh?.();
  }

  /** A choice waits and the panel that lists it is out of sight: its button says so. */
  private waitingMark() {
    const out = this.waiting > 0 && !this.isOpen('left');
    return { 'data-waiting': out ? 'true' : undefined, 'aria-description': out ? texts.github.waiting(this.waiting) : undefined };
  }

  private focusText() {
    this.editor?.focusText();
  }

  /** The element is the text of a document. */
  private isText(element?: Element | null) {
    return !!element && !!this.main?.contains(element) && !!element.closest('[contenteditable="true"], textarea');
  }

  private focusTextIfFree() {
    const active = document.activeElement;
    if (!active || active === document.body) this.focusText();
  }

  private toggleButton(side: Side) {
    return this.host.querySelector<HTMLElement>(`[data-panel="${side}"]`);
  }

  private setPanels(panels: Panels) {
    this.panels = panels;
    savePanels(panels);
  }

  private togglePanel(side: Side) {
    const opening = !this.isOpen(side);
    const aside = this.asides[side]!;
    const active = document.activeElement;
    if (!this.narrow) {
      const hadFocus = !opening && aside.contains(active);
      this.setPanels({ ...this.panels, [side]: { ...this.panels[side], open: opening } });
      if (hadFocus) this.pending.push(() => this.toggleButton(side)?.focus());
    } else if (opening) {
      this.returnFocus = active;
      this.overlay = side;
      // It covers the text: the keyboard goes where the eyes are.
      this.pending.push(() => aside.focus());
    } else {
      this.closeOverlay();
    }
  }

  private closeOverlay() {
    const side = this.overlay;
    if (!side) return;
    const active = document.activeElement;
    const hadFocus = !active || active === document.body || this.asides[side]!.contains(active);
    this.overlay = undefined;
    if (!hadFocus) return;
    this.pending.push(() => {
      const back = this.returnFocus as HTMLElement | null | undefined;
      if (back?.isConnected && back !== document.body && !back.closest('[hidden]')) back.focus();
      else this.toggleButton(side)?.focus();
    });
  }

  /** A width the user chose for a panel: the other one keeps the width it has now. */
  private resizePanel(side: Side, width: number) {
    const other: Side = side === 'left' ? 'right' : 'left';
    const kept = this.panels[other].open ? fit(this.panels, this.viewport)[other] : this.panels[other].width;
    this.setPanels({ ...this.panels, [side]: { open: true, width }, [other]: { ...this.panels[other], width: kept } });
  }

  private toggleFocusMode() {
    const active = document.activeElement;
    const inText = this.isText(active);
    this.focusMode = !this.focusMode;
    this.announcement = this.focusMode ? texts.focusModeEntered(shortcutLabel('focusMode', this.mac)) : '';
    // The keyboard stays in the text, or goes back to it: what had it may be hidden now.
    if (!inText) this.pending.push(() => this.focusText());
  }

  private openDocument({ path }: OpenDocumentDetail) {
    this.editor?.openDocument(path);
    if (this.overlay) {
      this.overlay = undefined;
      this.pending.push(() => this.focusText());
    }
  }

  @Listen('resize', { target: 'window' })
  onResize() {
    const wasNarrow = this.narrow;
    const active = document.activeElement;
    this.viewport = window.innerWidth;
    if (this.narrow === wasNarrow) return;
    this.overlay = undefined;
    // What has the keyboard may disappear: a panel that closes, a separator.
    const hidden = sides.some(side => !this.isOpen(side) && this.asides[side]?.contains(active));
    if (hidden || active?.tagName === 'SC-SPLITTER') this.pending.push(() => this.focusText());
  }

  @Listen('keydown', { target: 'window' })
  onKeyDown(event: KeyboardEvent) {
    const command = commandOf(event, this.mac);
    if (!this.project && command !== 'settings') return;
    if (command) {
      event.preventDefault();
      if (event.repeat) return;
      if (command === 'settings') this.openSettings();
      else if (command === 'focusMode') this.toggleFocusMode();
      // In the focus mode there is no panel to show or hide.
      else if (!this.focusMode) this.togglePanel(command === 'documents' ? 'left' : 'right');
      return;
    }
    if (event.key !== 'Escape' || event.defaultPrevented || (event.target as Element | null)?.closest?.(escapeOwners)) return;
    if (this.focusMode) this.toggleFocusMode();
    else this.closeOverlay();
  }

  private renderPanelButton(side: Side) {
    const { name, show, hide, command, id } = panelTexts[side];
    const open = this.isOpen(side);
    return (
      <IconButton
        icon={`panel-${side}`}
        label={name}
        tooltip={`${open ? hide : show} (${shortcutLabel(command, this.mac)})`}
        position={side === 'left' ? 'bottom-left' : 'bottom-right'}
        data-panel={side}
        {...(side === 'left' ? this.waitingMark() : undefined)}
        aria-expanded={String(open)}
        aria-controls={id}
        aria-keyshortcuts={ariaShortcut(command, this.mac)}
        onMouseDown={keepFocus}
        onClick={() => this.togglePanel(side)}
      />
    );
  }

  private renderFocusButton() {
    const label = this.focusMode ? texts.leaveFocusMode : texts.focusMode;
    return (
      <IconButton
        icon={this.focusMode ? 'minimize' : 'maximize'}
        label={label}
        tooltip={`${label} (${shortcutLabel('focusMode', this.mac)})`}
        position="bottom-right"
        aria-keyshortcuts={ariaShortcut('focusMode', this.mac)}
        {...(this.focusMode ? this.waitingMark() : undefined)}
        onMouseDown={keepFocus}
        onClick={() => this.toggleFocusMode()}
      />
    );
  }

  private stepPanel(side: Side, step: number) {
    const width = fit(this.panels, this.viewport)[side] + step;
    this.resizePanel(side, Math.min(Math.max(width, limits[side].min), maxWidth(side, this.panels, this.viewport)));
  }

  private renderSplitter(side: Side, width: number, hidden: boolean) {
    const { width: label, id } = panelTexts[side];
    return (
      <sc-splitter
        key={`splitter-${side}`}
        hidden={hidden}
        side={side}
        label={label}
        controls={id}
        value={width}
        min={limits[side].min}
        max={maxWidth(side, this.panels, this.viewport)}
        collapsed={!this.panels[side].open}
        onScResize={(event: CustomEvent<number>) => this.resizePanel(side, event.detail)}
        onScStep={(event: CustomEvent<number>) => this.stepPanel(side, event.detail)}
        onScToggle={() => this.togglePanel(side)}
      />
    );
  }

  render() {
    const { project, backend, focusMode, narrow } = this;
    const widths = narrow ? { left: this.panels.left.width, right: this.panels.right.width } : fit(this.panels, this.viewport);
    const notice = this.notice ?? this.musicNotice;
    const noSplitter = !project || narrow || focusMode;
    return (
      <Host class={{ 'sc-app': true, '--focus': focusMode, '--narrow': narrow }} style={{ '--sc-app-left-width': `${widths.left}px`, '--sc-app-right-width': `${widths.right}px` }}>
        {!focusMode && (
          <header key="bar" class="sc-app__bar">
            <div class="sc-app__group --start">
              {project && this.renderPanelButton('left')}
              {project && (
                <h1 class="sc-app__project" title={project.location}>
                  {project.name}
                </h1>
              )}
              {project && <IconButton icon="logout" label={texts.closeProject} onClick={this.closeProject} />}
            </div>
            <div class="sc-app__group --end">
              <mp-mini class="sc-app__music" target="#sc-player" labels={texts.player} onMouseDown={keepFocus} />
              <IconButton
                icon="cog"
                label={texts.settings.title}
                tooltip={`${texts.settings.title} (${shortcutLabel('settings', this.mac)})`}
                position="bottom-right"
                data-settings=""
                aria-haspopup="dialog"
                aria-keyshortcuts={ariaShortcut('settings', this.mac)}
                onMouseDown={keepFocus}
                onClick={() => this.openSettings()}
              />
              {project &&
                this.plugins.flatMap(plugin =>
                  (plugin.manifest.views ?? []).map(({ id, name }) => (
                    <button type="button" data-view={id} onClick={() => (this.view ? this.closeView() : this.openView(plugin, id))}>
                      {name}
                    </button>
                  )),
                )}
              {project && this.renderFocusButton()}
              {project && this.renderPanelButton('right')}
            </div>
          </header>
        )}
        {focusMode && (
          <div key="exit" class="sc-app__exit">
            {this.renderFocusButton()}
          </div>
        )}
        <ds-alert
          key="notice"
          class="sc-app__notice"
          type="error"
          live={this.notice ? 'assertive' : 'polite'}
          dismissible
          hidden={!notice}
          labels={{ error: texts.errorPrefix, dismiss: texts.dismiss }}
          onAlertDismissed={this.dismissNotice}
        >
          <p>{notice}</p>
        </ds-alert>
        {!project && (
          <main key="welcome" class="sc-app__welcome">
            <sc-welcome
              ref={element => (this.welcome = element)}
              backend={backend!}
              onScProjectOpen={(event: CustomEvent<Project>) => this.openProject(event.detail)}
              onScError={(event: CustomEvent<ErrorDetail>) => this.report(event.detail)}
            />
          </main>
        )}
        {/* Always there, with the same children in the same places: an element that is moved loses the focus, and what plays in the
            right panel would stop. */}
        <div key="workspace" class="sc-app__workspace" hidden={!project || !!this.view}>
          <aside
            key="left"
            id={panelTexts.left.id}
            class="sc-app__side --left"
            aria-label={texts.documents}
            tabindex="-1"
            hidden={!this.isOpen('left')}
            ref={element => (this.asides.left = element)}
          >
            {project && (
              <sc-documents
                key={project.id}
                ref={element => (this.documents = element)}
                backend={backend!}
                project={project}
                current={this.current}
                save={this.save}
                onScOpenDocument={(event: CustomEvent<OpenDocumentDetail>) => this.openDocument(event.detail)}
                onScEntryMoved={(event: CustomEvent<EntryMovedDetail>) => this.editor?.entryMoved(event.detail.from, event.detail.to)}
                onScProjectWritten={() => this.projectWritten()}
                onScError={(event: CustomEvent<ErrorDetail>) => this.report(event.detail)}
              />
            )}
            {project && (
              <sc-github
                key={`github-${project.id}`}
                ref={element => (this.github = element)}
                backend={backend!}
                project={project}
                save={this.save}
                onScAnnounce={(event: CustomEvent<string>) => (this.announcement = event.detail)}
                onScChoicesWaiting={(event: CustomEvent<number>) => (this.waiting = event.detail)}
                onScEntryCreated={() => this.documents?.readAgain()}
              />
            )}
          </aside>
          {this.renderSplitter('left', widths.left, noSplitter)}
          {/* The keyboard going to the text closes a panel that covers it. */}
          <main key="main" class="sc-app__page" ref={element => (this.main = element)} onFocusin={() => (this.overlay = undefined)}>
            {project && (
              <sc-editor
                key={project.id}
                ref={element => (this.editor = element)}
                backend={backend!}
                project={project}
                focusMode={focusMode}
                onScCurrentDocument={(event: CustomEvent<EntryPath | null>) => (this.current = event.detail ?? undefined)}
                onScEntryCreated={() => {
                  this.documents?.readAgain();
                  this.projectWritten();
                }}
                onScError={(event: CustomEvent<ErrorDetail>) => this.report(event.detail)}
              />
            )}
          </main>
          {this.renderSplitter('right', widths.right, noSplitter)}
          <aside
            key="right"
            id={panelTexts.right.id}
            class="sc-app__side --right"
            aria-label={texts.music}
            tabindex="-1"
            hidden={!this.isOpen('right')}
            ref={element => (this.asides.right = element)}
          >
            {this.displayed && (
              <sc-music onScMusicFailed={(event: CustomEvent<string | undefined>) => this.reportMusic(event.detail)} onScMusicSettings={() => this.openSettings('sound')} />
            )}
          </aside>
          {narrow && this.overlay && !focusMode && <div key="scrim" class="sc-app__scrim" onClick={() => this.closeOverlay()} />}
        </div>
        {/* Filled by the plugin: Stencil never renders anything in it. */}
        <div key="view" class="sc-app__view" hidden={!project || !this.view} ref={element => (this.viewElement = element)} />
        {this.settingsOpen && (
          <sc-settings
            key="settings"
            backend={backend!}
            project={project}
            preferences={this.preferences}
            apply={this.applyPreferences}
            tab={this.settingsTab}
            onScSettingsTab={(event: CustomEvent<SettingsTab>) => (this.settingsTab = event.detail)}
            onScSettingsClose={() => this.closeSettings()}
            onScProjectLinked={() => this.github?.linked?.()}
          />
        )}
        <p key="status" class="ds-visually-hidden" role="status">
          {this.announcement}
        </p>
      </Host>
    );
  }
}
