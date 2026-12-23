import type { Tags } from '../backend';
import type { ProjectTags, Tag } from '../generated';
import { isEntryPath, isInside } from './paths';
import { fail, projectFile, type Folder, type State } from './state';

/** `.scribouille/project.json`, as src-tauri/src/project_file.rs reads it. The fields that are not here are kept. */
interface ProjectFile {
  version: number;
  tags: Record<string, Omit<Tag, 'id'>>;
  entries: Record<string, { tags?: string[] }>;
}

const readFile = ({ disk }: Folder): ProjectFile => {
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

const writeFile = ({ disk }: Folder, file: ProjectFile) => {
  disk.write(projectFile, `${JSON.stringify(file, null, 2)}\n`);
};

/** Moves the tags of an entry and of all it holds to its new path. Null: removes them. */
export const moveTags = (folder: Folder, from: string, to: string | null) => {
  const file = readFile(folder);
  const moved = Object.entries(file.entries).filter(([path]) => path === from || isInside(path, from));
  if (moved.length === 0) return;
  moved.forEach(([path]) => delete file.entries[path]);
  if (to !== null) moved.forEach(([path, entry]) => (file.entries[to + path.slice(from.length)] = entry));
  writeFile(folder, file);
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
      const { tags, entries } = readFile(await state.startIn(project));
      return {
        tags: Object.entries(tags)
          .map(([id, { name, color }]) => ({ id, name, color }))
          .sort((a, b) => a.name.localeCompare(b.name, 'fr')),
        assigned: Object.fromEntries(Object.entries(entries).flatMap(([path, entry]) => (isEntryPath(path) && entry.tags?.length ? [[path, entry.tags]] : []))),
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
      if (!folder.disk.has(path)) fail({ code: 'notFound', path });
      const file = readFile(folder);
      tags.forEach(tag => checkTag(file, tag));
      file.entries[path] = { ...file.entries[path], tags: [...new Set(tags)] };
      writeFile(folder, file);
    },
  };
};
