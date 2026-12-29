import type { Tags } from '../backend';
import type { ProjectTags, Tag } from '../generated';
import { nodeAt } from './pairs';
import { isEntryPath, isInside } from './paths';
import { fail, projectFile, type Folder, type State } from './state';

/** `.scribouille/project.json`, as src-tauri/src/project_file.rs reads it. The fields that are not here are kept. */
export interface ProjectFile {
  version: number;
  tags: Record<string, Omit<Tag, 'id'>>;
  entries: Record<string, { tags?: string[]; rank?: unknown }>;
}

export const readFile = ({ disk }: Folder): ProjectFile => {
  const bytes = disk.read(projectFile);
  if (!bytes) return { version: 1, tags: {}, entries: {} };
  let file: Partial<ProjectFile> | null;
  try {
    file = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return fail({ code: 'projectFileInvalid' });
  }
  const version = file?.version;
  if (typeof version !== 'number') return fail({ code: 'projectFileInvalid' });
  if (version > 1) fail({ code: 'projectFileTooRecent' });
  return { tags: {}, entries: {}, ...file, version };
};

export const writeFile = ({ disk }: Folder, file: ProjectFile) => {
  disk.write(projectFile, `${JSON.stringify(file, null, 2)}\n`);
};

/** Changes the file, which is written only when something changed. */
export const updateFile = (folder: Folder, change: (file: ProjectFile) => void) => {
  const file = readFile(folder);
  const before = JSON.stringify(file);
  change(file);
  if (JSON.stringify(file) !== before) writeFile(folder, file);
};

/** Moves what is known of an entry and of all it holds to its new path. Null: removes it. */
export const relocate = (file: ProjectFile, from: string, to: string | null) => {
  const moved = Object.entries(file.entries).filter(([path]) => path === from || isInside(path, from));
  moved.forEach(([path]) => delete file.entries[path]);
  if (to !== null) moved.forEach(([path, entry]) => (file.entries[to + path.slice(from.length)] = entry));
};

export const simulateTags = (state: State): Tags => {
  const checkName = (file: ProjectFile, name: string, id?: string) => {
    if (name === '' || name !== name.trim()) fail({ code: 'invalidArgument', name: 'name' });
    const hasName = (tag: Omit<Tag, 'id'>) => tag.name.toLowerCase() === name.toLowerCase();
    // Two tags may have one name after a synchronisation: each can still be changed.
    const kept = id !== undefined && hasName(file.tags[id]);
    if (!kept && Object.values(file.tags).some(hasName)) fail({ code: 'tagExists', name });
  };

  const checkTag = (file: ProjectFile, id: string) => {
    if (!Object.hasOwn(file.tags, id)) fail({ code: 'tagNotFound' });
  };

  return {
    async list(project): Promise<ProjectTags> {
      const folder = await state.startIn(project);
      const { tags, entries } = readFile(folder);
      const assigned: Record<string, string[]> = {};
      for (const [path, entry] of Object.entries(entries)) {
        if (!isEntryPath(path) || !entry.tags?.length) continue;
        // Those of the folder of a pair go with its document.
        const at = folder.disk.has(path) ? nodeAt(folder.disk, path).path : path;
        assigned[at] = [...new Set([...(at === path ? entry.tags : (assigned[at] ?? [])), ...(at === path ? (assigned[at] ?? []) : entry.tags)])];
      }
      return {
        tags: Object.entries(tags)
          .map(([id, { name, color }]) => ({ id, name, color }))
          .sort((a, b) => a.name.localeCompare(b.name, 'fr')),
        assigned,
      };
    },
    async create(project, name, color) {
      const folder = await state.startIn(project);
      const file = readFile(folder);
      checkName(file, name);
      const id = crypto.randomUUID();
      file.tags[id] = { name, color };
      writeFile(folder, file);
      return { id, name, color };
    },
    async update(project, { id, name, color }) {
      const folder = await state.startIn(project);
      const file = readFile(folder);
      checkTag(file, id);
      checkName(file, name, id);
      file.tags[id] = { ...file.tags[id], name, color };
      writeFile(folder, file);
    },
    async delete(project, id) {
      const folder = await state.startIn(project);
      const file = readFile(folder);
      checkTag(file, id);
      delete file.tags[id];
      Object.values(file.entries).forEach(entry => (entry.tags = entry.tags?.filter(tag => tag !== id)));
      writeFile(folder, file);
    },
    async assign(project, path, tags) {
      const folder = await state.startIn(project, path);
      const node = nodeAt(folder.disk, path);
      const file = readFile(folder);
      tags.forEach(tag => checkTag(file, tag));
      if (node.hasFolder && file.entries[node.folder!]) file.entries[node.folder!].tags = [];
      file.entries[node.path] = { ...file.entries[node.path], tags: [...new Set(tags)] };
      writeFile(folder, file);
    },
  };
};
