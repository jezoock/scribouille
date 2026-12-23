// The folders the user left open and the order of the tree, kept per project between two starts. A detail of the window, not a setting of the contract:
// what is read may be anything, and nothing depends on it.
import type { ProjectId } from '../../backend/generated';

const keyOf = (project: ProjectId) => `sc-expanded:${project}`;

export const loadExpanded = (project: ProjectId): string[] => {
  try {
    const value: unknown = JSON.parse(globalThis.localStorage?.getItem(keyOf(project)) ?? '[]');
    return Array.isArray(value) ? value.filter(path => typeof path === 'string') : [];
  } catch {
    return [];
  }
};

export const saveExpanded = (project: ProjectId, paths: string[]) => {
  try {
    const value = JSON.stringify(paths);
    // Nothing is written until a folder is opened.
    if (value !== (globalThis.localStorage?.getItem(keyOf(project)) ?? '[]')) globalThis.localStorage?.setItem(keyOf(project), value);
  } catch {
    // Without storage, the folders are closed at the next start.
  }
};

/** The order of the tree, kept as the open folders are: by name, or by tag. */
const sortKeyOf = (project: ProjectId) => `sc-sort:${project}`;

export const loadSortByTag = (project: ProjectId) => {
  try {
    return globalThis.localStorage?.getItem(sortKeyOf(project)) === 'tag';
  } catch {
    return false;
  }
};

export const saveSortByTag = (project: ProjectId, byTag: boolean) => {
  try {
    globalThis.localStorage?.setItem(sortKeyOf(project), byTag ? 'tag' : 'name');
  } catch {
    // Without storage, the next start sorts by name.
  }
};
