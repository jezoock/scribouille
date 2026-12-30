// The types of document that the application edits: its own, then those of the plugins that are ready. Rust has the same list, in the
// same order (`DocumentType`).
import { documentTypes, type DocumentType, type Plugin } from './backend/generated';
import { fr as texts } from './i18n/fr';

export interface DocumentKind {
  type: DocumentType;
  /** The first one is for the new documents. */
  extensions: string[];
  label: string;
  /** What a menu says to create one. */
  newLabel: string;
  icon: string;
}

/** In the order of the menus. */
const ownKinds: DocumentKind[] = [
  { type: 'markdown', extensions: ['md'], label: texts.typeNames.markdown, newLabel: texts.newDocument, icon: 'file-text' },
  { type: 'screenplay', extensions: ['fountain'], label: texts.typeNames.screenplay, newLabel: texts.newScreenplay, icon: 'screenplay' },
  { type: 'plain', extensions: ['txt'], label: texts.typeNames.plain, newLabel: texts.newPlainText, icon: 'doc' },
];

let pluginKinds: DocumentKind[] = [];
let types = new Map(Object.entries(documentTypes));

/** Adds the types of these plugins, in the place of those that were added before. */
export const setPluginTypes = (plugins: Plugin[]) => {
  pluginKinds = plugins.flatMap(({ state }) => (state.kind === 'ready' ? state.manifest.textTypes : [])).map(({ name, ...kind }) => ({ type: name, ...kind }));
  types = new Map([...Object.entries(documentTypes), ...pluginKinds.flatMap(({ type, extensions }) => extensions.map(extension => [extension, type] as const))]);
};

export const documentKinds = () => [...ownKinds, ...pluginKinds];

/** What the page says of a type. One that is gone, with its plugin, is a plain text. */
export const kindOf = (type: DocumentType) => documentKinds().find(kind => kind.type === type) ?? ownKinds.at(-1)!;

export const typeOfExtension = (extension: string) => types.get(extension.toLowerCase()) ?? null;

/** The place of an extension in the list: the first one makes the pair (PAR-1). */
export const placeOfExtension = (extension: string) => [...types.keys()].indexOf(extension.toLowerCase());
