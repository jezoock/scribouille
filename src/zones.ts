// What the zones of the window tell each other, through `sc-app`: see "The window" in docs/architecture.md.
import type { EntryPath } from './backend/generated';

/** `scOpenDocument`: the user wants to read or write this document. */
export interface OpenDocumentDetail {
  path: EntryPath;
}

/** `scEntryMoved`: the application renamed, moved or (with `to` null) trashed an entry, which the backend does not tell back. */
export interface EntryMovedDetail {
  from: EntryPath;
  to: EntryPath | null;
}

/** `scEntryCreated`: the text went to a new document, which the backend does not tell back. */
export interface EntryCreatedDetail {
  path: EntryPath;
}

/** `scError`: something failed, to tell the user. `reason` is what the backend rejected with, `context` a sentence before its text. */
export interface ErrorDetail {
  reason: unknown;
  context?: string;
}
