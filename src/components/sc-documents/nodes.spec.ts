import { describe, expect, it } from 'vitest';
import type { Entry } from '../../backend/generated';
import { splitName, typeOfName } from '../../names';
import { ancestorsOf, countFiles, draftKey, indexEntries, labelsOf, listFolders, newName, partsOf, remap, renamedTo, sortEntries, toNodes, type TreeNode } from './nodes';

const file = (path: string): Entry => ({ kind: 'file', path, type: typeOfName(path), folder: typeOfName(path) && splitName(path)[0], children: null });
const folder = (path: string, ...children: Entry[]): Entry => ({ kind: 'folder', path, children });
const pair = (path: string, ...children: Entry[]) => ({ ...file(path), children }) as Entry;

const labels = (nodes: TreeNode[]) => nodes.map(node => node.label);
const badges = (node: TreeNode) => (node.badges ?? []).map(badge => badge.label);

describe('sortEntries', () => {
  it('leaves the free order as the project gives it', () => {
    const entries = [file('b.md'), folder('Notes'), file('a.md')];
    expect(sortEntries(entries, 'free')).toEqual(entries);
  });

  it('puts the folders first, then sorts as a French reader expects', () => {
    const entries = [file('Chapitre 10.md'), file('Zoé.md'), file('Chapitre 2.md'), folder('Notes'), file('été.md'), file('eve.md'), file('Chapitre.md'), folder('Acte 1')];
    expect(sortEntries(entries, 'name').map(entry => entry.path)).toEqual(['Acte 1', 'Notes', 'Chapitre.md', 'Chapitre 2.md', 'Chapitre 10.md', 'été.md', 'eve.md', 'Zoé.md']);
  });
});

describe('labelsOf', () => {
  const of = (...entries: Entry[]) => [...labelsOf(entries).values()];

  it('hides the extension of a document, and only of a document', () => {
    expect(of(file('Un.md'), file('Deux.fountain'), file('Trois.TXT'), file('Carte.png'), file('LICENSE'), folder('v2.0'))).toEqual([
      'Un',
      'Deux',
      'Trois',
      'Carte.png',
      'LICENSE',
      'v2.0',
    ]);
  });

  it.each([
    [
      [file('Scène.md'), file('Scène.fountain')],
      ['Scène.md', 'Scène.fountain'],
    ],
    [
      [file('Notes.md'), folder('Notes')],
      ['Notes.md', 'Notes'],
    ],
    [
      [file('notes.md'), file('Notes')],
      ['notes.md', 'Notes'],
    ],
    // The same accents, written in two ways.
    [
      [file('été.md'), file('e\u0301te\u0301.txt')],
      ['été.md', 'e\u0301te\u0301.txt'],
    ],
  ])('shows it when two entries would look the same: %#', (entries, expected) => {
    expect(of(...entries)).toEqual(expected);
  });

  it('shows the whole name when what is left is not a name by itself', () => {
    expect(of(file('a.md.txt'), file('fin .md'))).toEqual(['a.md.txt', 'fin .md']);
  });
});

describe('the names', () => {
  it('splits a name at its last dot', () => {
    expect([splitName('a.b.md'), splitName('a'), splitName('.md')]).toEqual([
      ['a.b', '.md'],
      ['a', ''],
      ['.md', ''],
    ]);
  });

  it('gives a new document the extension of its type, unless one that is edited was typed', () => {
    expect(newName('Un', 'markdown')).toBe('Un.md');
    expect(newName('M. Dupont', 'plain')).toBe('M. Dupont.txt');
    expect(newName('Liste.TXT', 'markdown')).toBe('Liste.TXT');
    expect(newName('photo.png', 'plain')).toBe('photo.png.txt');
    expect(newName('Acte 1.md', 'folder')).toBe('Acte 1.md');
  });

  it('keeps a document a document when it is renamed', () => {
    const document = file('Notes/Idées.TXT');
    expect(renamedTo(document, 'Pensées')).toBe('Pensées.TXT');
    expect(renamedTo(document, 'Pensées.md')).toBe('Pensées.md');
    expect(renamedTo(document, 'Version 1.2')).toBe('Version 1.2.TXT');
    expect(renamedTo(document, 'photo.png')).toBe('photo.png.TXT');
  });

  it('keeps the document of a plugin that is not there what it is, unless it becomes one of the application', () => {
    const scene = file('Scène.fountain');
    expect(renamedTo(scene, 'Acte 1.Un')).toBe('Acte 1.Un.fountain');
    expect(renamedTo(scene, 'Quai.fountain')).toBe('Quai.fountain');
    expect(renamedTo(scene, 'Quai.md')).toBe('Quai.md');
    expect(renamedTo(file('Un.md'), 'Un.fountain')).toBe('Un.fountain.md');
    expect(toNodes([scene])[0]).toMatchObject({ label: 'Scène', icon: 'file-other' });
  });

  it('keeps the extension of another file when none is typed, and takes a folder name as it is', () => {
    expect(renamedTo(file('Carte.png'), 'Plan')).toBe('Plan.png');
    expect(renamedTo(file('Carte.png'), 'Plan v1.2')).toBe('Plan v1.2.png');
    expect(renamedTo(file('Carte.png'), 'Plan.jpg')).toBe('Plan.jpg');
    expect(renamedTo(file('LICENSE'), 'Licence')).toBe('Licence');
    expect(renamedTo(folder('a.md'), 'b')).toBe('b');
  });
});

describe('toNodes', () => {
  const entries = [file('Carte.png'), folder('Chapitres', file('Chapitres/02.md'), file('Chapitres/01.txt')), file('Liste.txt'), folder('Vide')];

  it('makes the nodes of the tree, with the paths as keys and an icon for each type', () => {
    const nodes = toNodes(entries, { order: 'name' });
    expect(nodes.map(({ key, label, icon }) => [key, label, icon])).toEqual([
      ['Chapitres', 'Chapitres', 'folder-empty'],
      ['Vide', 'Vide', 'folder-empty'],
      ['Carte.png', 'Carte.png', 'file-other'],
      ['Liste.txt', 'Liste', 'doc'],
    ]);
    expect(nodes[0].children!.map(({ label, icon }) => [label, icon])).toEqual([
      ['01', 'doc'],
      ['02', 'file-text'],
    ]);
    expect(nodes[1].children).toEqual([]);
    expect(nodes[2].children).toBeUndefined();
    // A file without a type is not disabled: it can be renamed and trashed.
    expect(nodes.some(node => node.disabled)).toBe(false);
  });

  it('says in the name of a node what its icon and its mark show', () => {
    const nodes = toNodes(entries, { current: 'Chapitres/01.txt', order: 'name' });
    expect(badges(nodes[0].children![0])).toEqual(['texte brut', 'ouvert']);
    expect(badges(nodes[0].children![1])).toEqual([]);
    expect([badges(nodes[2]), badges(nodes[3])]).toEqual([['non modifiable'], ['texte brut']]);
  });

  it('puts a new entry in its folder, first of its kind, and freezes it while it is created', () => {
    const [chapters] = toNodes(entries, { draft: { folder: 'Chapitres', kind: 'markdown' }, order: 'name' });
    expect(chapters.children!.map(node => node.key)).toEqual([draftKey('Chapitres'), 'Chapitres/01.txt', 'Chapitres/02.md']);
    expect(chapters.children![0]).toMatchObject({ label: '', disabled: false });
    expect(labels(toNodes(entries, { draft: { folder: '', kind: 'markdown', name: 'Un.md' }, order: 'name' }))).toEqual(['Chapitres', 'Vide', 'Un.md', 'Carte.png', 'Liste']);
    const [first] = toNodes(entries, { draft: { folder: '', kind: 'folder' } });
    expect(first).toMatchObject({ key: draftKey(''), children: [] });
    expect(toNodes([], { draft: { folder: '', kind: 'plain' } })).toHaveLength(1);
  });

  it('shows a pair as a document with children, and a chevron with the first child of a document', () => {
    const entries = [pair('Un.md', file('Un/a.md')), file('Deux.md'), folder('Notes')];
    const [un, deux] = toNodes(entries);
    expect(un).toMatchObject({ key: 'Un.md', label: 'Un', icon: 'file-text', children: [{ key: 'Un/a.md' }] });
    expect(deux.children).toBeUndefined();
    const drafting = toNodes(entries, { draft: { folder: 'Deux', kind: 'markdown' }, shown: new Set() });
    expect(drafting.map(({ key, children }) => [key, children?.length])).toEqual([['Deux.md', 1]]);
  });

  it('puts a new document after the one it comes after, or first among the files', () => {
    const entries = [file('b.md'), folder('Notes'), file('a.md')];
    const keys = (after?: string) => toNodes(entries, { draft: { folder: '', kind: 'markdown', after } }).map(({ key }) => key);
    expect(keys('Notes')).toEqual(['b.md', 'Notes', '.new', 'a.md']);
    expect(keys('gone.md')).toEqual(['.new', 'b.md', 'Notes', 'a.md']);
  });
});

describe('the paths', () => {
  it('follow a move and a trash', () => {
    const paths = ['a', 'a/b', 'ab', 'c'];
    expect(remap(paths, 'a', 'd/a')).toEqual(['d/a', 'd/a/b', 'ab', 'c']);
    expect(remap(paths, 'a', null)).toEqual(['ab', 'c']);
  });

  it('follow both parts of a pair', () => {
    const un = pair('Notes/Un.md', file('Notes/Un/a.md'));
    expect(partsOf(un, 'Deux.txt')).toEqual([
      { from: 'Notes/Un.md', to: 'Deux.txt' },
      { from: 'Notes/Un', to: 'Deux' },
    ]);
    expect(partsOf(un, null)).toEqual([
      { from: 'Notes/Un.md', to: null },
      { from: 'Notes/Un', to: null },
    ]);
    // Another type: its folder stays.
    expect(partsOf(un, 'Notes/Un.txt')).toEqual([{ from: 'Notes/Un.md', to: 'Notes/Un.txt' }]);
    expect(partsOf(file('Un.md'), 'Deux.md')).toEqual([{ from: 'Un.md', to: 'Deux.md' }]);
  });

  it('tell the folders around an entry', () => {
    expect([ancestorsOf('a/b/c.md'), ancestorsOf('c.md')]).toEqual([['a', 'a/b'], []]);
  });

  it('are found in the whole tree', () => {
    const entries = [folder('B', file('B/x.md'), folder('B/C', file('B/C/y.png'), file('B/C/z.txt'))), folder('A 10'), folder('A 2')];
    expect([...indexEntries(entries).keys()]).toHaveLength(7);
    expect(countFiles(entries)).toEqual({ documents: 2, others: 1 });
    expect(listFolders(entries, 'name').map(({ name, depth }) => [name, depth])).toEqual([
      ['A 2', 0],
      ['A 10', 0],
      ['B', 0],
      ['C', 1],
    ]);
    const pairs = [pair('Un.md', file('Un/x.md'), pair('Un/y.md', file('Un/y/z.png'))), file('Deux.md')];
    expect([...indexEntries(pairs).keys()]).toEqual(['Un.md', 'Un/x.md', 'Un/y.md', 'Un/y/z.png', 'Deux.md']);
    expect(countFiles(pairs)).toEqual({ documents: 4, others: 1 });
    expect(listFolders(pairs, 'free')).toEqual([
      { path: 'Un', name: 'Un', depth: 0 },
      { path: 'Un/y', name: 'y', depth: 1 },
    ]);
  });
});
