// The keyboard shortcuts of the tabs, and the one of the review. They reach the page in the web view of each system, and neither the window
// (sc-app/shortcuts.ts) nor `<km-editor>` uses them. In a browser (`npm start`), Ctrl+W and Ctrl+Tab are the browser's.
import { fr as texts } from '../../i18n/fr';
import { isMac } from '../sc-app/shortcuts';

export type EditorCommand = 'close' | 'save' | 'next' | 'previous' | 'review';

export const editorCommandOf = (event: KeyboardEvent, mac = isMac()): EditorCommand | undefined => {
  if (event.altKey) return undefined;
  // Ctrl on every system, as everywhere for the tabs: Command+Tab is the system's.
  if (event.ctrlKey && !event.metaKey) {
    // WebKitGTK gives no name to Shift+Tab, but the code of the key.
    if (event.key === 'Tab' || event.code === 'Tab') return event.shiftKey ? 'previous' : 'next';
    if (event.key === 'PageDown' && !event.shiftKey) return 'next';
    if (event.key === 'PageUp' && !event.shiftKey) return 'previous';
  }
  const [modifier, other] = mac ? [event.metaKey, event.ctrlKey] : [event.ctrlKey, event.metaKey];
  if (!modifier || other) return undefined;
  // Neither L, which searches the selection with Google on a Mac, nor a letter that a web view or GTK takes (C, E, I, J, P, R, U).
  if (event.shiftKey) return event.key.toLowerCase() === 'k' ? 'review' : undefined;
  return ({ w: 'close', s: 'save' } as const)[event.key.toLowerCase()];
};

/** The shortcut that closes a document, as a tooltip shows it. */
export const closeLabel = (mac = isMac()) => (mac ? '⌘W' : `${texts.keys.control}+W`);

/** The same, as `aria-keyshortcuts` takes it. */
export const ariaClose = (mac = isMac()) => `${mac ? 'Meta' : 'Control'}+W`;

export const reviewLabel = (mac = isMac()) => (mac ? '⇧⌘K' : `${texts.keys.control}+${texts.keys.shift}+K`);

export const ariaReview = (mac = isMac()) => `${mac ? 'Meta' : 'Control'}+Shift+K`;

export const undoLabel = (mac = isMac()) => (mac ? '⌘Z' : `${texts.keys.control}+Z`);
