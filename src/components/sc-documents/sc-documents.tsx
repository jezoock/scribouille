import { Component, Element, Event, EventEmitter, Host, Listen, Method, Prop, State, Watch, forceUpdate, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import { BackendError, toBackendError } from '../../backend/errors';
import type { Entry, EntryPath, Project, ProjectChange } from '../../backend/generated';
import { fr as texts } from '../../i18n/fr';
import { nameOf, splitName } from '../../names';
import type { EntryMovedDetail, ErrorDetail, OpenDocumentDetail } from '../../zones';
import { IconButton } from '../icon-button';
import { isMac } from '../sc-app/shortcuts';
import type { MenuGroup, MenuItem } from '../sc-menu/sc-menu';
import { Dialog } from './dialog';
import { loadExpanded, saveExpanded } from './expanded';
import {
  ancestorsOf,
  countFiles,
  draftKey,
  extensions,
  indexEntries,
  isWithin,
  join,
  listFolders,
  newName,
  parentOf,
  remap,
  renamedTo,
  toNodes,
  type Draft,
  type NewKind,
  type TreeNode,
} from './nodes';

interface OpenMenu {
  id: number;
  label: string;
  groups: MenuGroup[];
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
  /** What `ds-tree` shows, and what it was made from: it reads new items each time they are given. */
  private nodes: TreeNode[] = [];
  private nodesFrom: unknown[] = [];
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
  @State() expanded: string[] = [];
  @State() selected?: string;
  @State() draft?: Draft;
  /** Why what the user activated does not open. */
  @State() note = '';
  @State() menu?: OpenMenu;
  @State() question?: Question;
  /** The folder chosen in the question of a move: '' for the project. */
  @State() destination = '';

  @Event() scOpenDocument!: EventEmitter<OpenDocumentDetail>;
  @Event() scEntryMoved!: EventEmitter<EntryMovedDetail>;
  @Event() scError!: EventEmitter<ErrorDetail>;

  componentWillLoad() {
    this.expanded = loadExpanded(this.project.id);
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
    const from = [this.entries, this.current, this.draft];
    if (from.some((value, at) => value !== this.nodesFrom[at])) {
      this.nodesFrom = from;
      this.nodes = toNodes(this.entries ?? [], { current: this.current, draft: this.draft });
    }
    if (this.selection[0] !== this.selected) this.selection = this.selected === undefined ? [] : [this.selected];
  }

  componentDidRender() {
    const { dialog } = this;
    if (dialog && !dialog.open) {
      dialog.showModal?.();
      // The answer that changes nothing has the keyboard first; a move starts at its choice.
      this.focusWhenReady(dialog.querySelector<HTMLElement>('input:checked, [data-answer="cancel"]'));
    }
    this.afterRender.splice(0).forEach(resolve => resolve());
  }

  /** Another zone created an entry: the backend does not tell what the application does. */
  @Method()
  async readAgain() {
    await this.refresh();
  }

  @Watch('current')
  onCurrentChange() {
    this.revealCurrent();
  }

  @Watch('expanded')
  onExpandedChange() {
    saveExpanded(this.project.id, this.entries ? this.expanded.filter(path => this.index.get(path)?.kind === 'folder') : this.expanded);
  }

  @Listen('keydown', { capture: true })
  onAnyKey(event: KeyboardEvent) {
    this.lastKey = event.key;
  }

  /** What a double click activates does not come from an Enter typed before it. */
  @Listen('pointerdown', { capture: true })
  onAnyPointer() {
    this.lastKey = undefined;
  }

  /** A menu or a question over a panel that folds or moves would be left alone on the screen, or lost with it. */
  @Listen('resize', { target: 'window' })
  onResize() {
    this.menu = undefined;
    if (this.question) this.cancelQuestion();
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
        const entries = await this.backend.documents.tree(this.project.id);
        if (!this.stale && !this.gone) this.apply(entries);
      } catch (reason) {
        if (this.stale) continue;
        this.afterRead.splice(0).forEach(run => run());
        this.report(reason, texts.treeUnread);
      }
    }
    this.reading = undefined;
  }

  private apply(entries: Entry[]) {
    const hadFocus = this.host.contains(document.activeElement);
    this.entries = entries;
    this.index = indexEntries(entries);
    this.afterRead.splice(0).forEach(run => run());
    // What was about an entry that is gone goes with it.
    if (this.selected !== undefined && !this.index.has(this.selected)) this.selected = undefined;
    // The document of the middle may come back: it is then shown again.
    if (this.revealed !== undefined && !this.index.has(this.revealed)) this.revealed = undefined;
    if (this.draft?.folder && !this.index.has(this.draft.folder)) this.draft = undefined;
    if (this.menu?.path && !this.index.has(this.menu.path)) this.menu = undefined;
    if (this.question && !this.index.has(this.question.path)) this.closeQuestion();
    this.revealCurrent();
    // `ds-tree` keeps the keyboard when a node goes away, not when the whole tree does.
    if (hadFocus)
      this.rendered().then(() => {
        if (!this.host.contains(document.activeElement)) this.focusNode();
      });
  }

  private report(reason: unknown, context?: string) {
    // The project closed meanwhile: there is nothing to tell.
    if (this.gone || toBackendError(reason).details.code === 'projectNotOpen') return;
    this.scError.emit({ reason, context });
  }

  // The state of the tree.

  private expand(paths: string[]) {
    if (paths.some(path => !this.expanded.includes(path))) this.expanded = unique([...this.expanded, ...paths]);
  }

  private revealCurrent() {
    const path = this.current;
    if (path === this.revealed || (path !== undefined && !this.index.has(path))) return;
    this.revealed = path;
    if (path === undefined) return;
    this.expand(ancestorsOf(path));
    this.selected = path;
    this.rendered().then(() => this.tree?.reveal?.(path));
  }

  /** The folder a new entry goes in: the one selected, or the one of the document selected. */
  private targetFolder() {
    const entry = this.selected === undefined ? undefined : this.index.get(this.selected);
    return !entry ? '' : entry.kind === 'folder' ? entry.path : parentOf(entry.path);
  }

  private activate(path: string) {
    const entry = this.index.get(path);
    if (!entry) return;
    this.note = '';
    this.selected = path;
    if (entry.kind === 'folder') this.expanded = this.expanded.includes(path) ? this.expanded.filter(other => other !== path) : [...this.expanded, path];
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

  private async focusNode(path?: string) {
    await this.rendered();
    // A menu or a question opened meanwhile has the keyboard.
    if (!this.focusIsHere() || this.menu || this.question) return;
    if (this.tree) await this.tree.setFocus?.(path);
    else this.focusWhenReady(this.host.querySelector<HTMLElement>('.sc-documents__first'));
  }

  private async restoreFocus() {
    const { origin } = this;
    await this.rendered();
    if (!this.focusIsHere()) return;
    if (origin?.isConnected && this.host.contains(origin) && !this.tree?.contains(origin)) origin.focus();
    else {
      const path = origin?.getAttribute('data-key');
      await this.focusNode(path && this.index.has(path) ? path : this.selected);
    }
  }

  /** A tooltip left under the pointer would cover what opens, and take its first Escape. */
  private hideTooltips() {
    this.host.querySelectorAll('.sc-documents__header ds-tooltip').forEach(tooltip => tooltip.dispatchEvent(new CustomEvent('request_tooltipHide_event')));
  }

  // Creating.

  private async startDraft(kind: NewKind, folder: string) {
    // One creation at a time: the last one is still under way.
    if (this.draft?.name !== undefined) return;
    this.note = '';
    this.hideTooltips();
    this.origin = document.activeElement as HTMLElement | null;
    this.expand(ancestorsOf(draftKey(folder)));
    this.draft = { folder, kind };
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
      } catch (reason) {
        this.report(reason, texts.createFailed(name));
      }
      await this.refresh(() => {
        this.draft = undefined;
        if (!created) return;
        this.expand(ancestorsOf(path));
        this.selected = path;
      });
      if (!created) return this.restoreFocus();
      await this.focusNode(path);
      if (draft.kind !== 'folder' && !this.gone) this.scOpenDocument.emit({ path });
    });
  }

  // Renaming, moving, trashing.

  /** The changes go to the disk one after the other, in the order the user made them. */
  private operate(change: () => Promise<void>) {
    this.queue = this.queue.then(change).catch(reason => this.report(reason));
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

  private relocate(from: EntryPath, to: EntryPath, keepFocus: boolean) {
    if (from === to) return;
    this.note = '';
    this.operate(async () => {
      if (!(await this.save()) || this.gone) return;
      try {
        await this.backend.documents.move(this.project.id, from, to);
      } catch (reason) {
        this.report(reason, texts.moveFailed(nameOf(from)));
        return this.refresh();
      }
      this.scEntryMoved.emit({ from, to });
      await this.refresh(() => {
        // What was open stays open at its new place, and the destination shows what it got.
        this.expanded = unique([...this.expanded, ...remap(this.expanded, from, to), ...ancestorsOf(to)]);
        if (this.selected !== undefined) this.selected = remap([this.selected], from, to)[0];
      });
      if (keepFocus) await this.focusNode(to);
    });
  }

  private trash(path: EntryPath) {
    this.note = '';
    this.operate(async () => {
      if (!(await this.save()) || this.gone) return;
      try {
        await this.backend.documents.trash(this.project.id, path);
      } catch (reason) {
        this.report(reason, texts.trashFailed(nameOf(path)));
        return this.refresh();
      }
      this.scEntryMoved.emit({ from: path, to: null });
      await this.refresh(() => {
        if (this.selected !== undefined && isWithin(this.selected, path)) this.selected = undefined;
      });
    });
  }

  // Menus.

  private openMenu(menu: Omit<OpenMenu, 'id'>) {
    this.hideTooltips();
    this.menu = { ...menu, id: ++this.menus };
  }

  /** The folders an entry can be moved to: '' for the project, under its name. */
  private destinations(path: EntryPath) {
    return [{ path: '', name: this.project.name, depth: 0 }, ...listFolders(this.entries ?? []).map(folder => ({ ...folder, depth: folder.depth + 1 }))].filter(
      folder => folder.path !== parentOf(path) && !isWithin(folder.path, path),
    );
  }

  private openNodeMenu(path: EntryPath, x: number, y: number, anchor?: HTMLElement) {
    const entry = this.index.get(path);
    if (!entry) return;
    const changes: MenuItem[] = [{ id: 'rename', label: texts.renameEntry, hint: 'F2', shortcut: 'F2' }];
    if (this.destinations(path).length > 0) changes.push({ id: 'move', label: texts.moveEntry });
    const groups: MenuGroup[] = [{ items: changes }];
    if (entry.kind === 'folder') groups.unshift({ items: newItems('new', [...documentKinds, 'folder']) });
    else if (entry.type) {
      groups.unshift({ items: [{ id: 'open', label: texts.openEntry }] });
      groups.push({ label: texts.documentType, items: documentKinds.map(kind => ({ id: `type:${kind}`, label: texts.typeNames[kind], checked: entry.type === kind })) });
    }
    const [hint, shortcut] = this.mac ? ['⌘⌫', 'Meta+Backspace'] : [texts.deleteKey, 'Delete'];
    groups.push({ items: [{ id: 'trash', label: texts.trashEntry, hint, shortcut }] });
    this.openMenu({ label: texts.nodeMenu(nameOf(path)), groups, x, y, path, folder: entry.kind === 'folder' ? path : parentOf(path), anchor });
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
    this.openMenu({ label: texts.newDocument, groups, x, y, folder, anchor });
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

  private choose(choice: string, { path, folder }: OpenMenu) {
    const [action, kind] = choice.split(':') as [string, NewKind];
    if (action === 'new') this.startDraft(kind, folder);
    else if (action === 'new-root') this.startDraft(kind, '');
    else if (path === undefined) return;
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
  }

  private cancelQuestion() {
    this.closeQuestion();
    this.restoreFocus();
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
    const isTrash = event.key === 'Delete' || (this.mac && event.metaKey && event.key === 'Backspace');
    if (!isTrash || !target.classList.contains('ds-tree__item')) return;
    event.preventDefault();
    if (!event.repeat) this.ask('trash', target.getAttribute('data-key')!);
  };

  private readonly onRename = ({ detail: { key, label } }: CustomEvent<{ key: string; label: string }>) => {
    if (this.draft && key === draftKey(this.draft.folder)) this.createDraft(label);
    else this.rename(key, label);
  };

  private readonly onMove = ({ detail: { keys, parent } }: CustomEvent<{ keys: string[]; parent: string | null }>) => {
    // One node is selected at a time. The order of a folder is the one of the names: only its folder changes.
    const [from] = keys;
    if (this.index.has(from)) this.relocate(from, join(parent ?? '', nameOf(from)), !!this.tree?.contains(document.activeElement));
  };

  private readonly onFocusout = (event: FocusEvent) => {
    // The name is told after the field loses the focus: wait for it.
    if (this.draft && (event.target as Element).classList.contains('ds-tree__input')) setTimeout(() => this.dropDraft());
  };

  /** The whole name of a node that is cut. */
  private readonly onPointerOver = (event: Event) => {
    const row = (event.target as Element).closest<HTMLElement>('.ds-tree__row');
    const label = row?.querySelector<HTMLElement>('.ds-tree__label');
    if (row) row.title = label && label.scrollWidth > label.clientWidth ? label.textContent! : '';
  };

  /** The menu of the panel, beside its nodes. */
  private readonly onContextMenu = (event: MouseEvent) => {
    if (event.defaultPrevented || (event.target as Element).closest('.ds-tree__item, input, dialog, sc-menu')) return;
    event.preventDefault();
    if (this.entries) this.openCreateMenu('', event.clientX, event.clientY);
  };

  private renderHeader() {
    const { selected, menu } = this;
    const actions = selected === undefined ? texts.nodeActions : texts.nodeMenu(nameOf(selected));
    return (
      <div class="sc-documents__header">
        <h2 class="sc-documents__title">{texts.documents}</h2>
        <IconButton
          icon="file-plus"
          label={texts.newDocument}
          position="bottom-right"
          aria-haspopup="menu"
          aria-expanded={String(!!menu?.anchor && !menu.path)}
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
      </div>
    );
  }

  private renderTree() {
    if (!this.entries) return null;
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
          expanded={this.expanded}
          selected={this.selection}
          onSelectedChange={(event: CustomEvent<{ keys: string[] }>) => (this.selected = event.detail.keys[0])}
          onExpandChange={(event: CustomEvent<{ keys: string[] }>) => (this.expanded = event.detail.keys)}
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
      const count = entry.kind === 'folder' ? countFiles(entry.children) : undefined;
      return (
        <Dialog {...dialog} title={count ? texts.trashFolderTitle(name) : texts.trashDocumentTitle(name)} action={texts.trashEntry}>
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

  render() {
    const { menu } = this;
    return (
      <Host onContextMenu={this.onContextMenu}>
        {this.renderHeader()}
        {this.renderTree()}
        {/* After the tree, so that no row moves under the pointer. Always there, so that what appears in it is told. */}
        <p class="sc-documents__note" aria-live="polite">
          {this.note}
        </p>
        {menu && (
          <sc-menu
            key={String(menu.id)}
            label={menu.label}
            groups={menu.groups}
            x={menu.x}
            y={menu.y}
            anchor={menu.anchor}
            onScMenuSelect={(event: CustomEvent<string>) => this.choose(event.detail, menu)}
            onScMenuClose={() => this.menu === menu && (this.menu = undefined)}
          />
        )}
        {this.renderQuestion()}
      </Host>
    );
  }
}
