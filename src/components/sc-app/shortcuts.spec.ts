import { describe, expect, it } from 'vitest';
import { ariaShortcut, commandOf, shortcutLabel } from './shortcuts';

const press = (init: Partial<KeyboardEvent>) => ({ key: 'F', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true, ...init }) as KeyboardEvent;

describe('the shortcuts of the window', () => {
  it.each([
    ['F', 'focusMode'],
    ['f', 'focusMode'],
    ['D', 'documents'],
    ['M', 'rightPanel'],
    ['B', undefined],
  ])('take the letter %s: %s', (key, command) => {
    expect(commandOf(press({ key, ctrlKey: true }), false)).toBe(command);
    expect(commandOf(press({ key, metaKey: true }), true)).toBe(command);
  });

  it('take Ctrl, or Command on a Mac, with Shift and without Alt', () => {
    expect(commandOf(press({}), false)).toBeUndefined();
    expect(commandOf(press({ ctrlKey: true, shiftKey: false }), false)).toBeUndefined();
    expect(commandOf(press({ metaKey: true }), false)).toBeUndefined();
    expect(commandOf(press({ ctrlKey: true }), true)).toBeUndefined();
    // AltGr on Windows.
    expect(commandOf(press({ ctrlKey: true, altKey: true }), false)).toBeUndefined();
  });

  it('take the comma without Shift for the settings', () => {
    const comma = { key: ',', shiftKey: false };
    expect(commandOf(press({ ...comma, ctrlKey: true }), false)).toBe('settings');
    expect(commandOf(press({ ...comma, metaKey: true }), true)).toBe('settings');
    expect(commandOf(press({ ...comma, ctrlKey: true, shiftKey: true }), false)).toBeUndefined();
    expect(commandOf(press(comma), false)).toBeUndefined();
  });

  it('are shown as the system does', () => {
    expect([shortcutLabel('settings', false), shortcutLabel('settings', true)]).toEqual(['Ctrl+,', '⌘,']);
    expect(ariaShortcut('settings', false)).toBe('Control+,');
    expect(shortcutLabel('focusMode', false)).toBe('Ctrl+Maj+F');
    expect(shortcutLabel('rightPanel', true)).toBe('⇧⌘M');
    expect(ariaShortcut('documents', false)).toBe('Control+Shift+D');
    expect(ariaShortcut('documents', true)).toBe('Meta+Shift+D');
  });
});
