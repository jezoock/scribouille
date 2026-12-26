import { describe, expect, it } from 'vitest';
import { ariaKeys, isPressed, keyLabel } from './keys';

describe('the keys', () => {
  it.each([
    ['Mod-Shift-k', 'Ctrl+Maj+K', '⇧⌘K', 'Control+Shift+K', 'Shift+Meta+K'],
    ['Ctrl-Shift-Tab', 'Ctrl+Maj+Tab', '⌃⇧⇥', 'Control+Shift+Tab', 'Control+Shift+Tab'],
    ['Mod-Alt-Enter', 'Ctrl+Alt+Entrée', '⌥⌘↩', 'Control+Alt+Enter', 'Meta+Alt+Enter'],
    ['Space', 'Espace', 'Espace', 'Space', 'Space'],
    ['ArrowLeft', '←', '←', 'ArrowLeft', 'ArrowLeft'],
  ])('names %s as the system does', (chord, label, onMac, aria, ariaOnMac) => {
    const sorted = (keys: string) => keys.split('+').sort();
    expect([keyLabel(chord, false), keyLabel(chord, true)]).toEqual([label, onMac]);
    expect([ariaKeys(chord, false), ariaKeys(chord, true)].map(sorted)).toEqual([aria, ariaOnMac].map(sorted));
  });

  it('is pressed with its modifiers and no other', () => {
    const event = (key: string, modifiers: object = {}) => ({ key, code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...modifiers }) as KeyboardEvent;
    expect(isPressed(event('K', { ctrlKey: true, shiftKey: true }), 'Mod-Shift-k', false)).toBe(true);
    expect(isPressed(event('K', { ctrlKey: true, shiftKey: true }), 'Mod-Shift-k', true)).toBe(false);
    expect(isPressed(event('k', { ctrlKey: true, shiftKey: true, altKey: true }), 'Mod-Shift-k', false)).toBe(false);
  });
});
