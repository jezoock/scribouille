import { describe, expect, it } from 'vitest';
import type { TreeEntry } from '../../src/plugins/api';
import { afterChange, childOf, commandOf, inFrontOf, layOut, litBy, moveFrom, type Board, type Card, type Move } from './columns';

/** A tree from the names, each folder with what it holds. */
type Names = { [name: string]: Names };
const tree = (names: Names, folder = ''): TreeEntry[] =>
  Object.entries(names).map(([name, held]) => {
    const path = `${folder}${name}`;
    return { kind: 'file', path, name, type: 'markdown', tags: [], children: tree(held, `${path}/`) };
  });

const names: Names = { A: { A1: { x: {}, y: {} }, A2: {} }, B: {}, C: { C1: { z: {} } } };
const board = layOut(tree(names));
const at = (path: string, on: Board = board) => on.cards.get(path)!;
const pathOf = (card?: Card) => card?.entry.path;
const pathsOf = (cards: Iterable<Card>) => [...cards].map(({ entry }) => entry.path);

describe('the columns', () => {
  it('have the children of every card of the one before, in groups, in the order of the tree', () => {
    expect(board.columns.map(groups => groups.map(pathsOf))).toEqual([[['A', 'B', 'C']], [['A/A1', 'A/A2'], ['C/C1']], [['A/A1/x', 'A/A1/y'], ['C/C1/z']]]);
    const { depth, index, parent } = at('A/A2');
    expect([depth, index, pathOf(parent)]).toEqual([1, 1, 'A']);
    expect(layOut([]).columns).toEqual([]);
  });

  it('keep the entries that did not change', () => {
    const [a, b, c] = tree(names);
    const after = layOut([a, { ...b, tags: [{ id: '1', name: 'Fini', color: 'green' }] }, c], board);
    expect(['A', 'A/A1/x', 'B', 'C'].map(path => at(path, after).entry === at(path).entry)).toEqual([true, true, false, true]);
  });

  it('light a card, its parents and all it holds', () => {
    expect(pathsOf(litBy(at('A/A1')))).toEqual(['A', 'A/A1', 'A/A1/x', 'A/A1/y']);
    expect(pathsOf(litBy(at('B')))).toEqual(['B']);
  });

  it('have in front of a card its parents and its child, the last one the user was on', () => {
    expect(pathsOf(inFrontOf(at('A'), new Map()))).toEqual(['A', 'A/A1', 'A/A1/x']);
    expect(pathsOf(inFrontOf(at('A'), new Map([['A/A1', 'A/A1/y']])))).toEqual(['A', 'A/A1', 'A/A1/y']);
    expect(pathOf(childOf(at('A'), new Map([['A', 'A/gone']])))).toBe('A/A1');
  });
});

describe('a key', () => {
  it.each<[string, Move, string | undefined]>([
    ['A/A1', 'under', 'A/A2'],
    // From one group to the next.
    ['A/A2', 'under', 'C/C1'],
    ['C/C1', 'above', 'A/A2'],
    ['C/C1', 'under', undefined],
    ['A', 'above', undefined],
    ['A', 'child', 'A/A2'],
    ['C', 'child', 'C/C1'],
    ['B', 'child', undefined],
    ['C/C1/z', 'parent', 'C/C1'],
    ['B', 'parent', undefined],
    ['A/A1/y', 'last', 'C/C1/z'],
    ['C/C1/z', 'first', 'A/A1/x'],
  ])('goes from %s, %s, to %s', (from, move, to) => {
    expect(pathOf(moveFrom(board, at(from), move, new Map([['A', 'A/A2']])))).toBe(to);
  });

  it('with Ctrl, Alt, Shift or Command, or to change a card, is not for the view', () => {
    const press = (key: string, modifiers: object = {}) => commandOf({ key, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...modifiers } as KeyboardEvent);
    expect([press('ArrowUp'), press('PageDown'), press('Enter')]).toEqual(['above', 'readOn', 'open']);
    for (const modifier of ['ctrlKey', 'altKey', 'metaKey', 'shiftKey']) expect(press('ArrowUp', { [modifier]: true })).toBeUndefined();
    for (const key of ['F2', 'Delete', 'a', ' ']) expect(press(key)).toBeUndefined();
  });
});

describe('when the tree changes, the active card', () => {
  const after = (path: string, names: Names) => pathOf(afterChange(board, layOut(tree(names)), at(path)));

  it.each<[string, string, Names, string | undefined]>([
    ['is the same one', 'A/A2', { Z: {}, A: { A2: {} } }, 'A/A2'],
    ['is the one that was moved', 'A/A1/x', { A: {}, B: { x: {} } }, 'B/x'],
    ['is the one that was moved with its parent', 'C/C1/z', { A: {}, B: { C: { C1: { z: {} } } } }, 'B/C/C1/z'],
    ['is what took its place', 'A/A1', { A: { A2: {}, A3: {} } }, 'A/A2'],
    ['is the last one of its group', 'A/A2', { A: { A1: {} } }, 'A/A1'],
    ['is the parent, once alone', 'C/C1/z', { C: { C1: {} } }, 'C/C1'],
    ['is what took the place of its parent', 'A/A1/x', { B: {}, C: {} }, 'B'],
    ['is the last one of the first column', 'C', { A: {}, B: {} }, 'B'],
    ['is none when nothing is left', 'B', {}, undefined],
    // Which one it is cannot be known.
    ['is not one of two with its name', 'A/A1/x', { A: { A1: { y: {} } }, B: { x: {} }, C: { x: {} } }, 'A/A1/y'],
  ])('%s', (_, path, names, next) => {
    expect(after(path, names)).toBe(next);
  });
});
