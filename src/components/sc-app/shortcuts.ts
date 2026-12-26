// The keyboard shortcuts of the window: Ctrl (Command on a Mac) and Shift with a letter, and Ctrl with a comma for the settings, as
// in most applications. They are read from the character, so that they are the same on every keyboard layout. None of them is one of
// `<km-editor>`, of the system or of the web view.
import { fr as texts } from '../../i18n/fr';

export type Command = 'focusMode' | 'documents' | 'music' | 'settings';

const keys: Record<Command, string> = { focusMode: 'F', documents: 'D', music: 'M', settings: ',' };

/** The settings are the only one without Shift, which would change the comma. */
const hasShift = (command: Command) => command !== 'settings';

export const isMac = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');

export const commandOf = (event: KeyboardEvent, mac = isMac()): Command | undefined => {
  const [modifier, other] = mac ? [event.metaKey, event.ctrlKey] : [event.ctrlKey, event.metaKey];
  // Never with Alt: Ctrl+Alt is AltGr on Windows, which types characters.
  if (!modifier || other || event.altKey) return undefined;
  const key = event.key.toUpperCase();
  return (Object.keys(keys) as Command[]).find(command => keys[command] === key && hasShift(command) === event.shiftKey);
};

/** The shortcut as a tooltip shows it. */
export const shortcutLabel = (command: Command, mac = isMac()) =>
  mac ? `${hasShift(command) ? '⇧' : ''}⌘${keys[command]}` : [texts.keys.control, hasShift(command) && texts.keys.shift, keys[command]].filter(Boolean).join('+');

/** The shortcut as `aria-keyshortcuts` takes it. */
export const ariaShortcut = (command: Command, mac = isMac()) => [mac ? 'Meta' : 'Control', hasShift(command) && 'Shift', keys[command]].filter(Boolean).join('+');
