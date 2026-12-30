// The names of the entries of a project, as the user reads them. No state, no page.
import type { DocumentType, Entry, EntryPath } from './backend/generated';
import { typeOfExtension } from './document-types';

export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** The name without its extension, then the extension with its dot, or ''. */
export const splitName = (name: string): [string, string] => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
};

/** The type the application gives to a file of this name, as the backend does (DOC-2). */
export const typeOfName = (name: string): DocumentType | null => typeOfExtension(splitName(name)[1].slice(1));

/** The name of a document without the extension that says its type, when the rest still is a name by itself. */
export const shortNameOf = (name: string) => {
  const [short] = splitName(name);
  return typeOfName(name) && short === short.trim() && !typeOfName(short) ? short : name;
};

/** `path` is this folder or this document, or something under it. */
export const isWithin = (path: EntryPath, folder: EntryPath) => path === folder || path.startsWith(`${folder}/`);

/** The paths next to a document where a copy of it can go, the first one first. `label` gives what is added to its name. */
export function* copyPaths(path: EntryPath, label: (number: number) => string): Generator<EntryPath> {
  const dot = path.lastIndexOf('.');
  for (let number = 1; number < 1000; number++) yield `${path.slice(0, dot)} (${label(number)})${path.slice(dot)}`;
}

/** The folder whose content the tree shows under an entry: its own path, the folder of a pair, or none. */
export const contentsOf = (entry: Entry): EntryPath | null => (entry.kind === 'folder' ? entry.path : entry.children && entry.folder);

const collator = new Intl.Collator('fr', { numeric: true });

interface Named {
  kind: 'folder' | 'file';
  path: EntryPath;
}

const readName = ({ kind, path }: Named) => (kind === 'folder' ? nameOf(path) : shortNameOf(nameOf(path)));

/** By name, as a French reader sorts them: 2 before 10, "Chapitre" before "Chapitre 2". */
export const compareNames = (a: Named, b: Named) => collator.compare(readName(a), readName(b)) || collator.compare(nameOf(a.path), nameOf(b.path));

/** The order of the entries that nobody has moved: folders first, then files. Rust gives the same one (ORD-1). */
export const compareEntries = (a: Named, b: Named) => Number(a.kind === 'file') - Number(b.kind === 'file') || compareNames(a, b);
