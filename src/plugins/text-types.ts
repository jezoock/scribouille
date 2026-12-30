// The text types of the plugins, for the editor (the registry of k-meleon) and for the protection of the documents. The code of a plugin is
// loaded when a first document needs it.
import type { TextType } from 'k-meleon';
import type { TextTypeOptions } from './api';

export interface TextTypeDefinition extends TextTypeOptions {
  type: TextType;
}

interface Entry {
  load: () => Promise<TextTypeDefinition>;
  /** Null when it could not be loaded. */
  definition?: TextTypeDefinition | null;
}

const entries = new Map<string, Entry>();

/** Undefined: no plugin has this type, or it is not loaded yet. */
export const textTypeOf = (name: string) => entries.get(name)?.definition;

/** Loads a type, if a plugin has it. A failure is told by the plugin: the document is then a plain text. */
export const loadTextType = async (name: string) => {
  const entry = entries.get(name);
  if (entry) entry.definition ??= await entry.load().catch(() => null);
  return entry?.definition;
};

/** Registers a type, in the place of the one of this name. */
export const declareTextType = async (name: string, load: Entry['load']) => {
  const { registerTextType } = await import('k-meleon/dist/collection/default-registry.js');
  entries.set(name, { load });
  registerTextType(name, async () => (await loadTextType(name))?.type);
};
