// The keyboard shortcuts of the window: Ctrl (Command on a Mac) and Shift with a letter, read from the character, so that they
// are the same on every keyboard layout. None of them is one of `<km-editor>`, of the system or of the web view.
import { fr as texts } from '../../i18n/fr';

export type Command = 'focusMode' | 'documents' | 'music';

const letters: Record<Command, string> = { focusMode: 'F', documents: 'D', music: 'M' };

export const isMac = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');

export const commandOf = (event: KeyboardEvent, mac = isMac()): Command | undefined => {
  const [modifier, other] = mac ? [event.metaKey, event.ctrlKey] : [event.ctrlKey, event.metaKey];
  // Never with Alt: Ctrl+Alt is AltGr on Windows, which types characters.
  if (!modifier || other || !event.shiftKey || event.altKey) return undefined;
  const key = event.key.toUpperCase();
  return (Object.keys(letters) as Command[]).find(command => letters[command] === key);
};

/** The shortcut as a tooltip shows it. */
export const shortcutLabel = (command: Command, mac = isMac()) => (mac ? `⇧⌘${letters[command]}` : `${texts.keys.control}+${texts.keys.shift}+${letters[command]}`);

/** The shortcut as `aria-keyshortcuts` takes it. */
export const ariaShortcut = (command: Command, mac = isMac()) => `${mac ? 'Meta' : 'Control'}+Shift+${letters[command]}`;
