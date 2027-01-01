// The keyboard shortcuts of the tabs. They reach the page in the web view of each system, and neither the window
// (sc-app/shortcuts.ts) nor `<km-editor>` uses them. In a browser (`npm start`), Ctrl+W and Ctrl+Tab are the browser's.
import { ariaKeys, isMac, isPressed, keyLabel } from '../keys';

export type EditorCommand = 'close' | 'save' | 'next' | 'previous';

export const editorKeys: Record<EditorCommand, string[]> = {
  close: ['Mod-w'],
  save: ['Mod-s'],
  // Ctrl on every system, as everywhere for the tabs: Command+Tab is the system's.
  next: ['Ctrl-Tab', 'Ctrl-PageDown'],
  previous: ['Ctrl-Shift-Tab', 'Ctrl-PageUp'],
};

export const editorCommandOf = (event: KeyboardEvent, mac = isMac()): EditorCommand | undefined =>
  (Object.keys(editorKeys) as EditorCommand[]).find(command => editorKeys[command].some(chord => isPressed(event, chord, mac)));

/** The shortcut that closes a document, as a tooltip shows it. */
export const closeLabel = (mac = isMac()) => keyLabel(editorKeys.close[0], mac);

/** The same, as `aria-keyshortcuts` takes it. */
export const ariaClose = (mac = isMac()) => ariaKeys(editorKeys.close[0], mac);
