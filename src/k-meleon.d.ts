// Modules of k-meleon that its package gives without their types: how `<km-editor>` reads and writes a value, and its registry.
// See src/components/sc-editor/protection.ts and src/plugins/text-types.ts.

declare module 'k-meleon/dist/collection/core/format.js' {
  import type { KmDocument, TextType } from 'k-meleon';

  export function readValue(type: TextType, source: string): KmDocument;
  export function writeValue(type: TextType, document: KmDocument): string;
}

declare module 'k-meleon/dist/collection/types/markdown/index.js' {
  import type { TextType } from 'k-meleon';

  export const markdown: TextType;
}

declare module 'k-meleon/dist/collection/types/screenplay/index.js' {
  import type { TextType } from 'k-meleon';

  export const screenplay: TextType;
}

declare module 'k-meleon/dist/collection/default-registry.js' {
  /** The registry of the page. The loader gives a text type; it is called once, unless it fails. */
  export function registerTextType(name: string, loader: () => Promise<unknown>): void;
}
