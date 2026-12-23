// What the tree shows of the entries of a project, and the names and paths it asks the backend for. No state, no page.
import type { Components } from 'dot-stash';
import { documentTypes, type DocumentType, type Entry, type EntryPath } from '../../backend/generated';
import { fr as texts } from '../../i18n/fr';

export type TreeNode = Exclude<Components.DsTree['items'], string | undefined>[number];
type Badge = NonNullable<TreeNode['badges']>[number];

export type NewKind = DocumentType | 'folder';

/** An entry being created: a node of the tree that is not on the disk yet. */
export interface Draft {
  /** The folder it is created in: '' for the project. */
  folder: string;
  kind: NewKind;
  /** The name the user typed, while it is being created. */
  name?: string;
}

export const extensions: Record<DocumentType, string> = { markdown: '.md', screenplay: '.fountain', plain: '.txt' };

const icons: Record<DocumentType, string> = { markdown: 'file-text', screenplay: 'screenplay', plain: 'doc' };

/** No entry has a hidden name: this one is free for the draft. */
const draftName = '.new';

export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** The folder that holds an entry: '' for the project. */
export const parentOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0));

export const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

export const isWithin = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

export const draftKey = (folder: string) => join(folder, draftName);

/** The folders around an entry, the outermost first. */
export const ancestorsOf = (path: string): string[] => {
  const parent = parentOf(path);
  return parent ? [...ancestorsOf(parent), parent] : [];
};

/** The name without its extension, then the extension with its dot, or ''. */
export const splitName = (name: string): [string, string] => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
};

/** The type the application gives to a file of this name, as the backend does (DOC-2). */
export const typeOfName = (name: string): DocumentType | null => documentTypes[splitName(name)[1].slice(1).toLowerCase()] ?? null;

/** The name of a new entry, from what the user typed: a document gets the extension of the type chosen, unless one was typed. */
export const newName = (typed: string, kind: NewKind) => (kind === 'folder' || typeOfName(typed) ? typed : typed + extensions[kind]);

/**
 * The name a file or a folder gets when the user types one in the place of its label. A document keeps its extension unless another
 * one that the application edits is typed: a rename never makes it a file that cannot be opened. Another file keeps its own when
 * none is typed.
 */
export const renamedTo = (entry: Entry, typed: string) => {
  if (entry.kind === 'folder' || (entry.type ? typeOfName(typed) : /\.[a-z][a-z0-9]{0,7}$/i.test(typed))) return typed;
  return typed + splitName(nameOf(entry.path))[1];
};

const collator = new Intl.Collator('fr', { numeric: true });

/** The name without the extension that says the type, when the rest still is a name by itself. */
const shortName = (entry: Entry) => {
  const name = nameOf(entry.path);
  if (entry.kind === 'folder' || !entry.type) return name;
  const [short] = splitName(name);
  return short === short.trim() && !typeOfName(short) ? short : name;
};

/** Folders first, then files, as a French reader sorts them: 2 before 10, "Chapitre" before "Chapitre 2". */
export const sortEntries = (entries: Entry[]) =>
  [...entries].sort(
    (a, b) => Number(a.kind === 'file') - Number(b.kind === 'file') || collator.compare(shortName(a), shortName(b)) || collator.compare(nameOf(a.path), nameOf(b.path)),
  );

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
    if (entry.kind === 'folder') indexEntries(entry.children, index);
  }
  return index;
};

/** A badge the stylesheet hides: it is read as a part of the name of the node, and marks its row. */
const mark = (type: 'kind' | 'current' | 'locked', label: string) => ({ label, type: `sc-${type}` }) as unknown as Badge;

const badgesOf = (entry: Entry, current?: EntryPath): Badge[] => {
  if (entry.kind === 'folder') return [];
  const badges: Badge[] = [];
  if (!entry.type) badges.push(mark('locked', texts.notEditableBadge));
  else if (entry.type !== 'markdown') badges.push(mark('kind', texts.typeNames[entry.type].toLocaleLowerCase('fr')));
  if (entry.path === current) badges.push(mark('current', texts.currentBadge));
  return badges;
};

const draftNode = ({ folder, kind, name }: Draft): TreeNode => ({
  key: draftKey(folder),
  label: name ?? '',
  icon: kind === 'folder' ? 'folder-empty' : icons[kind],
  disabled: name !== undefined,
  ...(kind === 'folder' && { children: [] }),
});

/** The nodes of `ds-tree` for the entries of a project: their keys are the paths. */
export const toNodes = (entries: Entry[], { current, draft }: { current?: EntryPath; draft?: Draft } = {}): TreeNode[] => {
  const level = (entries: Entry[], folder: string): TreeNode[] => {
    const labels = labelsOf(entries);
    const nodes = sortEntries(entries).map(entry => ({
      key: entry.path,
      label: labels.get(entry.path)!,
      icon: entry.kind === 'folder' ? 'folder-empty' : entry.type ? icons[entry.type] : 'file-other',
      badges: badgesOf(entry, current),
      ...(entry.kind === 'folder' && { children: level(entry.children, entry.path) }),
    }));
    if (draft?.folder === folder) {
      // Where the user looks: first among the folders, or first among the files.
      const at = draft.kind === 'folder' ? 0 : entries.filter(entry => entry.kind === 'folder').length;
      nodes.splice(at, 0, draftNode(draft) as (typeof nodes)[number]);
    }
    return nodes;
  };
  return level(entries, '');
};

/** The paths after a move of `from` to `to`, or after it went to the trash (`to` null). */
export const remap = (paths: string[], from: string, to: string | null) => paths.flatMap(path => (!isWithin(path, from) ? [path] : to ? [to + path.slice(from.length)] : []));

/** What a folder holds, at any depth: documents, and files that are not. */
export const countFiles = (entries: Entry[]): { documents: number; others: number } =>
  entries.reduce(
    (total, entry) => {
      if (entry.kind === 'file') total[entry.type ? 'documents' : 'others']++;
      else {
        const inside = countFiles(entry.children);
        total.documents += inside.documents;
        total.others += inside.others;
      }
      return total;
    },
    { documents: 0, others: 0 },
  );

/** The folders in the order of the tree, with their depth from 0. */
export const listFolders = (entries: Entry[], depth = 0): { path: EntryPath; name: string; depth: number }[] =>
  sortEntries(entries).flatMap(entry => (entry.kind === 'folder' ? [{ path: entry.path, name: nameOf(entry.path), depth }, ...listFolders(entry.children, depth + 1)] : []));
