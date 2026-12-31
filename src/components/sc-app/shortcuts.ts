// The keyboard shortcuts of the window: with Shift and a letter, and a comma alone for the settings, as in most applications. None of
// them is one of `<km-editor>`, of the system or of the web view. The one of the projects is O, to open: P prints in WebView2.
import { ariaKeys, isMac, isPressed, keyLabel } from '../keys';

export type Command = 'projects' | 'focusMode' | 'documents' | 'rightPanel' | 'settings';

export const windowKeys: Record<Command, string> = { projects: 'Mod-Shift-o', focusMode: 'Mod-Shift-f', documents: 'Mod-Shift-d', rightPanel: 'Mod-Shift-m', settings: 'Mod-,' };

export const commandOf = (event: KeyboardEvent, mac = isMac()): Command | undefined =>
  (Object.keys(windowKeys) as Command[]).find(command => isPressed(event, windowKeys[command], mac));

/** The shortcut as a tooltip shows it. */
export const shortcutLabel = (command: Command, mac = isMac()) => keyLabel(windowKeys[command], mac);

/** The shortcut as `aria-keyshortcuts` takes it. */
export const ariaShortcut = (command: Command, mac = isMac()) => ariaKeys(windowKeys[command], mac);
