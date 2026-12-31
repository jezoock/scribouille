// What the tree shows of the entries of a project, and the names and paths it asks the backend for. No state, no page.
import type { Components } from 'dot-stash';
import type { DocumentType, Entry, EntryPath, Tag } from '../../backend/generated';
import { kindOf } from '../../document-types';
import { fr as texts } from '../../i18n/fr';
import { compareEntries, compareNames, contentsOf, isWithin, missingPluginOf, nameOf, shortNameOf, splitName, typeOfName } from '../../names';
import { compareTags } from './tags';

export type TreeNode = Exclude<Components.DsTree['items'], string | undefined>[number];
type Badge = NonNullable<TreeNode['badges']>[number];

export type NewKind = DocumentType | 'folder';

/** An entry being created: a node of the tree that is not on the disk yet. */
export interface Draft {
  /** The folder it is created in: '' for the project. */
  folder: string;
  kind: NewKind;
  /** The entry it comes after, with the free order. */
  after?: EntryPath;
  /** The name the user typed, while it is being created. */
  name?: string;
}

/** The extension of the new documents of a type, with its dot. */
export const extensionOf = (type: DocumentType) => `.${kindOf(type).extensions[0]}`;

/** No entry has a hidden name: this one is free for the draft. */
const draftName = '.new';

/** The folder that holds an entry: '' for the project. */
export const parentOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0));

export const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

export const draftKey = (folder: string) => join(folder, draftName);

/** The folders around an entry, the outermost first. */
export const ancestorsOf = (path: string): string[] => {
  const parent = parentOf(path);
  return parent ? [...ancestorsOf(parent), parent] : [];
};

/** The name of a new entry, from what the user typed: a document gets the extension of the type chosen, unless one was typed. */
export const newName = (typed: string, kind: NewKind) => (kind === 'folder' || typeOfName(typed) ? typed : typed + extensionOf(kind));

/**
 * The name a file or a folder gets when the user types one in the place of its label. A document keeps its extension unless another
 * one that the application edits is typed: a rename never makes it a file that cannot be opened. Another file keeps its own when
 * none is typed. So does the document of a plugin that is not there.
 */
export const renamedTo = (entry: Entry, typed: string) => {
  if (entry.kind === 'folder') return typed;
  const [, extension] = splitName(nameOf(entry.path));
  const isDocument = entry.type || missingPluginOf(entry.path);
  if (isDocument ? typeOfName(typed) || typed.endsWith(extension) : /\.[a-z][a-z0-9]{0,7}$/i.test(typed)) return typed;
  return typed + extension;
};

const shortName = (entry: Entry) => (entry.kind === 'folder' ? nameOf(entry.path) : shortNameOf(nameOf(entry.path)));

/** By the first tag, those without one last. */
const compareFirstTags = (a?: Tag[], b?: Tag[]) => (a && b ? compareTags(a[0], b[0]) : Number(!a) - Number(!b));

/** `free` is the one of the project, which the user makes by moving the entries. */
export type Order = 'free' | 'name' | 'tag';

/** By name and by tag, the folders come first. By tag, those of the first tag come first, then those of the next one. */
export const sortEntries = (entries: Entry[], order: Order, tags?: Map<EntryPath, Tag[]>) => {
  if (order === 'free') return entries;
  if (order === 'name') return [...entries].sort(compareEntries);
  return [...entries].sort((a, b) => Number(a.kind === 'file') - Number(b.kind === 'file') || compareFirstTags(tags?.get(a.path), tags?.get(b.path)) || compareNames(a, b));
};

const fold = (label: string) => label.normalize('NFC').toLocaleLowerCase('fr');

/**
 * The label of each entry of a folder, by path: the name, without the extension of a document unless two entries of the folder
 * would then look the same.
 */
export const labelsOf = (entries: Entry[]) => {
  const uses = new Map<string, number>();
  for (const entry of entries) {
    const label = fold(shortName(entry));
    uses.set(label, (uses.get(label) ?? 0) + 1);
  }
  return new Map(
    entries.map(entry => {
      const label = shortName(entry);
      return [entry.path, uses.get(fold(label))! > 1 ? nameOf(entry.path) : label];
    }),
  );
};

/** Every entry of the tree, by path. */
export const indexEntries = (entries: Entry[], index = new Map<EntryPath, Entry>()) => {
  for (const entry of entries) {
    index.set(entry.path, entry);
    if (entry.children) indexEntries(entry.children, index);
  }
  return index;
};

/** A badge the stylesheet hides: it is read as a part of the name of the node, and marks its row. */
const mark = (type: 'kind' | 'current' | 'locked' | 'tags', label: string) => ({ label, type: `sc-${type}` }) as unknown as Badge;

const badgesOf = (entry: Entry, current?: EntryPath, tags?: Tag[]): Badge[] => {
  const badges: Badge[] = [];
  if (entry.kind === 'file') {
    if (!entry.type) badges.push(mark('locked', texts.notEditableBadge));
    else if (entry.type !== 'markdown') badges.push(mark('kind', kindOf(entry.type).label.toLocaleLowerCase('fr')));
    if (entry.path === current) badges.push(mark('current', texts.currentBadge));
  }
  // Seen: a mark of their color. Their names are read, and shown on the row that has the keyboard.
  if (tags) badges.push(mark('tags', texts.tagsBadge), ...tags.map(tag => ({ label: tag.name, type: `tag-${tag.color}` }) as unknown as Badge));
  return badges;
};

const draftNode = ({ folder, kind, name }: Draft): TreeNode => ({
  key: draftKey(folder),
  label: name ?? '',
  icon: kind === 'folder' ? 'folder-empty' : kindOf(kind).icon,
  disabled: name !== undefined,
  ...(kind === 'folder' && { children: [] }),
});

export interface NodeOptions {
  current?: EntryPath;
  draft?: Draft;
  tags?: Map<EntryPath, Tag[]>;
  order?: Order;
  /** What a filter leaves. Without it, everything is shown. */
  shown?: Set<EntryPath>;
}

/** The nodes of `ds-tree` for the entries of a project: their keys are the paths. */
export const toNodes = (entries: Entry[], { current, draft, tags, order = 'free', shown }: NodeOptions = {}): TreeNode[] => {
  // The folder of a draft is shown, whatever the filter says.
  const isShown = (entry: Entry) => !shown || shown.has(entry.path) || (!!draft && isWithin(draft.folder, folderOf(entry) ?? entry.path));
  /** Undefined for what has no chevron. A document has one with the draft of its first child. */
  const childrenOf = (entry: Entry) => {
    const folder = folderOf(entry);
    return folder && (entry.children || folder === draft?.folder) ? { children: level(entry.children ?? [], folder) } : undefined;
  };
  const level = (entries: Entry[], folder: string): TreeNode[] => {
    // Of all the entries, so that a filter changes no label.
    const labels = labelsOf(entries);
    const visible = sortEntries(entries, order, tags).filter(isShown);
    const nodes = visible.map((entry): TreeNode => ({
      key: entry.path,
      label: labels.get(entry.path)!,
      icon: entry.kind === 'folder' ? 'folder-empty' : entry.type ? kindOf(entry.type).icon : 'file-other',
      badges: badgesOf(entry, current, tags?.get(entry.path)),
      ...childrenOf(entry),
    }));
    if (draft?.folder === folder) {
      // Where it will be, or else where the user looks: first among the folders, or first among the files.
      const before = visible.findIndex(entry => entry.path === draft.after);
      const file = draft.kind === 'folder' ? 0 : visible.findIndex(entry => entry.kind === 'file');
      nodes.splice(before >= 0 ? before + 1 : file >= 0 ? file : nodes.length, 0, draftNode(draft));
    }
    return nodes;
  };
  return level(entries, '');
};

/** The folder a new entry goes in when it is made inside another one. For a document, it may not exist yet. */
export const folderOf = (entry: Entry): EntryPath | null => (entry.kind === 'folder' ? entry.path : entry.folder);

/** What moves with an entry: itself, and the folder of a pair. */
export const partsOf = (entry: Entry, to: EntryPath | null): { from: EntryPath; to: EntryPath | null }[] => {
  const folder = contentsOf(entry);
  const parts = [{ from: entry.path, to }];
  if (folder && folder !== entry.path) parts.push({ from: folder, to: to && join(parentOf(to), splitName(nameOf(to))[0]) });
  return parts.filter(part => part.from !== part.to);
};

/** The paths after a move of `from` to `to`, or after it went to the trash (`to` null). */
export const remap = (paths: string[], from: string, to: string | null) => paths.flatMap(path => (!isWithin(path, from) ? [path] : to ? [to + path.slice(from.length)] : []));

/** What entries hold, at any depth: documents, and files that are not. */
export const countFiles = (entries: Entry[]): { documents: number; others: number } =>
  entries.reduce(
    (total, entry) => {
      if (entry.kind === 'file') total[entry.type ? 'documents' : 'others']++;
      const inside = countFiles(entry.children ?? []);
      return { documents: total.documents + inside.documents, others: total.others + inside.others };
    },
    { documents: 0, others: 0 },
  );

/** The folders in the order of the tree, with their depth from 0. */
export const listFolders = (entries: Entry[], order: Order, depth = 0): { path: EntryPath; name: string; depth: number }[] =>
  sortEntries(entries, order === 'free' ? 'free' : 'name').flatMap(entry => {
    const path = contentsOf(entry);
    return path === null ? [] : [{ path, name: nameOf(path), depth }, ...listFolders(entry.children ?? [], order, depth + 1)];
  });
