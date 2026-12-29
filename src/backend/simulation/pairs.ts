import { splitName, typeOfName } from '../../names';
import { documentTypes, type EntryPath } from '../generated';
import type { Disk } from './disk';
import { isEntryPath, parentOf } from './paths';
import { fail } from './state';

/** An entry of a folder as the tree shows it: a document and the folder of its name are one, as in src-tauri/src/pairs.rs. */
export interface Node {
  /** The one of the document of a pair. */
  path: EntryPath;
  kind: 'folder' | 'file';
  /** Where its children go: null when it cannot have any. */
  folder: EntryPath | null;
  /** Whether `folder` exists. */
  hasFolder: boolean;
}

const extensions = Object.keys(documentTypes);

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** The folder of a document, that exists or not. */
export const folderOf = (path: string) => path.slice(0, path.length - splitName(nameOf(path))[1].length);

/** The document that makes a pair with a folder of this path, among these entries. */
export const documentOf = (folder: string, paths: string[]): string | undefined => {
  const order = (path: string) => extensions.indexOf(splitName(path)[1].slice(1).toLowerCase());
  return paths.filter(path => typeOfName(nameOf(path)) && folderOf(path) === folder).sort((a, b) => order(a) - order(b) || (a < b ? -1 : 1))[0];
};

/** What a folder would show with these entries. */
export const nodesOf = (paths: string[], isFolder: (path: string) => boolean): Node[] =>
  paths.flatMap((path): Node[] => {
    if (isFolder(path)) return documentOf(path, paths) ? [] : [{ path, kind: 'folder', folder: path, hasFolder: true }];
    const folder = folderOf(path);
    const holds = documentOf(folder, paths) === path && isEntryPath(folder) && (!paths.includes(folder) || isFolder(folder));
    return [{ path, kind: 'file', folder: holds ? folder : null, hasFolder: holds && paths.includes(folder) }];
  });

export const childrenOf = (disk: Disk, folder: string) => disk.paths().filter(path => parentOf(path) === folder && isEntryPath(path));

/** The entry that has this path, either one for a pair. */
export const nodeAt = (disk: Disk, path: string): Node => {
  if (!disk.has(path)) fail({ code: 'notFound', path });
  const nodes = nodesOf(childrenOf(disk, parentOf(path)), each => disk.isFolder(each));
  return nodes.find(node => node.path === path) ?? nodes.find(node => node.hasFolder && node.folder === path)!;
};
