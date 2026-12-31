// The types of document that the application edits: its own, then those of the plugins that are ready. Rust has the same list, in the
// same order (`DocumentType`).
import { documentTypes, officialTypes, type DocumentType, type Plugin } from './backend/generated';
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
  { type: 'plain', extensions: ['txt'], label: texts.typeNames.plain, newLabel: texts.newPlainText, icon: 'doc' },
];

let pluginKinds: DocumentKind[] = [];
/** By extension, in the order that makes the pairs (PAR-1). Null: the one of an official plugin that is not there. */
const typesOf = (kinds: DocumentKind[]) =>
  new Map<string, DocumentType | null | undefined>([
    ...Object.entries(documentTypes),
    ...Object.keys(officialTypes).map(extension => [extension, null] as const),
    ...kinds.flatMap(({ type, extensions }) => extensions.map(extension => [extension, type] as const)),
  ]);

let types = typesOf([]);

/** Adds the types of these plugins, in the place of those that were added before. */
export const setPluginTypes = (plugins: Plugin[]) => {
  pluginKinds = plugins
    .flatMap(({ state }) => (state.kind === 'ready' ? state.manifest.textTypes : []))
    .map(({ name, extensions, label, newLabel, icon }) => ({ type: name, extensions, label, newLabel, icon }));
  types = typesOf(pluginKinds);
};

export const documentKinds = () => [...ownKinds, ...pluginKinds];

/** What the page says of a type. One that is gone, with its plugin, is a plain text. */
export const kindOf = (type: DocumentType) => documentKinds().find(kind => kind.type === type) ?? ownKinds.at(-1)!;

export const typeOfExtension = (extension: string) => types.get(extension.toLowerCase()) ?? null;

/** The official plugin that a document needs, and that is not there. */
export const missingPlugin = (extension: string) => (types.get(extension.toLowerCase()) === null ? officialTypes[extension.toLowerCase()] : undefined);

/** The place of an extension in the list: the first one makes the pair (PAR-1). -1: a file that is not a document, even without its plugin. */
export const placeOfExtension = (extension: string) => [...types.keys()].indexOf(extension.toLowerCase());
