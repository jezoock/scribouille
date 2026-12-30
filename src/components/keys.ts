// The keyboard shortcuts of the whole application, in the notation of `<km-editor>`: `Mod-Shift-k`. `Mod` is Command on a Mac and Ctrl
// elsewhere. A key is read from its character, so that a shortcut is the same on every keyboard layout.
import { fr as texts } from '../i18n/fr';

export const isMac = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');

const read = (chord: string, mac: boolean) => {
  const parts = chord.split('-');
  const key = parts.pop()!;
  const has = (name: string) => parts.includes(name);
  return { key, ctrl: has('Ctrl') || (has('Mod') && !mac), meta: has('Mod') && mac, alt: has('Alt'), shift: has('Shift') };
};

/** The modifiers are these and no other: Ctrl+Alt is AltGr on Windows, which types characters. */
export const isPressed = (event: KeyboardEvent, chord: string, mac = isMac()) => {
  const { key, ctrl, meta, alt, shift } = read(chord, mac);
  if (event.ctrlKey !== ctrl || event.metaKey !== meta || event.altKey !== alt || event.shiftKey !== shift) return false;
  // WebKitGTK gives no name to Shift+Tab, but the code of the key.
  const pressed = event.code === 'Tab' ? 'Tab' : event.key === ' ' ? 'Space' : event.key;
  return pressed.toLowerCase() === key.toLowerCase();
};

const macNames: Record<string, string> = { Tab: '⇥', Enter: '↩', PageUp: '⇞', PageDown: '⇟' };

/** A shortcut with the names of the keys of the system. */
export const keyLabel = (chord: string, mac = isMac()) => {
  const { key, ctrl, meta, alt, shift } = read(chord, mac);
  const name = (mac && macNames[key]) || texts.keys.names[key as keyof typeof texts.keys.names] || key.toUpperCase();
  if (mac) return [ctrl && '⌃', alt && '⌥', shift && '⇧', meta && '⌘', name].filter(Boolean).join('');
  return [ctrl && texts.keys.control, alt && texts.keys.alt, shift && texts.keys.shift, name].filter(Boolean).join('+');
};

/** A shortcut as `aria-keyshortcuts` takes it. */
export const ariaKeys = (chord: string, mac = isMac()) => {
  const { key, ctrl, meta, alt, shift } = read(chord, mac);
  return [ctrl && 'Control', meta && 'Meta', alt && 'Alt', shift && 'Shift', key.length === 1 ? key.toUpperCase() : key].filter(Boolean).join('+');
};
