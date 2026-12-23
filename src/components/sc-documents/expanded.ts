// The folders the user left open, kept per project between two starts. A detail of the window, not a setting of the contract:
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
