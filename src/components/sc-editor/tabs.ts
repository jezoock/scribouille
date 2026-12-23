// The names of the tabs, and those that come back at the next start: a detail of the window, kept in `localStorage`.
import type { EntryPath, ProjectId } from '../../backend/generated';
import { nameOf, shortNameOf } from '../../names';

export interface TabName {
  /** Without its extension, as in the tree, unless another document only differs by it. */
  name: string;
  /** Enough of the folders to tell it from the other documents of this name. Empty when it is the only one. */
  folder: string;
}

export const tabNames = (paths: EntryPath[]): TabName[] =>
  paths.map(path => {
    const whole = nameOf(path);
    const short = shortNameOf(whole);
    const name = paths.some(other => nameOf(other) !== whole && shortNameOf(nameOf(other)) === short) ? whole : short;
    const others = paths.filter(other => other !== path && nameOf(other) === whole).map(other => other.split('/'));
    if (!others.length) return { name, folder: '' };
    const parts = path.split('/');
    let start = parts.length - 2;
    const end = (segments: string[]) => segments.slice(start - parts.length).join('/');
    while (start > 0 && others.some(other => end(other) === end(parts))) start--;
    // At the root of the project, there is no folder to say.
    return { name, folder: start < 0 ? '/' : parts.slice(start, -1).join('/') };
  });

export interface StoredTabs {
  paths: EntryPath[];
  /** The one in front. */
  front?: EntryPath;
}

const storageKey = (project: ProjectId) => `sc-tabs:${project}`;

/** The tabs of a project as they were left. None when there is nothing, or nothing that can be read. */
export const loadTabs = (project: ProjectId): StoredTabs => {
  try {
    const { paths, front } = JSON.parse(localStorage.getItem(storageKey(project)) ?? '{}') as Record<string, unknown>;
    const isPath = (value: unknown): value is EntryPath => typeof value === 'string' && value !== '';
    const known = Array.isArray(paths) ? [...new Set(paths.filter(isPath))] : [];
    return { paths: known, front: known.find(path => path === front) };
  } catch {
    return { paths: [] };
  }
};

export const saveTabs = (project: ProjectId, tabs: StoredTabs) => {
  try {
    if (tabs.paths.length) localStorage.setItem(storageKey(project), JSON.stringify(tabs));
    else localStorage.removeItem(storageKey(project));
  } catch {
    // The project then opens without its tabs: nothing to tell the user.
  }
};

/** The paths next to a document where a copy of it can go, the first one first. `label` gives what is added to its name. */
export function* copyPaths(path: EntryPath, label: (number: number) => string): Generator<EntryPath> {
  const dot = path.lastIndexOf('.');
  for (let number = 1; number < 1000; number++) yield `${path.slice(0, dot)} (${label(number)})${path.slice(dot)}`;
}
