import { markdown } from 'k-meleon/dist/collection/types/markdown/index.js';
import { screenplay } from 'k-meleon/dist/collection/types/screenplay/index.js';
import type { TextType } from 'k-meleon';
import { describe, expect, it } from 'vitest';
import { documentKeys, screenplayKeys, shortcutGroups } from './shortcut-list';

/** The shortcuts of `<km-editor>`, by command. */
const ofLibrary = ({ keymap = {} }: TextType) => {
  const commands: Record<string, string[]> = {};
  for (const [key, command] of Object.entries(keymap)) (commands[String(command)] ??= []).push(key);
  return commands;
};

describe('the list of the shortcuts', () => {
  it('has those of the texts, as k-meleon has them', () => {
    expect(documentKeys).toEqual(ofLibrary(markdown));
    expect(screenplayKeys).toEqual(ofLibrary(screenplay));
  });

  it('says no key twice for the window, the text and the review', () => {
    const [window, text, document, , , ai] = shortcutGroups;
    const keys = [window, text, document, ai].flatMap(({ shortcuts }) => shortcuts.flatMap(shortcut => shortcut.keys));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
