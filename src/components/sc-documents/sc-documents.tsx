import { Component, Element, Event, EventEmitter, Host, Listen, Method, Prop, State, Watch, forceUpdate, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import { BackendError, toBackendError } from '../../backend/errors';
import type { Beside, Entry, EntryPath, Project, ProjectChange, ProjectTags, Tag, TagId } from '../../backend/generated';
import { fr as texts } from '../../i18n/fr';
import { contentsOf, nameOf, splitName } from '../../names';
import type { EntryMovedDetail, ErrorDetail, OpenDocumentDetail } from '../../zones';
import { IconButton } from '../icon-button';
import { untilSeen } from '../keyboard';
import { isMac } from '../keys';
import type { MenuGroup, MenuItem } from '../sc-menu/sc-menu';
import { Dialog } from './dialog';
import { loadExpanded, loadOrder, saveExpanded, saveOrder } from './expanded';
import {
  ancestorsOf,
  countFiles,
  draftKey,
  extensions,
  folderOf,
  indexEntries,
  isWithin,
  join,
  listFolders,
  newName,
  parentOf,
  partsOf,
  remap,
  renamedTo,
  toNodes,
  type Draft,
  type NewKind,
  type Order,
  type TreeNode,
} from './nodes';
import { TagDialogs, type TagDialog } from './tag-dialogs';
import { compareTags, defaultColor, filterEntries, hasOneOf, sameName, tagsByPath, type Filtered } from './tags';

interface OpenMenu {
  id: number;
  label: string;
  /** What it offers, as things are now: the menus of the tags stay open while they change. */
  groups: () => MenuGroup[];
  x: number;
  y: number;
  /** The node it is about. Without one, it creates. */
  path?: EntryPath;
  /** Where it creates. */
  folder: string;
  /** The button that opened it. */
  anchor?: HTMLElement;
}

interface Question {
  kind: 'move' | 'trash';
  path: EntryPath;
}

const documentKinds = ['markdown', 'screenplay', 'plain'] as const;
const newLabels: Record<NewKind, string> = { markdown: texts.newDocument, screenplay: texts.newScreenplay, plain: texts.newPlainText, folder: texts.newFolder };

const newItems = (action: 'new' | 'new-root', kinds: readonly NewKind[]): MenuItem[] => kinds.map(kind => ({ id: `${action}:${kind}`, label: newLabels[kind] }));

const unique = (paths: string[]) => [...new Set(paths)];

/**
 * The left panel: the folders and the documents of the project, to open, create, rename, move and send to the trash. It shows what
 * the disk has: every change goes to the backend first, then the tree is read again. `sc-app` makes a new one for each project.
 */
@Component({
  tag: 'sc-documents',
  styleUrl: 'sc-documents.scss',
})
export class ScDocuments {
  private tree?: HTMLDsTreeElement;
  private dialog?: HTMLDialogElement;
  private index = new Map<EntryPath, Entry>();
  /** The document that has each folder, whether this one exists or not. */
  private owners = new Map<EntryPath, EntryPath>();
  private byPath = new Map<EntryPath, Tag[]>();
  /** What the filter leaves, when one is on. */
  private filtered?: Filtered;
  /** The folders the filter opened: each one once, so that the user can close it. */
  private forced = new Set<EntryPath>();
  /** The code of the error of the tags that was said. */
  private tagsFailure?: string;
  private shownDialog?: Question | TagDialog;
  /** What `ds-tree` shows, and what it was made from: it reads new items each time they are given. */
  private nodes: TreeNode[] = [];
  private nodesFrom: unknown[] = [];
  private expandedKeys: string[] = [];
  private selection: string[] = [];
  private reading?: Promise<void>;
  private stale = false;
  private gone = false;
  private stopListening?: () => void;
  /** The changes of the user, one after the other. */
  private queue = Promise.resolve();
  private afterRead: (() => void)[] = [];
  private afterRender: (() => void)[] = [];
  private lastKey?: string;
  private revealed?: EntryPath;
  /** How many times the user took the keyboard elsewhere in the panel. */
  private moves = 0;
  /** What had the keyboard before a new entry or a question, to give it back when the user gives up. */
  private origin?: HTMLElement | null;
  private menus = 0;
  private readonly mac = isMac();

  @Element() host!: HTMLElement;

  @Prop() backend!: Backend;
  @Prop() project!: Project;
  /** The document the middle shows, to mark it. */
  @Prop() current?: EntryPath;
  /** To call, and wait for, before a move or a trash: false when a document could not be saved, and nothing must be done. */
  @Prop() save!: () => Promise<boolean>;

  /** Undefined until the first read. */
  @State() entries?: Entry[];
  /** The paths of folders, the ones of the pairs included. */
  @State() expanded: string[] = [];
  @State() selected?: string;
  @State() draft?: Draft;
  /** Why what the user activated does not open. */
  @State() note = '';
  @State() menu?: OpenMenu;
  @State() question?: Question;
  /** The folder chosen in the question of a move: '' for the project. */
  @State() destination = '';
  /** Undefined while they cannot be read: the tree then does without them. */
  @State() tags?: ProjectTags;
  /** The tags to show: the entries that have one of them. None: no filter. Not kept between two starts. */
  @State() filter: TagId[] = [];
  /** What the user made or changed since the filter was set: shown, so that it does not vanish. */
  @State() kept: EntryPath[] = [];
  /** The folders open while the filter is on. Those of the user come back with the whole tree. */
  @State() filterExpanded: string[] = [];
  @State() order: Order = 'free';
  @State() tagDialog?: TagDialog;

  @Event() scOpenDocument!: EventEmitter<OpenDocumentDetail>;
  @Event() scEntryMoved!: EventEmitter<EntryMovedDetail>;
  /** A change of the user was written, or failed: an entry or a tag, which the backend does not tell back. */
  @Event() scProjectWritten!: EventEmitter<void>;
  @Event() scError!: EventEmitter<ErrorDetail>;

  componentWillLoad() {
    this.expanded = loadExpanded(this.project.id);
    this.order = loadOrder(this.project.id);
    // Listening starts before the first read, so that no change is lost in between.
    this.backend.projects
      .onChange(this.onProjectChange)
      .then(stop => (this.gone ? stop() : (this.stopListening = stop)))
      .catch(reason => this.report(reason, texts.treeUnread))
      .finally(() => this.refresh());
  }

  disconnectedCallback() {
    this.gone = true;
    this.stopListening?.();
  }

  componentWillRender() {
    const from = [this.entries, this.current, this.draft, this.tags, this.filter, this.kept, this.order];
    if (from.some((value, at) => value !== this.nodesFrom[at])) {
      this.nodesFrom = from;
      this.nodes = toNodes(this.entries ?? [], { current: this.current, draft: this.draft, tags: this.byPath, order: this.order, shown: this.filtered?.shown });
    }
    const keys = this.openFolders.map(folder => this.keyOf(folder));
    if (keys.join('\n') !== this.expandedKeys.join('\n')) this.expandedKeys = keys;
    if (this.selection[0] !== this.selected) this.selection = this.selected === undefined ? [] : [this.selected];
  }

  componentDidRender() {
    const { dialog } = this;
    const asked = this.question ?? this.tagDialog;
    if (dialog && asked && asked !== this.shownDialog) {
      this.shownDialog = asked;
      if (!dialog.open) dialog.showModal?.();
      // A name is typed, a move starts at its choice; else the answer that changes nothing has the keyboard first.
      this.focusWhenReady(dialog.querySelector<HTMLElement>('[data-initial]') ?? dialog.querySelector<HTMLElement>('input:checked, [data-answer="cancel"]'));
    }
    this.afterRender.splice(0).forEach(resolve => resolve());
  }

  /** Another zone created an entry: the backend does not tell what the application does. */
  @Method()
  async readAgain() {
    const known = this.index;
    await this.refresh(() => this.keep([...this.index.keys()].filter(path => !known.has(path))));
  }

  /** Puts the keyboard in the tree once it is read, unless the user takes it elsewhere meanwhile. */
  @Method()
  async focusTree() {
    await new Promise<void>(resolve => void this.refresh(resolve));
    await this.rendered();
    await untilSeen(() => this.tree ?? this.host.querySelector('.sc-documents__first'));
    await this.focusNode();
  }

  @Watch('current')
  onCurrentChange() {
    this.revealCurrent();
  }

  @Watch('expanded')
  onExpandedChange() {
    saveExpanded(this.project.id, this.entries ? this.expanded.filter(path => this.contentsAt(path) === path) : this.expanded);
  }

  @Listen('keydown', { capture: true })
  onAnyKey(event: KeyboardEvent) {
    this.lastKey = event.key;
  }

  /** What a double click activates does not come from an Enter typed before it. */
  @Listen('pointerdown', { capture: true })
  onAnyPointer() {
    this.lastKey = undefined;
    this.moves++;
  }

  /** Not when what had the keyboard left the page: the tree then finds it another place by itself. */
  @Listen('focusin')
  onFocusin({ relatedTarget }: FocusEvent) {
    if (relatedTarget) this.moves++;
  }

  /** A menu or a question over a panel that folds or moves would be left alone on the screen, or lost with it. */
  @Listen('resize', { target: 'window' })
  onResize() {
    this.menu = undefined;
    if (!this.question && !this.tagDialog) return;
    this.closeQuestion();
    this.restoreFocus();
  }

  // Reading the disk.

  private readonly onProjectChange = ({ project }: ProjectChange) => {
    if (project === this.project.id) this.refresh();
  };

  /**
   * Reads the tree again. One read at a time: what is asked meanwhile is one more read, whose answer replaces the one under way.
   * `then` runs with the new entries, before they are shown.
   */
  private refresh(then?: () => void): Promise<void> {
    if (then) this.afterRead.push(then);
    this.stale = true;
    return (this.reading ??= this.read());
  }

  private async read() {
    // What comes at once is read once.
    await Promise.resolve();
    while (this.stale && !this.gone) {
      this.stale = false;
      try {
        // Without the tags, the tree still shows the documents.
        const [entries, tags] = await Promise.all([this.backend.documents.tree(this.project.id), this.backend.tags.list(this.project.id).catch(toBackendError)]);
        if (!this.stale && !this.gone) this.apply(entries, tags);
      } catch (reason) {
        if (this.stale) continue;
        this.afterRead.splice(0).forEach(run => run());
        this.report(reason, texts.treeUnread);
      }
    }
    this.reading = undefined;
  }

  private apply(entries: Entry[], tags: ProjectTags | BackendError) {
    const hadFocus = this.host.contains(document.activeElement);
    this.entries = entries;
    this.index = indexEntries(entries);
    this.owners = new Map([...this.index.values()].flatMap(entry => (entry.kind === 'file' && entry.folder ? [[entry.folder, entry.path]] : [])));
    this.applyTags(tags);
    this.afterRead.splice(0).forEach(run => run());
    this.updateFilter();
    // What was about an entry that is gone goes with it.
    if (this.selected !== undefined) this.selected = this.index.get(this.keyOf(this.selected))?.path;
    // The document of the middle may come back: it is then shown again.
    if (this.revealed !== undefined && !this.index.has(this.revealed)) this.revealed = undefined;
    if (this.draft?.folder && !this.index.has(this.keyOf(this.draft.folder))) this.draft = undefined;
    if (this.menu?.path && !this.index.has(this.menu.path)) this.menu = undefined;
    if (this.question && !this.index.has(this.question.path)) this.closeQuestion();
    this.checkTagDialog();
    this.revealCurrent();
    // `ds-tree` keeps the keyboard when a node goes away, not when the whole tree does.
    if (hadFocus)
      this.rendered().then(() => {
        if (!this.host.contains(document.activeElement)) this.focusNode();
      });
  }

  /** The reason why the tags cannot be read is said once, not at each change. */
  private applyTags(tags: ProjectTags | BackendError) {
    if (tags instanceof BackendError) {
      if (tags.details.code !== this.tagsFailure) this.report(tags, texts.tagsUnread);
      this.tagsFailure = tags.details.code;
      this.tags = undefined;
      this.byPath = new Map();
      this.filter = [];
      return;
    }
    this.tagsFailure = undefined;
    this.tags = { ...tags, tags: [...tags.tags].sort(compareTags) };
    this.byPath = tagsByPath(tags);
    const left = this.filter.filter(id => tags.tags.some(tag => tag.id === id));
    if (left.length === this.filter.length) return;
    this.filter = left;
    if (left.length === 0) this.note = texts.filterGone;
  }

  private report(reason: unknown, context?: string) {
    // The project closed meanwhile: there is nothing to tell.
    if (this.gone || toBackendError(reason).details.code === 'projectNotOpen') return;
    this.scError.emit({ reason, context });
  }

  // The state of the tree.

  /** The node of an entry: the one of its document, for the folder of a pair. */
  private keyOf(path: string) {
    return this.index.has(path) ? path : (this.owners.get(path) ?? path);
  }

  /** The folder of what the tree shows under a node. */
  private contentsAt(path: string) {
    const entry = this.index.get(this.keyOf(path));
    return entry && contentsOf(entry);
  }

  /** The folder that a node opens. */
  private folderAt(key: string) {
    const entry = this.index.get(key);
    return (entry && folderOf(entry)) ?? key;
  }

  /** What the user moves gets a place: not when the tree shows another order, nor only a part. */
  private get canOrder() {
    return this.order === 'free' && !this.filtered && !!this.tags;
  }

  private expand(paths: string[]) {
    if (paths.some(path => !this.expanded.includes(path))) this.expanded = unique([...this.expanded, ...paths]);
    if (this.filtered) this.expandFiltered(paths);
  }

  private expandFiltered(paths: string[]) {
    if (paths.some(path => !this.filterExpanded.includes(path))) this.filterExpanded = unique([...this.filterExpanded, ...paths]);
  }

  /** The folders the tree shows open. */
  private get openFolders() {
    return this.filtered ? this.filterExpanded : this.expanded;
  }

  private set openFolders(paths: string[]) {
    if (this.filtered) this.filterExpanded = paths;
    else this.expanded = paths;
  }

  private updateFilter() {
    if (!this.filter.length) {
      this.filtered = undefined;
      this.forced.clear();
      if (this.kept.length) this.kept = [];
      return;
    }
    if (!this.filtered) this.filterExpanded = this.expanded;
    this.filtered = filterEntries(this.entries ?? [], this.byPath, this.filter, this.kept);
    const added = this.filtered.open.filter(path => !this.forced.has(path));
    added.forEach(path => this.forced.add(path));
    this.expandFiltered(added);
  }

  private setFilter(filter: TagId[]) {
    this.note = '';
    this.filter = filter;
    this.kept = [];
    this.forced.clear();
    if (filter.length) this.filterExpanded = this.expanded;
    this.updateFilter();
  }

  /** Under a filter, what the user made or changed stays in sight. */
  private keep(paths: EntryPath[]) {
    if (this.filter.length && paths.length) this.kept = unique([...this.kept, ...paths]);
  }

  /** The paths the filter shows in an entry, the entry included. */
  private shownWithin(path: EntryPath) {
    const within = [path, this.contentsAt(path) ?? path];
    return [...(this.filtered?.shown ?? [])].filter(shown => within.some(each => isWithin(shown, each)));
  }

  /** Says why an entry that the filter would hide is still there. */
  private tellIfKept(path: EntryPath) {
    const tagged = [path, ...ancestorsOf(path)].some(each => hasOneOf(this.byPath.get(this.keyOf(each)), this.filter));
    if (this.filter.length && !tagged) this.note = texts.keptInFilter(nameOf(path));
  }

  private isShown(path: EntryPath) {
    return !this.filtered || this.filtered.shown.has(path);
  }

  /** What is selected and seen. */
  private get shownSelection() {
    return this.selected !== undefined && this.isShown(this.selected) ? this.selected : undefined;
  }

  private revealCurrent() {
    const path = this.current;
    if (path === this.revealed || (path !== undefined && !this.index.has(path))) return;
    this.revealed = path;
    if (path === undefined) return;
    // Under a filter, the folders the user had open stay as they are.
    if (this.filtered) this.expandFiltered(ancestorsOf(path).filter(folder => this.isShown(this.keyOf(folder))));
    else this.expand(ancestorsOf(path));
    this.selected = path;
    this.rendered().then(() => this.tree?.reveal?.(path));
  }

  /** The folder a new entry goes in: the one selected, or the one of the document selected. */
  private targetFolder() {
    const entry = this.shownSelection === undefined ? undefined : this.index.get(this.shownSelection);
    return !entry ? '' : entry.kind === 'folder' ? entry.path : parentOf(entry.path);
  }

  private activate(path: string) {
    const entry = this.index.get(path);
    if (!entry) return;
    this.note = '';
    this.selected = path;
    if (entry.kind === 'folder') this.openFolders = this.openFolders.includes(path) ? this.openFolders.filter(other => other !== path) : [...this.openFolders, path];
    else if (entry.type) this.scOpenDocument.emit({ path });
    else this.note = texts.cannotOpen(nameOf(path));
  }

  // The keyboard.

  /** The page shows the new state. */
  private rendered(): Promise<void> {
    return new Promise(resolve => {
      this.afterRender.push(resolve);
      forceUpdate(this.host);
    });
  }

  private async focusWhenReady(element: HTMLElement | null) {
    await (element as HTMLDsTriggerElement | null)?.componentOnReady?.();
    element?.focus();
  }

  /** The path of the node that has the keyboard. */
  private focusedPath() {
    const active = document.activeElement;
    return active?.classList.contains('ds-tree__item') && this.host.contains(active) ? active.getAttribute('data-key') : null;
  }

  /** The keyboard did not leave the panel: it can be moved in it. */
  private focusIsHere() {
    const active = document.activeElement;
    return !active || active === document.body || this.host.contains(active);
  }

  /** By default, the node in the Tab order, unless another one already has the keyboard. */
  private async focusNode(path?: string) {
    const { moves } = this;
    await this.rendered();
    if (!this.tree) {
      if (this.canTakeFocus()) this.focusWhenReady(this.host.querySelector<HTMLElement>('.sc-documents__first'));
      return;
    }
    // Not `setFocus` of the tree: it waits, then takes the keyboard wherever the user went meanwhile.
    if (path === undefined) await this.tree.componentOnReady?.();
    else await this.tree.reveal?.(path);
    if (this.moves !== moves || !this.canTakeFocus() || (path === undefined && this.focusedPath() !== null)) return;
    const nodes = [...this.host.querySelectorAll<HTMLElement>('.ds-tree__item')];
    nodes.find(node => (path === undefined ? node.tabIndex === 0 : node.getAttribute('data-key') === path))?.focus({ preventScroll: true });
  }

  /** A menu or a question opened meanwhile has the keyboard. */
  private canTakeFocus() {
    return this.focusIsHere() && !this.menu && !this.question && !this.tagDialog;
  }

  private async restoreFocus() {
    const { origin } = this;
    await this.rendered();
    if (!this.focusIsHere()) return;
    if (origin?.isConnected && this.host.contains(origin) && !this.tree?.contains(origin)) {
      origin.focus();
      this.uncoverFilter(origin);
    } else {
      const path = origin?.getAttribute('data-key');
      await this.focusNode(path && this.index.has(path) ? path : this.selected);
    }
  }

  /** A tooltip left under the pointer would cover what opens, and take its first Escape. */
  private hideTooltips() {
    this.host.querySelectorAll('.sc-documents__header ds-tooltip').forEach(tooltip => tooltip.dispatchEvent(new CustomEvent('request_tooltipHide_event')));
  }

  // Creating.

  /** The entry a new document comes after: the one selected, if it is in this folder. */
  private placeIn(folder: string) {
    const { selected } = this;
    return this.canOrder && selected !== undefined && parentOf(selected) === folder ? selected : undefined;
  }

  private async startDraft(kind: NewKind, folder: string) {
    // One creation at a time: the last one is still under way.
    if (this.draft?.name !== undefined) return;
    this.note = '';
    this.hideTooltips();
    this.origin = document.activeElement as HTMLElement | null;
    this.expand(ancestorsOf(draftKey(folder)));
    this.draft = { folder, kind, after: kind === 'folder' ? undefined : this.placeIn(folder) };
    await this.rendered();
    const { tree } = this;
    if (!tree) return;
    await tree.componentOnReady?.();
    await tree.startRename?.(draftKey(folder));
    const input = tree.querySelector<HTMLInputElement>('.ds-tree__input');
    const name = kind === 'folder' ? texts.nameOfNewFolder : texts.nameOfNewDocument;
    input?.setAttribute('placeholder', name);
    input?.setAttribute('aria-label', name);
  }

  /** The field of a new entry closed without a name. */
  private dropDraft() {
    const active = document.activeElement;
    // Still a field: the tree made a new one, or the window lost the focus.
    if (!this.draft || this.draft.name !== undefined || active?.classList.contains('ds-tree__input')) return;
    // Escape or Enter leave the keyboard on the node, which goes: it goes back where it came from.
    const wasLeft = this.tree?.contains(active);
    this.draft = undefined;
    if (wasLeft) this.restoreFocus();
  }

  private createDraft(typed: string) {
    const { draft } = this;
    if (!draft || draft.name !== undefined) return;
    // A `/` would make a path of the name.
    const invalid = typed.includes('/');
    const name = invalid ? typed : newName(typed, draft.kind);
    const path = join(draft.folder, name);
    this.draft = { ...draft, name };
    this.operate(async () => {
      let created = false;
      try {
        if (invalid) throw new BackendError({ code: 'invalidPath', path: typed });
        if (draft.kind === 'folder') await this.backend.documents.createFolder(this.project.id, path);
        else await this.backend.documents.create(this.project.id, path, '');
        created = true;
        // Not when it is the text of the folder that was selected: the place of the pair does not change.
        const { after } = draft;
        if (after !== undefined && after !== splitName(path)[0]) await this.backend.documents.move(this.project.id, path, path, { path: after, side: 'after' });
      } catch (reason) {
        this.report(reason, created ? texts.moveFailed(name) : texts.createFailed(name));
      }
      await this.refresh(() => {
        this.draft = undefined;
        if (!created) return;
        this.expand(ancestorsOf(path));
        this.selected = path;
        this.keep([path]);
        this.tellIfKept(path);
      });
      if (!created) return this.restoreFocus();
      await this.focusNode(this.keyOf(path));
      if (draft.kind !== 'folder' && !this.gone) this.scOpenDocument.emit({ path });
    });
  }

  /** Makes the document that a folder has not. */
  private giveText(folder: EntryPath) {
    const path = folder + extensions.markdown;
    this.note = '';
    this.operate(async () => {
      try {
        await this.backend.documents.create(this.project.id, path, '');
      } catch (reason) {
        this.report(reason, texts.createFailed(nameOf(path)));
        return this.refresh();
      }
      await this.refresh(() => {
        this.selected = path;
        this.keep([path]);
        this.tellIfKept(path);
      });
      await this.focusNode(path);
      if (!this.gone) this.scOpenDocument.emit({ path });
    });
  }

  // Renaming, moving, trashing.

  /** The changes go to the disk one after the other, in the order the user made them. */
  private operate(change: () => Promise<void>) {
    this.queue = this.queue
      .then(change)
      .catch(reason => this.report(reason))
      .then(() => void this.scProjectWritten.emit());
  }

  private async startRename(path: string) {
    this.note = '';
    this.expand(ancestorsOf(path));
    await this.rendered();
    await this.tree?.startRename?.(path);
  }

  private rename(path: string, typed: string) {
    const entry = this.index.get(path);
    if (!entry) return;
    if (typed.includes('/')) return this.report(new BackendError({ code: 'invalidPath', path: typed }), texts.moveFailed(nameOf(path)));
    // The keyboard follows the entry, unless the name was committed by going elsewhere.
    this.relocate(path, join(parentOf(path), renamedTo(entry, typed)), this.focusedPath() === path);
  }

  private relocate(from: EntryPath, to: EntryPath, keepFocus: boolean, beside?: Beside) {
    if (from === to && !beside) return;
    this.note = '';
    this.operate(async () => {
      // Another place in the same folder changes no document.
      if ((from !== to && !(await this.save())) || this.gone) return;
      const entry = this.index.get(from);
      const parts = entry ? partsOf(entry, to) : [{ from, to }];
      const follow = (paths: string[]) => parts.reduce((paths, part) => remap(paths, part.from, part.to), paths);
      const shown = this.shownWithin(from);
      try {
        await this.backend.documents.move(this.project.id, from, to, beside);
      } catch (reason) {
        this.report(reason, texts.moveFailed(nameOf(from)));
        return this.refresh();
      }
      parts.forEach(part => this.scEntryMoved.emit(part));
      await this.refresh(() => {
        // What was open stays open at its new place, and the destination shows what it got.
        this.expanded = unique([...this.expanded, ...follow(this.expanded), ...ancestorsOf(to)]);
        if (this.filtered) this.filterExpanded = unique([...this.filterExpanded, ...follow(this.filterExpanded), ...ancestorsOf(to)]);
        if (this.selected !== undefined) this.selected = follow([this.selected])[0];
        this.kept = follow(this.kept);
        this.keep(follow(shown));
        this.tellIfKept(to);
      });
      if (keepFocus) await this.focusNode(to);
    });
  }

  private trash(path: EntryPath) {
    this.note = '';
    this.operate(async () => {
      if (!(await this.save()) || this.gone) return;
      const entry = this.index.get(path);
      try {
        await this.backend.documents.trash(this.project.id, path);
      } catch (reason) {
        this.report(reason, texts.trashFailed(nameOf(path)));
        return this.refresh();
      }
      const parts = entry ? partsOf(entry, null) : [{ from: path, to: null }];
      parts.forEach(part => this.scEntryMoved.emit(part));
      await this.refresh(() => {
        if (parts.some(({ from }) => this.selected !== undefined && isWithin(this.selected, from))) this.selected = undefined;
      });
    });
  }

  // Tags.

  private tagItems(action: 'tag' | 'filter', checked: (tag: Tag) => boolean): MenuItem[] {
    return (this.tags?.tags ?? []).map(tag => ({ id: `${action}:${tag.id}`, label: tag.name, mark: `tag-${tag.color}`, checkbox: true, checked: checked(tag) }));
  }

  private openTagsMenu({ path, folder, x, y, anchor }: OpenMenu) {
    const name = nameOf(path!);
    const groups = () => {
      const assigned = this.tags?.assigned[path!] ?? [];
      const items = this.tagItems('tag', tag => assigned.includes(tag.id));
      const actions: MenuItem[] = [{ id: 'new-tag', label: texts.newTag }];
      if (items.length) actions.push({ id: 'manage-tags', label: texts.manageTags });
      return [...(items.length ? [{ label: texts.tagsOfEntry(name), items }] : []), { items: actions }];
    };
    this.openMenu({ label: texts.tagsOfEntry(name), groups, x, y, path, folder, anchor });
  }

  private openViewMenu(x: number, y: number, anchor: HTMLElement) {
    const groups = (): MenuGroup[] => {
      const filters = this.tagItems('filter', tag => this.filter.includes(tag.id));
      const sorts = { free: texts.sortFreely, name: texts.sortByName, ...(filters.length > 0 && { tag: texts.sortByTag }) };
      const sort = { label: texts.sortGroup, items: Object.entries(sorts).map(([order, label]) => ({ id: `sort:${order}`, label, checked: order === this.order })) };
      return filters.length ? [{ label: texts.filterGroup, items: filters }, sort, { items: [{ id: 'manage-tags', label: texts.manageTags }] }] : [sort];
    };
    this.openMenu({ label: this.viewLabel, groups, x, y, folder: '', anchor });
  }

  private toggleTag(path: EntryPath, id: TagId) {
    this.note = '';
    this.operate(async () => {
      const assigned = this.tags?.assigned[path] ?? [];
      const known = new Set(this.tags?.tags.map(tag => tag.id));
      const next = assigned.includes(id) ? assigned.filter(other => other !== id) : [...assigned, id];
      const shown = this.shownWithin(path);
      try {
        await this.backend.tags.assign(
          this.project.id,
          path,
          next.filter(tag => known.has(tag)),
        );
      } catch (reason) {
        this.report(reason, texts.tagFailed);
      }
      await this.refresh(() => {
        this.keep(shown);
        this.tellIfKept(path);
      });
    });
  }

  private toggleFilter(id: TagId) {
    this.setFilter(this.filter.includes(id) ? this.filter.filter(other => other !== id) : [...this.filter, id]);
  }

  /** What the button of the header offers. */
  private get viewLabel() {
    return this.tags?.tags.length ? texts.viewMenu : texts.sortGroup;
  }

  private sortBy(order: Order) {
    this.order = order;
    saveOrder(this.project.id, order);
  }

  private clearFilter() {
    this.hideTooltips();
    this.setFilter([]);
    this.rendered().then(() => {
      const button = this.host.querySelector<HTMLElement>('[data-action="view"]');
      if (button) button.focus();
      else this.focusNode();
    });
  }

  // Dialogs of the tags.

  private openTagDialog(dialog: TagDialog) {
    this.note = '';
    this.hideTooltips();
    // What had the keyboard before the first one gets it back after the last.
    if (!this.tagDialog) this.origin = document.activeElement as HTMLElement | null;
    this.tagDialog = dialog;
  }

  private newTagDialog(path?: EntryPath, fromList?: boolean) {
    this.openTagDialog({ kind: 'edit', name: '', color: defaultColor(this.tags?.tags ?? []), path, fromList });
  }

  /** A tag or an entry that a dialog is about may be gone. */
  private checkTagDialog() {
    const dialog = this.tagDialog;
    if (!dialog) return;
    const gone = (id?: TagId) => id !== undefined && !this.tags?.tags.some(tag => tag.id === id);
    if (!this.tags || (dialog.kind === 'edit' && dialog.path !== undefined && !this.index.has(dialog.path))) {
      this.closeQuestion();
      this.restoreFocus();
    } else if (dialog.kind !== 'list' && gone(dialog.id)) this.tagDialog = { kind: 'list' };
  }

  private confirmTagDialog() {
    const dialog = this.tagDialog;
    if (dialog?.kind === 'delete') return this.deleteTag(dialog.id);
    if (dialog?.kind !== 'edit') return;
    const name = dialog.name.normalize('NFC').trim();
    const taken = this.tags?.tags.find(tag => tag.id !== dialog.id && sameName(tag.name, name));
    const former = this.tags?.tags.find(tag => tag.id === dialog.id);
    // Two tags that a synchronisation named alike can still be changed.
    const error = !name ? texts.nameTheTag : taken && !(former && sameName(former.name, name)) ? texts.errors.tagExists({ code: 'tagExists', name: taken.name }) : undefined;
    if (error) {
      this.tagDialog = { ...dialog, error };
      return;
    }
    this.saveTag(dialog, name);
  }

  private saveTag({ id, color, path, fromList }: Extract<TagDialog, { kind: 'edit' }>, name: string) {
    if (fromList) this.tagDialog = { kind: 'list', focus: id };
    else this.closeQuestion();
    this.operate(async () => {
      const shown = path === undefined ? [] : this.shownWithin(path);
      try {
        if (id !== undefined) await this.backend.tags.update(this.project.id, { id, name, color });
        else {
          const tag = await this.backend.tags.create(this.project.id, name, color);
          if (path !== undefined) await this.backend.tags.assign(this.project.id, path, [...(this.tags?.assigned[path] ?? []), tag.id]);
        }
      } catch (reason) {
        this.report(reason, texts.tagFailed);
      }
      await this.refresh(() => {
        this.keep(shown);
        if (path !== undefined) this.tellIfKept(path);
      });
      if (!fromList) await this.restoreFocus();
    });
  }

  private deleteTag(id: TagId) {
    const rest = (this.tags?.tags ?? []).filter(tag => tag.id !== id);
    const at = this.tags?.tags.findIndex(tag => tag.id === id) ?? 0;
    // Back to the list, on the tag that took its place.
    if (rest.length) this.tagDialog = { kind: 'list', focus: rest[Math.min(at, rest.length - 1)].id };
    else this.closeQuestion();
    this.operate(async () => {
      try {
        await this.backend.tags.delete(this.project.id, id);
      } catch (reason) {
        this.report(reason, texts.tagFailed);
      }
      await this.refresh();
      if (!rest.length) await this.restoreFocus();
    });
  }

  /** How many entries of the tree have a tag. */
  private countTagged(id: TagId) {
    return [...this.byPath].filter(([path, tags]) => this.index.has(path) && tags.some(tag => tag.id === id)).length;
  }

  // Menus.

  private closeMenu(menu: OpenMenu) {
    if (this.menu !== menu) return;
    this.menu = undefined;
    if (menu.anchor) this.uncoverFilter(menu.anchor);
  }

  /** The button of the filter gets the keyboard back with its tooltip, which would cover the line of the filter under it. */
  private uncoverFilter(button: HTMLElement) {
    if (button.dataset.action === 'view') this.rendered().then(() => this.hideTooltips());
  }

  private openMenu(menu: Omit<OpenMenu, 'id'>) {
    this.hideTooltips();
    this.menu = { ...menu, id: ++this.menus };
  }

  /** The folders an entry can be moved to: '' for the project, under its name. */
  private destinations(path: EntryPath) {
    return [{ path: '', name: this.project.name, depth: 0 }, ...listFolders(this.entries ?? [], this.order).map(folder => ({ ...folder, depth: folder.depth + 1 }))].filter(
      folder => folder.path !== parentOf(path) && !isWithin(folder.path, this.contentsAt(path) ?? path),
    );
  }

  private openNodeMenu(path: EntryPath, x: number, y: number, anchor?: HTMLElement) {
    const entry = this.index.get(path);
    if (!entry) return;
    const changes: MenuItem[] = [{ id: 'rename', label: texts.renameEntry, hint: 'F2', shortcut: 'F2' }];
    if (this.destinations(path).length > 0) changes.push({ id: 'move', label: texts.moveEntry });
    const groups: MenuGroup[] = [{ items: this.tags ? [{ id: 'tags', label: texts.entryTags }, ...changes] : changes }];
    if (entry.kind === 'folder') groups.unshift({ items: newItems('new', [...documentKinds, 'folder']) }, { items: [{ id: 'text', label: texts.giveText }] });
    else if (entry.type) {
      const inside = entry.folder ? [{ id: 'new:markdown', label: texts.newInside }] : [];
      groups.unshift({ items: [{ id: 'open', label: texts.openEntry }, ...inside] });
      groups.push({ label: texts.documentType, items: documentKinds.map(kind => ({ id: `type:${kind}`, label: texts.typeNames[kind], checked: entry.type === kind })) });
    }
    const [hint, shortcut] = this.mac ? ['⌘⌫', 'Meta+Backspace'] : [texts.deleteKey, 'Delete'];
    groups.push({ items: [{ id: 'trash', label: texts.trashEntry, hint, shortcut }] });
    this.openMenu({ label: texts.nodeMenu(nameOf(path)), groups: () => groups, x, y, path, folder: folderOf(entry) ?? parentOf(path), anchor });
  }

  private openCreateMenu(folder: string, x: number, y: number, anchor?: HTMLElement) {
    const groups: MenuGroup[] = anchor
      ? [{ items: newItems('new', documentKinds) }]
      : // Beside the nodes, not from a button: everything that can be created.
        [{ items: newItems('new', [...documentKinds, 'folder']) }];
    if (folder) {
      groups[0].label = texts.insideFolder(nameOf(folder));
      groups.push({ label: texts.atProjectRoot, items: newItems('new-root', documentKinds) });
    }
    this.openMenu({ label: texts.newDocument, groups: () => groups, x, y, folder, anchor });
  }

  private toggleMenu(event: MouseEvent, open: (x: number, y: number, anchor: HTMLElement) => void) {
    const button = event.currentTarget as HTMLElement;
    if (this.menu?.anchor === button) {
      this.menu = undefined;
      return;
    }
    const { left = 0, bottom = 0 } = button.getBoundingClientRect?.() ?? {};
    open(left, bottom, button);
  }

  private choose(choice: string, menu: OpenMenu) {
    const { path, folder } = menu;
    // The id of a tag may hold a colon.
    const at = choice.indexOf(':');
    const action = at < 0 ? choice : choice.slice(0, at);
    const value = at < 0 ? '' : choice.slice(at + 1);
    const kind = value as NewKind;
    if (action === 'filter') this.toggleFilter(value);
    else if (action === 'sort') this.sortBy(value as Order);
    else if (action === 'manage-tags') this.openTagDialog({ kind: 'list' });
    else if (action === 'new') this.startDraft(kind, folder);
    else if (action === 'new-root') this.startDraft(kind, '');
    else if (path === undefined) return;
    else if (action === 'tags') this.openTagsMenu(menu);
    else if (action === 'tag') this.toggleTag(path, value);
    else if (action === 'new-tag') this.newTagDialog(path);
    else if (action === 'text') this.giveText(path);
    else if (action === 'open') this.activate(path);
    else if (action === 'rename') this.startRename(path);
    else if (action === 'move' || action === 'trash') this.ask(action, path);
    else if (kind !== 'folder') this.relocate(path, join(parentOf(path), splitName(nameOf(path))[0] + extensions[kind]), this.focusedPath() === path);
  }

  // Questions.

  private ask(kind: Question['kind'], path: EntryPath) {
    if (!this.index.has(path)) return;
    this.note = '';
    this.origin = document.activeElement as HTMLElement | null;
    this.destination = kind === 'move' ? (this.destinations(path)[0]?.path ?? '') : '';
    this.question = { kind, path };
  }

  private closeQuestion() {
    this.dialog?.close?.();
    this.question = undefined;
    this.tagDialog = undefined;
    this.shownDialog = undefined;
  }

  private cancelQuestion() {
    const dialog = this.tagDialog;
    // Back to the list the user came from.
    if (dialog?.kind === 'delete') this.tagDialog = { kind: 'list', focus: dialog.id };
    else if (dialog?.kind === 'edit' && dialog.fromList) this.tagDialog = { kind: 'list', focus: dialog.id };
    else {
      this.closeQuestion();
      this.restoreFocus();
    }
  }

  private async answer() {
    const { question, destination } = this;
    if (!question) return;
    const { kind, path } = question;
    this.closeQuestion();
    // On the node first: what comes of the answer keeps the keyboard in the tree.
    await this.focusNode(path);
    if (kind === 'trash') this.trash(path);
    else this.relocate(path, join(destination, nameOf(path)), true);
  }

  // Events of the tree.

  private readonly onClick = (event: MouseEvent) => {
    const target = event.target as Element;
    // A second click of a double click, the chevron, the field of a rename: nothing to open.
    if (event.detail > 1 || target.closest('.ds-tree__toggle, .ds-tree__input')) return;
    const path = target.closest('.ds-tree__row')?.parentElement?.getAttribute('data-key');
    if (path) this.activate(path);
  };

  private readonly onActivate = (event: CustomEvent<{ key: string }>) => {
    // A branch must not open and close again: what a double click activates, its first click did.
    event.preventDefault();
    if (this.lastKey === 'Enter') this.activate(event.detail.key);
  };

  private readonly onTreeKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && target.classList.contains('ds-tree__item')) {
      event.preventDefault();
      return this.step(target.getAttribute('data-key')!, event.key === 'ArrowUp' ? 'before' : 'after');
    }
    const isTrash = event.key === 'Delete' || (this.mac && event.metaKey && event.key === 'Backspace');
    if (!isTrash || !target.classList.contains('ds-tree__item')) return;
    event.preventDefault();
    if (!event.repeat) this.ask('trash', target.getAttribute('data-key')!);
  };

  private readonly onRename = ({ detail: { key, label } }: CustomEvent<{ key: string; label: string }>) => {
    if (this.draft && key === draftKey(this.draft.folder)) this.createDraft(label);
    else this.rename(key, label);
  };

  private readonly onMove = ({ detail: { keys, parent, index } }: CustomEvent<{ keys: string[]; parent: string | null; index: number }>) => {
    // One node is selected at a time.
    const [from] = keys;
    if (!this.index.has(from)) return;
    const folder = parent === null ? '' : (this.contentsAt(parent) ?? parentOf(parent));
    // Dropped on a folder that is closed, it gets no place among what the user does not see.
    const isSeen = !folder || this.openFolders.includes(folder);
    const others = this.canOrder && isSeen ? this.siblingsIn(folder).filter(path => path !== from) : [];
    const place: Beside | undefined = others.length
      ? index > 0
        ? { path: others[Math.min(index, others.length) - 1], side: 'after' }
        : { path: others[0], side: 'before' }
      : undefined;
    this.relocate(from, join(folder, nameOf(from)), !!this.tree?.contains(document.activeElement), place);
  };

  /** The entries of a folder, in their order. */
  private siblingsIn(folder: string) {
    const entries = folder ? this.index.get(this.keyOf(folder))?.children : this.entries;
    return (entries ?? []).map(({ path }) => path);
  }

  /** Puts an entry before the previous one, or after the next one. */
  private step(path: string, side: Beside['side']) {
    const siblings = this.siblingsIn(parentOf(path));
    const other = siblings[siblings.indexOf(path) + (side === 'before' ? -1 : 1)];
    if (this.canOrder && this.index.has(path) && other) this.relocate(path, path, true, { path: other, side });
  }

  private readonly onFocusout = (event: FocusEvent) => {
    // The name is told after the field loses the focus: wait for it.
    if (this.draft && (event.target as Element).classList.contains('ds-tree__input')) setTimeout(() => this.dropDraft());
  };

  /** The whole name of a node that is cut. */
  private readonly onPointerOver = (event: Event) => {
    const row = (event.target as Element).closest<HTMLElement>('.ds-tree__row');
    const label = row?.querySelector<HTMLElement>('.ds-tree__label');
    if (!row) return;
    const cut = label && label.scrollWidth > label.clientWidth ? label.textContent! : '';
    const tags = this.byPath.get(row.parentElement!.getAttribute('data-key')!);
    row.title = [cut, tags && texts.tagsTitle(tags.map(tag => tag.name))].filter(Boolean).join('\n');
  };

  /** The menu of the panel, beside its nodes. */
  private readonly onContextMenu = (event: MouseEvent) => {
    if (event.defaultPrevented || (event.target as Element).closest('.ds-tree__item, input, dialog, sc-menu')) return;
    event.preventDefault();
    if (this.entries) this.openCreateMenu('', event.clientX, event.clientY);
  };

  private renderHeader() {
    const { menu, filter } = this;
    const selected = this.shownSelection;
    const actions = selected === undefined ? texts.nodeActions : texts.nodeMenu(nameOf(selected));
    return (
      <div class="sc-documents__header">
        <h2 class="sc-documents__title">{texts.documents}</h2>
        <IconButton
          icon="file-plus"
          label={texts.newDocument}
          position="bottom-right"
          aria-haspopup="menu"
          aria-expanded={String(!!menu?.anchor && !menu.path && menu.anchor.dataset.action === 'new')}
          data-action="new"
          onClick={(event: MouseEvent) => this.toggleMenu(event, (x, y, anchor) => this.openCreateMenu(this.targetFolder(), x, y, anchor))}
        />
        <IconButton icon="folder-plus" label={texts.newFolder} position="bottom-right" data-action="folder" onClick={() => this.startDraft('folder', this.targetFolder())} />
        <IconButton
          icon="ellipsis"
          label={actions}
          position="bottom-right"
          aria-haspopup="menu"
          aria-expanded={String(!!menu?.anchor && !!menu.path)}
          // Not `disabled`: what has the keyboard would lose it when the selection goes.
          aria-disabled={selected === undefined ? 'true' : undefined}
          data-action="actions"
          onClick={(event: MouseEvent) => selected !== undefined && this.toggleMenu(event, (x, y, anchor) => this.openNodeMenu(selected, x, y, anchor))}
        />
        {this.tags && (
          <IconButton
            icon="list-filter"
            label={this.viewLabel}
            position="bottom-right"
            aria-haspopup="menu"
            aria-expanded={String(menu?.anchor?.dataset.action === 'view')}
            data-action="view"
            onClick={(event: MouseEvent) => this.toggleMenu(event, (x, y, anchor) => this.openViewMenu(x, y, anchor))}
          />
        )}
        {filter.length > 0 && (
          <div class="sc-documents__filter">
            <span>{texts.activeFilter((this.tags?.tags ?? []).filter(tag => filter.includes(tag.id)).map(tag => tag.name))}</span>
            <IconButton icon="cancel" label={texts.clearFilter} position="bottom-right" data-action="unfilter" onClick={() => this.clearFilter()} />
          </div>
        )}
      </div>
    );
  }

  /** Always there, so that what appears in it is told. */
  private renderNothing() {
    const nothing = !!this.filtered && !this.filtered.found;
    return (
      <div class="sc-documents__nothing" aria-live="polite">
        {nothing && <p>{texts.nothingTagged(this.filter.length > 1)}</p>}
        {nothing && (
          <ds-trigger class="sc-documents__first" type="button" mods="stl-2" onClick={() => this.clearFilter()}>
            {texts.clearFilter}
          </ds-trigger>
        )}
      </div>
    );
  }

  private renderTree() {
    if (!this.entries) return null;
    // A tree without a node has nothing to say.
    if (this.filtered && !this.nodes.length) return null;
    if (this.entries.length === 0 && !this.draft) {
      return (
        <div class="sc-documents__empty">
          <p>{texts.emptyProject}</p>
          <ds-trigger class="sc-documents__first" type="button" mods="stl-2" onClick={() => this.startDraft('markdown', '')}>
            {texts.createFirstDocument}
          </ds-trigger>
        </div>
      );
    }
    return (
      <div class="sc-documents__tree" onClick={this.onClick} onKeyDown={this.onTreeKeyDown} onFocusout={this.onFocusout} onPointerOver={this.onPointerOver}>
        <ds-tree
          ref={element => (this.tree = element)}
          label={texts.documents}
          labels={texts.treeLabels}
          renamable
          movable
          items={this.nodes}
          expanded={this.expandedKeys}
          selected={this.selection}
          onSelectedChange={(event: CustomEvent<{ keys: string[] }>) => (this.selected = event.detail.keys[0])}
          onExpandChange={(event: CustomEvent<{ keys: string[] }>) => (this.openFolders = event.detail.keys.map(key => this.folderAt(key)))}
          onItemActivate={this.onActivate}
          onItemRename={this.onRename}
          onItemMove={this.onMove}
          onItemContextMenu={(event: CustomEvent<{ key: string; x: number; y: number }>) => {
            event.preventDefault();
            this.openNodeMenu(event.detail.key, event.detail.x, event.detail.y);
          }}
        />
      </div>
    );
  }

  private renderQuestion() {
    const { question } = this;
    if (!question) return null;
    const { kind, path } = question;
    const entry = this.index.get(path)!;
    const name = nameOf(path);
    const dialog = {
      refElement: (element?: HTMLDialogElement) => (this.dialog = element),
      onConfirm: () => this.answer(),
      onCancel: () => this.cancelQuestion(),
    };
    if (kind === 'trash') {
      const count = entry.kind === 'folder' || entry.children?.length ? countFiles(entry.children!) : undefined;
      return (
        <Dialog {...dialog} title={entry.kind === 'folder' ? texts.trashFolderTitle(name) : texts.trashDocumentTitle(name)} action={texts.trashEntry}>
          {count && <p>{texts.trashFolderContent(count.documents, count.others)}</p>}
          <p>{texts.trashRecovery}</p>
        </Dialog>
      );
    }
    return (
      <Dialog {...dialog} title={texts.moveTitle(name)} action={texts.move}>
        <div
          class="sc-documents__folders"
          role="radiogroup"
          aria-labelledby="sc-documents-dialog-title"
          // A form without a submit button does not submit itself from a radio button.
          onKeyDown={(event: KeyboardEvent) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            this.answer();
          }}
        >
          {this.destinations(path).map(folder => (
            <label key={folder.path} class="sc-documents__folder" style={{ '--sc-documents-depth': String(folder.depth) }}>
              <input type="radio" name="destination" value={folder.path} checked={folder.path === this.destination} onChange={() => (this.destination = folder.path)} />
              <ds-icon type="folder-empty"></ds-icon>
              <span>{folder.name}</span>
            </label>
          ))}
        </div>
      </Dialog>
    );
  }

  private renderTagDialog() {
    const { tagDialog: dialog, tags } = this;
    if (!dialog || !tags) return null;
    return (
      <TagDialogs
        dialog={dialog}
        tags={tags.tags}
        count={dialog.kind === 'delete' ? this.countTagged(dialog.id) : 0}
        refElement={element => (this.dialog = element)}
        onConfirm={() => this.confirmTagDialog()}
        onCancel={() => this.cancelQuestion()}
        onEdit={({ id, name, color }) => this.openTagDialog({ kind: 'edit', id, name, color, fromList: true })}
        onDelete={({ id }) => this.openTagDialog({ kind: 'delete', id })}
        onNew={() => this.newTagDialog(undefined, true)}
      />
    );
  }

  render() {
    const { menu } = this;
    return (
      <Host onContextMenu={this.onContextMenu}>
        {this.renderHeader()}
        {this.renderNothing()}
        {this.renderTree()}
        {/* After the tree, so that no row moves under the pointer. Always there, so that what appears in it is told. */}
        <p class="sc-documents__note" aria-live="polite">
          {this.note}
        </p>
        {menu && (
          <sc-menu
            key={String(menu.id)}
            label={menu.label}
            groups={menu.groups()}
            x={menu.x}
            y={menu.y}
            anchor={menu.anchor}
            onScMenuSelect={(event: CustomEvent<string>) => this.choose(event.detail, menu)}
            onScMenuClose={() => this.closeMenu(menu)}
          />
        )}
        {this.renderQuestion()}
        {this.renderTagDialog()}
      </Host>
    );
  }
}
