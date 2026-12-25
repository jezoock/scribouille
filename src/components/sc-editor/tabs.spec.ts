import { beforeEach, describe, expect, it, vi } from 'vitest';
import { editorCommandOf } from './shortcuts';
import { copyPaths, loadTabs, saveTabs, tabNames } from './tabs';

describe('the names of the tabs', () => {
  it.each([
    [
      ['a.md', 'Notes/b.md'],
      ['', ''],
    ],
    [
      ['Un/01.md', 'Deux/01.md', 'b.md'],
      ['Un', 'Deux', ''],
    ],
    [
      ['01.md', 'Un/01.md'],
      ['/', 'Un'],
    ],
    // Enough to tell them apart, and no more.
    [
      ['A/Un/01.md', 'B/Un/01.md', 'Deux/01.md'],
      ['A/Un', 'B/Un', 'Deux'],
    ],
    [
      ['Un/01.md', 'A/Un/01.md'],
      ['Un', 'A/Un'],
    ],
  ])('of %j have the folders %j', (paths, folders) => {
    expect(tabNames(paths).map(({ folder }) => folder)).toEqual(folders);
  });

  it('are those of the tree, whole when only the extension tells them apart', () => {
    const names = (...paths: string[]) => tabNames(paths).map(({ name }) => name);
    expect(names('Un/01.md', 'Deux/01.md', 'La gare.fountain', 'v1.2.txt')).toEqual(['01', '01', 'La gare', 'v1.2']);
    expect(names('Un.md', 'Un.txt', 'Deux.md')).toEqual(['Un.md', 'Un.txt', 'Deux']);
  });
});

describe('the tabs of a project', () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
  });

  it('are found again, those of each project', () => {
    saveTabs('p1', { paths: ['a.md', 'b.md'], front: 'b.md' });
    saveTabs('p2', { paths: ['c.md'], front: 'c.md' });
    expect(loadTabs('p1')).toEqual({ paths: ['a.md', 'b.md'], front: 'b.md' });
    expect(loadTabs('p2')).toEqual({ paths: ['c.md'], front: 'c.md' });
    saveTabs('p2', { paths: [] });
    expect([...storage.keys()]).toEqual(['sc-tabs:p1']);
  });

  it.each(['', '{', 'null', '[]', '3', '{"paths":3}', '{"paths":[1,null,""],"front":"a.md"}'])('are none when the storage has %j', stored => {
    storage.set('sc-tabs:p1', stored);
    expect(loadTabs('p1')).toEqual({ paths: [], front: undefined });
  });

  it('are once each, and none without a storage', () => {
    storage.set('sc-tabs:p1', '{"paths":["a.md","a.md",2,"b.md"],"front":"c.md"}');
    expect(loadTabs('p1')).toEqual({ paths: ['a.md', 'b.md'], front: undefined });
    vi.stubGlobal('localStorage', undefined);
    expect(loadTabs('p1')).toEqual({ paths: [] });
    expect(() => saveTabs('p1', { paths: ['a.md'] })).not.toThrow();
  });
});

it('a copy has a name of its own, with the same extension', () => {
  const paths = copyPaths('Notes 1.0/L’été.fin.md', number => (number === 1 ? 'copie' : `copie ${number}`));
  expect([paths.next().value, paths.next().value]).toEqual(['Notes 1.0/L’été.fin (copie).md', 'Notes 1.0/L’été.fin (copie 2).md']);
});

describe('the shortcuts of the tabs', () => {
  const press = (key: string, ...modifiers: ('ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey')[]) =>
    ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...Object.fromEntries(modifiers.map(name => [name, true])) }) as unknown as KeyboardEvent;

  it('have the one of the review, with Shift', () => {
    expect([editorCommandOf(press('K', 'ctrlKey', 'shiftKey'), false), editorCommandOf(press('k', 'metaKey', 'shiftKey'), true)]).toEqual(['review', 'review']);
    // The link of `<km-editor>`.
    expect([editorCommandOf(press('k', 'ctrlKey'), false), editorCommandOf(press('K', 'altKey', 'shiftKey'), false)]).toEqual([undefined, undefined]);
  });

  it('are Ctrl, or Command on a Mac, with a letter', () => {
    expect([editorCommandOf(press('w', 'ctrlKey'), false), editorCommandOf(press('W', 'metaKey'), true)]).toEqual(['close', 'close']);
    expect([editorCommandOf(press('s', 'ctrlKey'), false), editorCommandOf(press('s', 'metaKey'), true)]).toEqual(['save', 'save']);
    expect([editorCommandOf(press('w', 'ctrlKey'), true), editorCommandOf(press('w', 'metaKey'), false), editorCommandOf(press('w'), false)]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    // Those of the window have Shift, and AltGr is Ctrl+Alt on Windows.
    expect([editorCommandOf(press('W', 'ctrlKey', 'shiftKey'), false), editorCommandOf(press('w', 'ctrlKey', 'altKey'), false)]).toEqual([undefined, undefined]);
  });

  it('are Ctrl with Tab or a page key, on every system', () => {
    for (const mac of [true, false]) {
      expect(editorCommandOf(press('Tab', 'ctrlKey'), mac)).toBe('next');
      expect(editorCommandOf(press('Tab', 'ctrlKey', 'shiftKey'), mac)).toBe('previous');
      expect(editorCommandOf({ ...press('Unidentified', 'ctrlKey', 'shiftKey'), code: 'Tab' }, mac)).toBe('previous');
      expect(editorCommandOf(press('PageDown', 'ctrlKey'), mac)).toBe('next');
      expect(editorCommandOf(press('PageUp', 'ctrlKey'), mac)).toBe('previous');
      expect(editorCommandOf(press('Tab'), mac)).toBeUndefined();
    }
  });
});
