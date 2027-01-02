// The page of a document in a place of a plugin: the one of the tabs (`sc-document`), so the editor and its types are never there twice.
import type { LiveDocument } from '../documents/live-document';
import type { DocumentPage } from './api';

export const mountDocument = (element: HTMLElement, live: LiveDocument): DocumentPage => {
  const page = Object.assign(document.createElement('sc-document'), { document: live, front: true, reading: true });
  element.append(page);
  return { shown: page.componentOnReady().then(() => undefined), remove: () => page.remove() };
};
