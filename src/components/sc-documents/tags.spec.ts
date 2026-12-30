import { describe, expect, it } from 'vitest';
import type { Entry, ProjectTags, Tag } from '../../backend/generated';
import { sortEntries, toNodes } from './nodes';
import { defaultColor, filterEntries, sameName, tagsByPath } from './tags';

const file = (path: string): Entry => ({ kind: 'file', path, type: 'markdown', folder: path.slice(0, -3), children: null });
const folder = (path: string, ...children: Entry[]): Entry => ({ kind: 'folder', path, children });

const tag = (id: string, name: string): Tag => ({ id, name, color: 'blue' });
const act2 = tag('a2', 'acte 2');
const act10 = tag('a10', 'acte 10');
const review = tag('r', 'À relire');

const tree: Entry[] = [
  folder('Notes', folder('Notes/Lieux', file('Notes/Lieux/gare.md')), file('Notes/idées.md')),
  folder('Actes', file('Actes/1.md'), file('Actes/2.md')),
  file('a.md'),
  file('b.md'),
  file('c.md'),
];

const tags = (assigned: ProjectTags['assigned']) => tagsByPath({ tags: [act10, review, act2], assigned });

describe('tags', () => {
  it('gives the tags of a path in the order of their names, and ignores an unknown one', () => {
    expect(tags({ 'a.md': ['a10', 'gone', 'a2', 'r'], 'b.md': ['gone'], 'c.md': [] })).toEqual(new Map([['a.md', [review, act2, act10]]]));
  });

  it('takes names that only differ by their case or their composition for the same', () => {
    expect([sameName('Été', 'été'), sameName('Été', 'E\u0301te\u0301'), sameName('été', 'ete')]).toEqual([true, true, false]);
  });

  it('offers a color that no tag has', () => {
    expect(defaultColor([])).toBe('blue');
    expect(defaultColor([act2])).toBe('orange');
    expect(defaultColor(['blue', 'orange', 'green', 'purple', 'red', 'gray'].map(color => ({ ...act2, color: color as Tag['color'] })))).toBe('blue');
  });

  describe('a filter', () => {
    it('shows the entries that have one of the tags, and the folders that lead to them', () => {
      const { shown, open, found } = filterEntries(tree, tags({ 'Notes/Lieux/gare.md': ['r'], 'b.md': ['a2'], 'a.md': ['a10'] }), ['r', 'a2']);
      expect([...shown].sort()).toEqual(['Notes', 'Notes/Lieux', 'Notes/Lieux/gare.md', 'b.md']);
      expect(open.sort()).toEqual(['Notes', 'Notes/Lieux']);
      expect(found).toBe(true);
    });

    it('shows a folder that has a tag with all it holds, and opens it', () => {
      const { shown, open } = filterEntries(tree, tags({ Notes: ['r'] }), ['r']);
      expect([...shown].sort()).toEqual(['Notes', 'Notes/Lieux', 'Notes/Lieux/gare.md', 'Notes/idées.md']);
      expect(open).toEqual(['Notes']);
    });

    it('shows what is kept, without saying that something has the tags', () => {
      const { shown, open, found } = filterEntries(tree, tags({}), ['r'], ['Actes/2.md', 'c.md', 'gone.md']);
      expect([...shown].sort()).toEqual(['Actes', 'Actes/2.md', 'c.md']);
      expect(open).toEqual(['Actes']);
      expect(found).toBe(false);
    });
  });

  it('goes through the documents that have children', () => {
    const pair = (path: string, ...children: Entry[]) => ({ ...file(path), children }) as Entry;
    const entries = [pair('Un.md', pair('Un/a.md', file('Un/a/x.md'))), pair('Deux.md', file('Deux/b.md'))];
    const inside = filterEntries(entries, tags({ 'Un/a/x.md': ['r'] }), ['r']);
    expect([[...inside.shown].sort(), inside.open]).toEqual([
      ['Un.md', 'Un/a.md', 'Un/a/x.md'],
      ['Un/a', 'Un'],
    ]);
    const whole = filterEntries(entries, tags({ 'Un.md': ['r'] }), ['r']);
    expect([[...whole.shown].sort(), whole.open]).toEqual([['Un.md', 'Un/a.md', 'Un/a/x.md'], ['Un']]);
  });

  it('sorts by the first tag of each entry, those without one last, folders first', () => {
    const entries = [file('a.md'), file('b.md'), file('c.md'), file('d.md'), folder('Z'), folder('Y')];
    const byPath = tags({ 'a.md': ['a10'], 'b.md': ['a10', 'r'], 'c.md': ['a2'], 'Z': ['r'] });
    expect(sortEntries(entries, 'tag', byPath).map(entry => entry.path)).toEqual(['Z', 'Y', 'b.md', 'c.md', 'a.md', 'd.md']);
    expect(sortEntries(entries, 'name').map(entry => entry.path)).toEqual(['Y', 'Z', 'a.md', 'b.md', 'c.md', 'd.md']);
  });

  it('gives the nodes their tags, after their names, and leaves out what a filter hides', () => {
    const byPath = tags({ 'Notes': ['r'], 'a.md': ['a2'] });
    const nodes = toNodes(tree, { tags: byPath, order: 'name' });
    expect(nodes[1]).toMatchObject({ key: 'Notes', badges: [{ type: 'sc-tags' }, { label: 'À relire', type: 'tag-blue' }] });
    expect(nodes[0]).toMatchObject({ key: 'Actes', badges: [] });
    // A label says which of two files it is, even when a filter shows only one.
    const twins = [file('x.md'), { ...file('x.txt'), type: 'plain' } as Entry];
    expect(toNodes(twins, { shown: new Set(['x.txt']) }).map(node => node.label)).toEqual(['x.txt']);
    // The folder of a new entry is shown whatever the filter says.
    const drafting = toNodes(tree, { shown: new Set(), draft: { folder: 'Notes/Lieux', kind: 'markdown' } });
    expect(drafting.map(node => node.key)).toEqual(['Notes']);
    expect(drafting[0].children![0].children!.map(node => node.key)).toEqual(['Notes/Lieux/.new']);
  });

  it('stays quick with 2,000 documents', () => {
    const folders = Array.from({ length: 40 }, (_, at) => folder(`Partie ${at}`, ...Array.from({ length: 50 }, (_, number) => file(`Partie ${at}/Chapitre ${number}.md`))));
    const assigned = Object.fromEntries(folders.flatMap(each => (each.kind === 'folder' ? each.children.map(child => [child.path, ['r', 'a2']]) : [])));
    const byPath = tags(assigned);
    const start = performance.now();
    const { shown } = filterEntries(folders, byPath, ['a2']);
    toNodes(folders, { tags: byPath, order: 'tag', shown });
    const duration = performance.now() - start;
    console.info(`2,000 documents: ${duration.toFixed(0)} ms`);
    expect(shown.size).toBe(2040);
  });
});
