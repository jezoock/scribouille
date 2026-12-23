// The tags of the entries: how they are ordered, and which entries a filter shows. No state, no page.
import type { Entry, EntryPath, ProjectTags, Tag, TagColor, TagId } from '../../backend/generated';

/** In the order they are offered: the first one that no tag has is the color of a new tag. */
export const tagColors: readonly TagColor[] = ['blue', 'orange', 'green', 'purple', 'red', 'gray'];

export const defaultColor = (tags: Tag[]): TagColor => tagColors.find(color => !tags.some(tag => tag.color === color)) ?? tagColors[0];

const collator = new Intl.Collator('fr', { numeric: true });

export const compareTags = (a: Tag, b: Tag) => collator.compare(a.name, b.name) || collator.compare(a.id, b.id);

/** Two tags of a project cannot have names that only differ by their case (TAG-2). */
export const sameName = (a: string, b: string) => a.normalize('NFC').toLocaleLowerCase('fr') === b.normalize('NFC').toLocaleLowerCase('fr');

/** The tags of each path that has some, in the order of their names. An id that no tag has is left out. */
export const tagsByPath = ({ tags, assigned }: ProjectTags) => {
  const sorted = [...tags].sort(compareTags);
  return new Map(
    Object.entries(assigned).flatMap(([path, ids]): [EntryPath, Tag[]][] => {
      const of = sorted.filter(tag => ids!.includes(tag.id));
      return of.length ? [[path, of]] : [];
    }),
  );
};

/** Whether the entry itself has one of these tags: one is enough. */
export const hasOneOf = (tags: Tag[] | undefined, wanted: readonly TagId[]) => !!tags?.some(tag => wanted.includes(tag.id));

export interface Filtered {
  /** The paths the tree shows. */
  shown: Set<EntryPath>;
  /** The folders to open, so that what is shown in them is seen. */
  open: EntryPath[];
  /** Whether something has one of the tags. */
  found: boolean;
}

/**
 * What a filter shows: the entries that have one of the tags, a folder with all it holds, and the folders that lead to them. `kept`
 * are shown too: what the user made or changed since the filter was set.
 */
export const filterEntries = (entries: Entry[], byPath: Map<EntryPath, Tag[]>, wanted: readonly TagId[], kept: readonly EntryPath[] = []): Filtered => {
  const shown = new Set<EntryPath>();
  const open: EntryPath[] = [];
  let found = false;
  const showAll = (entry: Entry) => {
    shown.add(entry.path);
    if (entry.kind === 'folder') entry.children.forEach(showAll);
  };
  const keep = new Set(kept);
  /** Whether the entry is shown. */
  const visit = (entry: Entry): boolean => {
    if (hasOneOf(byPath.get(entry.path), wanted)) {
      found = true;
      showAll(entry);
      if (entry.kind === 'folder') open.push(entry.path);
      return true;
    }
    // Every child is visited, whatever the first ones say.
    const leads = entry.kind === 'folder' && entry.children.map(visit).includes(true);
    if (leads) open.push(entry.path);
    if (leads || keep.has(entry.path)) shown.add(entry.path);
    return shown.has(entry.path);
  };
  entries.forEach(visit);
  return { shown, open, found };
};
