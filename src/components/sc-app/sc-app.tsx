import { Component, Element, Host, Listen, Prop, State, forceUpdate, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import { BackendError, errorText } from '../../backend/errors';
import type { EntryPath, Preferences, Project, ProjectId } from '../../backend/generated';
import { loadBackend } from '../../backend/load';
import { DocumentStore } from '../../documents/document-store';
import { fr as texts } from '../../i18n/fr';
import type { Question, Stop } from '../../plugins/api';
import type { HostOptions, PluginHost, PluginLoader, Point } from '../../plugins/host';
import { beginStart, endStart, startsWithin } from '../../plugins/start';
import { applyPreferences, defaultPreferences } from '../../preferences';
import type { EntryMovedDetail, ErrorDetail, OpenDocumentDetail } from '../../zones';
import { IconButton } from '../icon-button';
import { ariaKeys, isMac, keyLabel } from '../keys';
import { enterProject, failedContext, type ProjectChoice } from '../projects';
import type { ChooserChoice } from '../sc-projects/sc-projects';
import type { SettingsTab } from '../sc-settings/tabs';
import { hasNews, keepNews, type ChangePlugins } from '../sc-settings-plugins/change';
import { fit, limits, loadPanels, loadView, maxWidth, narrowBelow, savePanels, saveView, sides, type Panels, type Side } from './layout';
import { PanelTabs, panelId, tabId } from './panel-tabs';
import { ariaShortcut, commandOf, shortcutLabel } from './shortcuts';

/** Where Escape already means something: it does not leave the focus mode from there. */
const escapeOwners = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"], [role="listbox"], km-editor';

const panelTexts = {
  left: { name: texts.documents, width: texts.documentsWidth, show: texts.showDocuments, hide: texts.hideDocuments, command: 'documents', id: 'sc-app-documents' },
  right: { name: texts.rightPanel, width: texts.rightPanelWidth, show: texts.showRightPanel, hide: texts.hideRightPanel, command: 'rightPanel', id: 'sc-app-right' },
} as const;

let lastQuestion = 0;

/** A panel of a side: the one of the application, at the left, or one of a plugin. */
interface SidePanel {
  key: string;
  label: string;
  point?: Point<'panels'>;
}

interface AskedQuestion {
  id: number;
  question: Question;
  answer: (yes: boolean) => void;
}

/**
 * For what a zone of a project says: once the user went to another project, the zone is gone from the page, and what it still says
 * is about the project that was left.
 */
const fromOpenProject =
  <T,>(action: (detail: T) => void) =>
  (event: CustomEvent<T>) => {
    if ((event.target as Node).isConnected !== false) action(event.detail);
  };

/** Without a reason, the sentence says it all. */
const noticeOf = ({ reason, context }: ErrorDetail) => [context, reason !== undefined && errorText(reason)].filter(Boolean).join(' ');

/** A click on a button that leaves the keyboard where it was, in the text. */
const keepFocus = (event: MouseEvent) => event.preventDefault();

/**
 * The window of the application: the welcome screen, or the documents, the text and what the plugins add side by side. It owns the project,
 * the look, the panels and the focus mode, and passes what a zone says to another one.
 */
@Component({
  tag: 'sc-app',
  styleUrl: 'sc-app.scss',
})
export class ScApp {
  private documents?: HTMLScDocumentsElement;
  private editor?: HTMLScEditorElement;
  private welcome?: HTMLScWelcomeElement;
  private main?: HTMLElement;
  private switcher?: HTMLElement;
  private asides: Partial<Record<Side, HTMLElement>> = {};
  /** What had the keyboard when a panel opened over the text. */
  private returnFocus?: Element | null;
  /** What waits for the page to show the new state, mostly to move the focus. */
  private pending: (() => void)[] = [];
  /** What waited when the page of now was made. A page is told as rendered once what is new in it is loaded: the state may be another one. */
  private rendering: (() => void)[] = [];
  /** What had the keyboard when the settings opened. */
  private settingsFrom?: Element | null;
  /** What had the keyboard when the chooser of the projects opened. */
  private chooserFrom?: Element | null;
  /** The project is being closed, or left for another one. */
  private leaving = false;
  private stopListening?: () => void;
  private stopWatching?: () => void;
  private isGone = false;
  /** None when no plugin is ready. */
  private plugins?: PluginHost;
  // What the plugins add, which does not change until the page loads again.
  private views: Point<'views'>[] = [];
  private lines: Point<'bar'>[] = [];
  private welcomeActions: Point<'welcome'>[] = [];
  /** Under what the side has already. */
  private under: Record<Side, Point<'panels'>[]> = { left: [], right: [] };
  /** One is seen at a time. The right side is only there with a plugin that fills it. */
  private sidePanels: Record<Side, SidePanel[]> = { left: [{ key: 'documents', label: texts.documents }], right: [] };
  /** The zones of the plugins that are in the page: once there, a panel stays, and a view does until its project closes. */
  private readonly filled = new Set<string>();
  /** A view is saved, before the user leaves it. */
  private leavingView = false;
  /** What had the keyboard when a plugin asked its first question. */
  private questionFrom?: Element | null;
  private startTimer?: ReturnType<typeof setTimeout>;
  /** The live documents of the open project. */
  private store?: DocumentStore;
  private readonly mac = isMac();

  @Element() host!: HTMLElement;

  /**
   * What gives access to the files, the settings and the LLMs. By default, the one of the page (`loadBackend`); a test gives its own.
   * A component that needs it gets it from its parent in the same property.
   */
  @Prop({ mutable: true }) backend?: Backend;
  /** For a test, whose plugins are not on the disk. */
  @Prop() pluginLoader?: Partial<PluginLoader>;

  /** Loads the page again. A test gives its own. */
  @Prop() reload = () => location.reload();

  @State() project?: Project;
  @State() preferences: Preferences = defaultPreferences;
  @State() panels!: Panels;
  @State() viewport = window.innerWidth;
  /** The view of a plugin that is in the place of the tree and of the text, by its key. */
  @State() view?: string;
  /** Those of the plugins: the first one is shown. */
  @State() questions: AskedQuestion[] = [];
  /** In a narrow window, the panel that is open over the text. */
  @State() overlay?: Side;
  @State() focusMode = false;
  @State() settingsOpen = false;
  /** The chooser of the projects, and what it opens under. */
  @State() chooser?: { anchor?: HTMLElement };
  /** The one seen last. */
  @State() settingsTab: SettingsTab | string = 'appearance';
  @State() current?: EntryPath;
  @State() notice?: string;
  /** What a plugin says. */
  @State() pluginNotice?: { text: string };
  @State() announcement = '';
  /** The panels where something waits for the user, by their key, with what says it. */
  @State() waiting: Record<string, string | undefined> = {};
  /** The window was displayed once: the plugins can start. */
  @State() displayed = false;

  async componentWillLoad() {
    this.panels = loadPanels();
    this.backend ??= await loadBackend();
    // Not waited for: without its answer, the window would stay empty.
    this.backend.window
      .onCloseRequest(() => this.closeWindow())
      .then(stop => (this.isGone ? stop() : (this.stopListening = stop)))
      .catch(reason => this.report({ reason }));
    let last: ProjectId | null = null;
    try {
      const { preferences, lastProject } = await this.backend.settings.read();
      this.applyPreferences(preferences);
      last = lastProject;
    } catch (reason) {
      this.report({ reason, context: texts.settingsUnread });
    }
    // Before a project: they add types of document.
    await this.loadPlugins().catch(reason => this.report({ reason, context: texts.pluginsUnread }));
    if (last) await this.reopen(last);
    if (hasNews()) this.openSettings('plugins');
  }

  disconnectedCallback() {
    this.isGone = true;
    this.startIsOver();
    this.stopListening?.();
    this.stopWatching?.();
    this.store?.close();
    clearTimeout(this.startTimer);
    this.questions.forEach(({ answer }) => answer(false));
  }

  /** Nothing of it is in the page when no plugin is ready. */
  private async loadPlugins() {
    const installed = await this.backend!.plugins.list();
    if (!installed.some(({ state }) => state.kind === 'ready')) return;
    const { PluginHost } = await import('../../plugins/host');
    const plugins = new PluginHost({
      ...this.pluginLoader,
      backend: this.backend!,
      documents: this.documentsForPlugins(),
      entries: { create: (path, text) => this.createDocument(path, text) },
      confirm: question => this.ask(question),
      announce: text => (this.announcement = text),
      report: detail => this.reportOfPlugin(detail),
      openSettings: tab => this.openSettings(tab),
    });
    const isSafe = beginStart();
    await plugins.load(installed, { asleep: !isSafe });
    if (!isSafe) {
      this.notice = texts.startedWithoutPlugins;
      return;
    }
    this.plugins = plugins;
    this.views = plugins.points('views');
    this.lines = plugins.points('bar');
    this.welcomeActions = plugins.points('welcome');
    const panels = plugins.points('panels');
    for (const side of sides) {
      const [under, beside] = [true, false].map(isUnder => panels.filter(point => point.side === side && point.under === isUnder));
      this.under[side] = under;
      this.sidePanels[side].push(...beside.map(point => ({ key: point.key, label: point.label, point })));
    }
    this.backend!.projects.onChange(({ project }) => project === this.project?.id && plugins.entriesChanged())
      .then(stop => (this.isGone ? stop() : (this.stopWatching = stop)))
      .catch(reason => this.report({ reason }));
  }

  private documentsForPlugins(): HostOptions['documents'] {
    const front = () => this.current;
    return {
      use: async path => {
        if (!this.store) throw new BackendError({ code: 'projectNotOpen' });
        return this.store.use(path);
      },
      get front() {
        return front();
      },
      show: path => {
        const open = () => this.openDocument({ path });
        if (this.view) void this.goTo(undefined, open);
        else open();
      },
      saveAll: () => this.save(),
    };
  }

  /** For a plugin. */
  private async createDocument(path: EntryPath, text: string) {
    const { project } = this;
    if (!project) throw new BackendError({ code: 'projectNotOpen' });
    await this.backend!.documents.create(project.id, path, text);
    if (this.project === project) this.entryCreated();
  }

  private ask(question: Question) {
    return new Promise<boolean>(answer => {
      if (!this.questions.length) this.questionFrom = document.activeElement;
      this.questions = [...this.questions, { id: ++lastQuestion, question, answer }];
    });
  }

  /** The one that was answered can still be in the page: a second answer must not be for the next one, that the user has not seen. */
  private answer(id: number, yes: boolean) {
    const [asked, ...others] = this.questions;
    if (asked?.id !== id) return;
    if (!others.length) this.giveKeyboardBack(this.questionFrom, '[data-settings]');
    this.questions = others;
    asked.answer(yes);
  }

  componentDidLoad() {
    if (this.project) this.focusPageIfFree();
    // Neither the window nor the text waits for a plugin, which may read a slow disk.
    setTimeout(() => (this.displayed = true));
    // A page that a plugin stopped does not come to it.
    if (this.plugins) this.startTimer = setTimeout(endStart, startsWithin);
  }

  componentWillRender() {
    this.rendering.push(...this.pending.splice(0));
  }

  componentDidRender() {
    this.rendering.splice(0).forEach(action => action());
  }

  private get narrow() {
    return this.viewport < narrowBelow;
  }

  private isOpen(side: Side) {
    return !this.focusMode && (this.narrow ? this.overlay === side : this.sides[side].open);
  }

  /** Whether a plugin fills the right side. */
  private get hasRight() {
    return this.sidePanels.right.length + this.under.right.length > 0;
  }

  /** The panels as the window has them: a view takes the place of the whole left side. What the user chose for the others is kept. */
  private get sides(): Panels {
    const { left, right } = this.panels;
    return { left: { ...left, open: left.open && !this.view }, right: { ...right, open: right.open && this.hasRight } };
  }

  /** None at the right when it only has panels that are always seen. */
  private shownPanel(side: Side): SidePanel | undefined {
    const panels = this.sidePanels[side];
    return panels.find(({ key }) => key === this.panels[side].shown) ?? panels[0];
  }

  private setProject(project?: Project) {
    this.store?.close();
    this.store = project && new DocumentStore(this.backend!, project.id);
    this.project = project;
    this.views.forEach(({ key }) => this.filled.delete(key));
    const view = project && this.views.length ? loadView(project.id) : undefined;
    this.view = this.views.find(({ key }) => key === view)?.key;
    this.plugins?.setProject(project ?? null);
  }

  private async reopen(id: ProjectId) {
    try {
      this.setProject(await this.backend!.projects.reopen(id));
    } catch (reason) {
      // The name, when the project is still in the list, says which one is missing.
      const recent = await this.backend!.projects.recent().catch(() => []);
      this.report({ reason, context: texts.reopenFailed(recent.find(project => project.id === id)?.name) });
    }
  }

  private report(detail: ErrorDetail) {
    this.notice = noticeOf(detail);
  }

  /** One of the application is never replaced by it. */
  private reportOfPlugin(detail: ErrorDetail): Stop {
    const notice = { text: noticeOf(detail) };
    this.pluginNotice = notice;
    return () => {
      if (this.pluginNotice === notice) this.pluginNotice = undefined;
    };
  }

  private readonly dismissNotice = () => {
    if (this.notice) this.notice = undefined;
    else this.pluginNotice = undefined;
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
    this.giveKeyboardBack(this.settingsFrom, '[data-settings]');
    this.settingsFrom = undefined;
    this.settingsOpen = false;
  }

  /** To what had it before a dialog, once the dialog is gone. */
  private giveKeyboardBack(from: Element | null | undefined, otherwise: string) {
    const back = from as HTMLElement | null | undefined;
    this.pending.push(() => {
      const isThere = !!back?.isConnected && back !== document.body && back.checkVisibility();
      // The text finds its selection again by itself.
      if (this.project && (!isThere || this.isText(back))) this.focusPage();
      else (isThere ? back : this.host.querySelector<HTMLElement>(otherwise))?.focus();
    });
  }

  private openChooser() {
    if (this.chooser) return;
    this.chooserFrom = document.activeElement;
    this.chooser = { anchor: this.isOpen('left') ? this.switcher : undefined };
  }

  private closeChooser() {
    this.giveKeyboardBack(this.chooserFrom, '.sc-app__switcher');
    this.chooserFrom = undefined;
    this.chooser = undefined;
  }

  private openProject(project: Project, focus = () => this.focusPageIfFree()) {
    this.setProject(project);
    this.notice = undefined;
    this.current = undefined;
    this.overlay = undefined;
    this.chooser = undefined;
    this.pending.push(focus);
  }

  /** After a change of project: in the text of its document, else in its tree. */
  private async focusProject() {
    if (this.view) return this.focusPageIfFree();
    await this.editor?.componentOnReady?.();
    const hasDocument = await this.editor?.hasDocument();
    // The user went elsewhere meanwhile.
    if (document.activeElement && document.activeElement !== document.body) return;
    if (hasDocument || !this.isOpen('left') || this.shownPanel('left')?.point) return this.focusPage();
    await this.documents?.componentOnReady?.();
    await this.documents?.focusTree();
  }

  /** Before the project or the window closes. False: something could not be saved, and what says why is on the screen. */
  private readonly save = async () => {
    for (const { key } of this.views) {
      if (await this.saveView(key)) continue;
      if (this.view !== key) this.showView(key);
      return false;
    }
    if ((await this.editor?.save()) ?? true) return true;
    // The message is in the page of the document.
    if (this.view) this.showView();
    return false;
  };

  private async saveView(key: string) {
    return (await this.zoneOf(key)?.save?.()) ?? true;
  }

  private pageOf(view: string) {
    return this.host.querySelector<HTMLElement>(`#sc-app-view-${view}`);
  }

  private zoneOf(view: string) {
    return this.pageOf(view)?.querySelector('sc-plugin-zone');
  }

  /** Undefined: the tree and the text. */
  private showView(view?: string, focus: () => void = () => this.focusPage()) {
    this.view = view;
    this.overlay = undefined;
    saveView(this.project!.id, view);
    this.pending.push(focus);
  }

  /** The user goes to a view, or back to the text. Not when the one that is shown could not be saved: it says why. */
  private async goTo(view?: string, focus?: () => void) {
    const { project, view: from } = this;
    if (view === from || this.leavingView) return;
    if (from) {
      this.leavingView = true;
      const isSaved = await this.saveView(from).finally(() => (this.leavingView = false));
      if (!isSaved || this.project !== project || this.view !== from) return;
    }
    this.showView(view, focus);
  }

  /** The plugin cannot fill it, and told it: back to the text. The next time, it tries again. */
  private viewFailed(view: string) {
    this.filled.delete(view);
    if (this.view === view) this.showView();
    else forceUpdate(this);
  }

  /** A document that a view released could not be saved. */
  private showKept(path: EntryPath) {
    if (!this.view) return;
    this.showView(undefined, () => void this.editor?.openDocument(path));
  }

  /** The page cannot forget what it loaded of a plugin: it starts again. */
  private readonly changePlugins: ChangePlugins = async (change, news) => {
    if (!(await this.save())) return false;
    await change();
    keepNews(news);
    this.reload();
    return true;
  };

  /** What the user chose in the chooser. The open project stays, with its tabs, until another one is there. */
  private readonly leaveProject = async (choice: ChooserChoice) => {
    if (this.leaving || !this.project) return;
    this.leaving = true;
    try {
      if (!(await this.save())) {
        this.overlay = undefined;
        this.chooserFrom = undefined;
        this.closeChooser();
      } else if (choice.kind === 'close') await this.closeProject();
      else await this.switchProject(choice);
    } finally {
      this.leaving = false;
    }
  };

  private async switchProject(choice: ProjectChoice) {
    let project: Project | null;
    try {
      project = await enterProject(this.backend!, choice);
    } catch (reason) {
      this.closeChooser();
      return this.report({ reason, context: failedContext(choice) });
    }
    // The user gave up in the dialog of the system: the chooser stays.
    if (!project) return;
    if (project.id === this.project!.id) return this.closeChooser();
    this.openProject(project, () => void this.focusProject());
    this.announcement = texts.projects.opened(project.name);
  }

  private async closeProject() {
    try {
      await this.backend!.projects.close(this.project!.id);
    } catch (reason) {
      this.report({ reason, context: texts.closeFailed });
    }
    this.setProject(undefined);
    this.current = undefined;
    this.overlay = undefined;
    this.chooser = undefined;
    this.pending.push(() => this.welcome?.focusFirst());
  }

  /** The page goes away as it should: the plugins did not stop it. */
  @Listen('pagehide', { target: 'window' })
  startIsOver() {
    if (this.plugins && this.displayed) endStart();
  }

  /** The user closes the window, which waits for the answer. When it is not saved, the user is asked. */
  private async closeWindow() {
    this.startIsOver();
    const saved = await this.save().catch(() => false);
    await this.backend!.window.close(saved);
  }

  /** The application itself changed an entry or a tag, which `project-changed` does not tell. */
  private projectWritten() {
    this.plugins?.entriesChanged();
  }

  private entryCreated() {
    void this.documents?.readAgain();
    this.projectWritten();
  }

  /** Something waits in a panel of these sides, that are out of sight: the button that shows them says it. */
  private waitingMark(...hidden: Side[]) {
    const panels = hidden.filter(side => !this.isOpen(side)).flatMap(side => [...this.sidePanels[side], ...this.under[side]]);
    const sentences = panels.map(({ key }) => this.waiting[key]).filter(Boolean);
    return sentences.length ? { 'data-waiting': 'true', 'aria-description': sentences.join(' ') } : { 'data-waiting': undefined, 'aria-description': undefined };
  }

  /** In the text, or in the view that has its place. */
  private focusPage() {
    if (!this.view) return void this.editor?.focusText();
    // This element first: the plugin may have to start, or to load its own.
    this.pageOf(this.view)?.focus();
    void this.zoneOf(this.view)?.focusContent?.();
  }

  /** The element is the text of a document. */
  private isText(element?: Element | null) {
    return !!element && !!this.main?.contains(element) && !!element.closest('[contenteditable="true"], textarea');
  }

  /** The keyboard is in the text, or in the view that has its place. */
  private isInPage(element: Element | null) {
    return this.view ? !!this.pageOf(this.view)?.contains(element) : this.isText(element);
  }

  private focusPageIfFree() {
    const active = document.activeElement;
    if (!active || active === document.body) this.focusPage();
  }

  private toggleButton(side: Side) {
    return this.host.querySelector<HTMLElement>(`[data-panel="${side}"]`);
  }

  private setPanels(panels: Panels) {
    this.panels = panels;
    savePanels(panels);
  }

  private togglePanel(side: Side) {
    // The tree goes with the text: back to both.
    if (side === 'left' && this.view) {
      return void this.goTo(undefined, () => {
        if (!this.narrow) this.focusPage();
        if (!this.isOpen('left')) this.togglePanel('left');
      });
    }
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
      this.pending.push(() => {
        aside.focus();
        const shown = this.shownPanel(side);
        if (shown) void aside.querySelector<HTMLScPluginZoneElement>(`#${panelId(shown.key)}`)?.focusContent?.();
      });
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
    const kept = this.sides[other].open ? fit(this.sides, this.viewport)[other] : this.panels[other].width;
    this.setPanels({ ...this.panels, [side]: { ...this.panels[side], open: true, width }, [other]: { ...this.panels[other], width: kept } });
  }

  private toggleFocusMode() {
    const active = document.activeElement;
    const inPage = this.isInPage(active);
    this.focusMode = !this.focusMode;
    this.announcement = this.focusMode ? texts.focusModeEntered(shortcutLabel('focusMode', this.mac)) : '';
    // The keyboard stays in the text, or goes back to it: what had it may be hidden now.
    if (!inPage) this.pending.push(() => this.focusPage());
  }

  private openDocument({ path }: OpenDocumentDetail) {
    this.editor?.openDocument(path);
    if (this.overlay) {
      this.overlay = undefined;
      this.pending.push(() => this.focusPage());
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
    if (hidden || active?.tagName === 'SC-SPLITTER') this.pending.push(() => this.focusPage());
  }

  @Listen('keydown', { target: 'window' })
  onKeyDown(event: KeyboardEvent) {
    const pressed = commandOf(event, this.mac);
    // Nothing to show or hide.
    const command = pressed === 'rightPanel' && !this.hasRight ? undefined : pressed;
    if (!command && this.runShortcut(event)) return;
    if (!this.project && command !== 'settings') return;
    if (command) {
      event.preventDefault();
      if (event.repeat) return;
      if (command === 'settings') this.openSettings();
      else if (command === 'projects') this.openChooser();
      else if (command === 'focusMode') this.toggleFocusMode();
      // In the focus mode there is no panel to show or hide.
      else if (!this.focusMode) this.togglePanel(command === 'documents' ? 'left' : 'right');
      return;
    }
    if (event.key !== 'Escape' || event.defaultPrevented || (event.target as Element | null)?.closest?.(escapeOwners)) return;
    if (this.focusMode) this.toggleFocusMode();
    else this.closeOverlay();
  }

  /** One of a plugin, unless a dialog has the page. True when there is one. */
  private runShortcut(event: KeyboardEvent) {
    const shortcut = this.plugins?.shortcutOf(event, this.mac);
    if (!shortcut || event.defaultPrevented || document.querySelector('dialog[open]') || (shortcut.goesTo && !this.project)) return false;
    event.preventDefault();
    if (event.repeat) return true;
    if (shortcut.goesTo === 'views') void this.goTo(this.view === shortcut.key ? undefined : shortcut.key);
    else if (shortcut.goesTo) void (this.view || this.editor?.togglePanel(shortcut.key));
    else void shortcut.plugin.press(shortcut.id);
    return true;
  }

  /** The choice between the text and the views of the plugins. */
  private renderViews() {
    const button = (view: string | undefined, icon: string, label: string, keys?: string) => (
      <IconButton
        key={view ?? 'text'}
        icon={icon}
        label={label}
        tooltip={keys ? `${label} (${keyLabel(keys, this.mac)})` : label}
        position="bottom-left"
        data-view={view ?? ''}
        aria-pressed={String(this.view === view)}
        aria-keyshortcuts={keys && ariaKeys(keys, this.mac)}
        onMouseDown={keepFocus}
        onClick={() => this.goTo(view)}
      />
    );
    return (
      <div key="views" class="sc-app__views" role="group" aria-label={texts.views}>
        {button(undefined, 'pencil', texts.write)}
        {this.views.map(point => button(point.key, point.icon, point.label, this.plugins!.keysOf(point)))}
      </div>
    );
  }

  /**
   * What a plugin puts in a side: there from the first time it is seen, or once the plugin runs for its line of the bar. One that is always
   * seen does not wait for its side, that the user may have folded: it may have something to ask.
   */
  private renderPanel(point: Point<'panels'>, isSeen: boolean, attributes: Record<string, unknown>) {
    const { key, under, plugin } = point;
    if (this.displayed && (isSeen || plugin.manifest.bar.length || (under && this.project))) this.filled.add(key);
    return (
      this.filled.has(key) && (
        <sc-plugin-zone
          key={key}
          point={point}
          hidden={!isSeen}
          onScPanelWaiting={(event: CustomEvent<string | undefined>) => (this.waiting = { ...this.waiting, [key]: event.detail })}
          {...attributes}
        />
      )
    );
  }

  private renderPanelTabs(side: Side) {
    return (
      this.sidePanels[side].length > 1 && (
        <PanelTabs
          label={texts.panels}
          panels={this.sidePanels[side]}
          shown={this.shownPanel(side)!.key}
          onChoose={shown => this.setPanels({ ...this.panels, [side]: { ...this.panels[side], shown } })}
        />
      )
    );
  }

  /** What makes a panel one of several. */
  private tabPanel(side: Side, key: string) {
    return { id: panelId(key), ...(this.sidePanels[side].length > 1 && { 'role': 'tabpanel', 'aria-labelledby': tabId(key) }) };
  }

  private renderPluginPanels(side: Side) {
    const isOpen = !!this.project && this.isOpen(side);
    const shown = this.shownPanel(side)?.key;
    return [
      ...this.sidePanels[side].map(({ key, point }) => point && this.renderPanel(point, isOpen && shown === key, this.tabPanel(side, key))),
      ...this.under[side].map(point => this.renderPanel(point, isOpen, { 'class': 'sc-app__under', 'role': 'region', 'aria-label': point.label })),
    ];
  }

  private renderPanelButton(side: Side) {
    const { command, id } = panelTexts[side];
    const label = this.shownPanel(side)?.point?.label;
    const { name, show, hide } = label ? { name: label, show: texts.showPanel(label), hide: texts.hidePanel(label) } : panelTexts[side];
    const open = this.isOpen(side);
    return (
      <IconButton
        icon={`panel-${side}`}
        label={name}
        tooltip={`${open ? hide : show} (${shortcutLabel(command, this.mac)})`}
        position={side === 'left' ? 'bottom-left' : 'bottom-right'}
        data-panel={side}
        {...this.waitingMark(side)}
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
        {...(this.focusMode ? this.waitingMark(...sides) : undefined)}
        onMouseDown={keepFocus}
        onClick={() => this.toggleFocusMode()}
      />
    );
  }

  private stepPanel(side: Side, step: number) {
    const width = fit(this.sides, this.viewport)[side] + step;
    this.resizePanel(side, Math.min(Math.max(width, limits[side].min), maxWidth(side, this.sides, this.viewport)));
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
        max={maxWidth(side, this.sides, this.viewport)}
        collapsed={!this.panels[side].open}
        onScResize={(event: CustomEvent<number>) => this.resizePanel(side, event.detail)}
        onScStep={(event: CustomEvent<number>) => this.stepPanel(side, event.detail)}
        onScToggle={() => this.togglePanel(side)}
      />
    );
  }

  private renderView(point: Point<'views'>, project: Project) {
    const { key, label } = point;
    const isShown = this.view === key;
    if (isShown && this.displayed) this.filled.add(key);
    return (
      <main
        key={`${key} ${project.id}`}
        id={`sc-app-view-${key}`}
        class="sc-app__page sc-app__view"
        aria-label={label}
        tabindex="-1"
        hidden={!isShown}
        onFocusin={() => (this.overlay = undefined)}
      >
        {this.filled.has(key) && <sc-plugin-zone point={point} onScZoneFailed={() => this.viewFailed(key)} />}
      </main>
    );
  }

  render() {
    const { project, backend, focusMode, narrow, view } = this;
    const widths = narrow ? { left: this.panels.left.width, right: this.panels.right.width } : fit(this.sides, this.viewport);
    const [asked] = this.questions;
    const notice = this.notice ?? this.pluginNotice?.text;
    const noSplitter = !project || narrow || focusMode;
    return (
      <Host class={{ 'sc-app': true, '--focus': focusMode, '--narrow': narrow }} style={{ '--sc-app-left-width': `${widths.left}px`, '--sc-app-right-width': `${widths.right}px` }}>
        {!focusMode && (
          <header key="bar" class="sc-app__bar">
            <div class="sc-app__group --start">
              {project && this.renderPanelButton('left')}
              {project && this.views.length > 0 && this.renderViews()}
              {project && (
                // Above the tree, the name is on the screen already.
                <h1 class={{ 'sc-app__project': true, 'ds-visually-hidden': this.isOpen('left') }} title={project.location}>
                  {project.name}
                </h1>
              )}
            </div>
            <div class="sc-app__group --end">
              {this.displayed && this.lines.map(point => <sc-plugin-zone key={point.key} class="sc-app__line" role="group" aria-label={point.label} point={point} />)}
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
              {project && this.renderFocusButton()}
              {project && this.hasRight && this.renderPanelButton('right')}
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
        <main key="welcome" class="sc-app__welcome" hidden={!!project}>
          {!project && (
            <sc-welcome
              ref={element => (this.welcome = element)}
              backend={backend!}
              actions={this.welcomeActions}
              onScProjectOpen={(event: CustomEvent<Project>) => this.openProject(event.detail)}
              onScError={(event: CustomEvent<ErrorDetail>) => this.report(event.detail)}
            />
          )}
        </main>
        {/* Always there, with the same children in the same places, as what is beside it: Stencil moves what stays between two things that
            change at once, and an element that is moved loses the focus and what a plugin put in it. */}
        <div key="workspace" class="sc-app__workspace" hidden={!project}>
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
              <button
                key="switcher"
                type="button"
                class="sc-app__switcher"
                ref={element => (this.switcher = element)}
                aria-label={texts.projects.switcher(project.name)}
                aria-haspopup="dialog"
                aria-keyshortcuts={ariaShortcut('projects', this.mac)}
                title={`${texts.projects.title} (${shortcutLabel('projects', this.mac)})`}
                onMouseDown={keepFocus}
                onClick={() => this.openChooser()}
              >
                <span class="sc-app__switcher-name">{project.name}</span>
                <ds-icon type="chevrons"></ds-icon>
              </button>
            )}
            {this.renderPanelTabs('left')}
            {project && (
              <sc-documents
                key={project.id}
                {...this.tabPanel('left', 'documents')}
                hidden={!!this.shownPanel('left')!.point}
                ref={element => (this.documents = element)}
                backend={backend!}
                project={project}
                current={this.current}
                save={this.save}
                onScOpenDocument={fromOpenProject((detail: OpenDocumentDetail) => this.openDocument(detail))}
                onScEntryMoved={fromOpenProject(({ from, to }: EntryMovedDetail) => this.editor?.entryMoved(from, to))}
                onScProjectWritten={fromOpenProject(() => this.projectWritten())}
                onScError={fromOpenProject((detail: ErrorDetail) => this.report(detail))}
              />
            )}
            {this.renderPluginPanels('left')}
          </aside>
          {this.renderSplitter('left', widths.left, noSplitter || !!view)}
          {/* The keyboard going to the text closes a panel that covers it. */}
          <main key="main" class="sc-app__page" hidden={!!view} ref={element => (this.main = element)} onFocusin={() => (this.overlay = undefined)}>
            {project && (
              <sc-editor
                key={project.id}
                ref={element => (this.editor = element)}
                backend={backend!}
                project={project}
                store={this.store!}
                plugins={this.plugins}
                focusMode={focusMode}
                onScCurrentDocument={fromOpenProject((path: EntryPath | null) => (this.current = path ?? undefined))}
                onScEntryCreated={fromOpenProject(() => this.entryCreated())}
                onScOpenPlugins={fromOpenProject(() => this.openSettings('plugins'))}
                onScDocumentKept={fromOpenProject((path: EntryPath) => this.showKept(path))}
                onScError={fromOpenProject((detail: ErrorDetail) => this.report(detail))}
              />
            )}
          </main>
          {project && this.views.map(point => this.renderView(point, project))}
          {this.hasRight && this.renderSplitter('right', widths.right, noSplitter)}
          {this.hasRight && (
            <aside
              key="right"
              id={panelTexts.right.id}
              class="sc-app__side --right"
              aria-label={this.sidePanels.right.length === 1 ? this.sidePanels.right[0].label : panelTexts.right.name}
              tabindex="-1"
              hidden={!this.isOpen('right')}
              ref={element => (this.asides.right = element)}
            >
              {this.renderPanelTabs('right')}
              {this.renderPluginPanels('right')}
            </aside>
          )}
          <div key="scrim" class="sc-app__scrim" hidden={!narrow || !this.overlay || focusMode} onClick={() => this.closeOverlay()} />
        </div>
        <div key="dialogs">
          {this.chooser && project && (
            <sc-projects
              key="projects"
              backend={backend!}
              current={project.id}
              anchor={this.chooser.anchor}
              choose={this.leaveProject}
              onScProjectsClose={() => this.closeChooser()}
              onScError={(event: CustomEvent<ErrorDetail>) => this.report(event.detail)}
            />
          )}
          {this.settingsOpen && (
            <sc-settings
              key="settings"
              backend={backend!}
              preferences={this.preferences}
              apply={this.applyPreferences}
              plugins={this.plugins}
              changePlugins={this.changePlugins}
              tab={this.settingsTab}
              onScSettingsTab={(event: CustomEvent<string>) => (this.settingsTab = event.detail)}
              onScSettingsClose={() => this.closeSettings()}
            />
          )}
          {asked && <sc-question key={`question-${asked.id}`} question={asked.question} onScAnswer={(event: CustomEvent<boolean>) => this.answer(asked.id, event.detail)} />}
        </div>
        <p key="status" class="ds-visually-hidden" role="status">
          {this.announcement}
        </p>
      </Host>
    );
  }
}
