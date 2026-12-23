// The names of the entries of a project, as the user reads them. No state, no page.
import { documentTypes, type DocumentType } from './backend/generated';

export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** The name without its extension, then the extension with its dot, or ''. */
export const splitName = (name: string): [string, string] => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
};

/** The type the application gives to a file of this name, as the backend does (DOC-2). */
export const typeOfName = (name: string): DocumentType | null => documentTypes[splitName(name)[1].slice(1).toLowerCase()] ?? null;

/** The name of a document without the extension that says its type, when the rest still is a name by itself. */
export const shortNameOf = (name: string) => {
  const [short] = splitName(name);
  return typeOfName(name) && short === short.trim() && !typeOfName(short) ? short : name;
};
