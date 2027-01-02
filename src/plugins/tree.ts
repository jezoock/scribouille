// The tree of a project as a plugin gets it. No state, no page.
import type { Entry, ProjectTags } from '../backend/generated';
import { labelsOf } from '../components/sc-documents/nodes';
import { tagsByPath } from '../components/sc-documents/tags';
import { missingPluginOf } from '../names';
import type { TreeEntry } from './api';

/** The entries in their order, each with what the tree shows of it. */
export const namedTree = (entries: Entry[], tags: ProjectTags = { tags: [], assigned: {} }): TreeEntry[] => {
  const byPath = tagsByPath(tags);
  const level = (entries: Entry[]): TreeEntry[] => {
    const names = labelsOf(entries);
    return entries.map(entry => ({
      kind: entry.kind,
      path: entry.path,
      name: names.get(entry.path)!,
      type: entry.kind === 'file' ? entry.type : null,
      missingPlugin: entry.kind === 'file' ? missingPluginOf(entry.path)?.name : undefined,
      tags: byPath.get(entry.path) ?? [],
      children: level(entry.children ?? []),
    }));
  };
  return level(entries);
};
