// The keyboard shortcuts of the tabs. They reach the page in the web view of each system, and neither the window
// (sc-app/shortcuts.ts) nor `<km-editor>` uses them. In a browser (`npm start`), Ctrl+W and Ctrl+Tab are the browser's.
import { fr as texts } from '../../i18n/fr';
import { isMac } from '../sc-app/shortcuts';

export type TabCommand = 'close' | 'save' | 'next' | 'previous';

export const tabCommandOf = (event: KeyboardEvent, mac = isMac()): TabCommand | undefined => {
  if (event.altKey) return undefined;
  // Ctrl on every system, as everywhere for the tabs: Command+Tab is the system's.
  if (event.ctrlKey && !event.metaKey) {
    // WebKitGTK gives no name to Shift+Tab, but the code of the key.
    if (event.key === 'Tab' || event.code === 'Tab') return event.shiftKey ? 'previous' : 'next';
    if (event.key === 'PageDown' && !event.shiftKey) return 'next';
    if (event.key === 'PageUp' && !event.shiftKey) return 'previous';
  }
  const [modifier, other] = mac ? [event.metaKey, event.ctrlKey] : [event.ctrlKey, event.metaKey];
  if (!modifier || other || event.shiftKey) return undefined;
  return ({ w: 'close', s: 'save' } as const)[event.key.toLowerCase()];
};

/** The shortcut that closes a document, as a tooltip shows it. */
export const closeLabel = (mac = isMac()) => (mac ? '⌘W' : `${texts.keys.control}+W`);

/** The same, as `aria-keyshortcuts` takes it. */
export const ariaClose = (mac = isMac()) => `${mac ? 'Meta' : 'Control'}+W`;
