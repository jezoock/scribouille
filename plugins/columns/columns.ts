// What decides in the view, without the page: the columns made from the tree, where a key goes, what is lit, and what replaces a card that
// is gone.
import type { EntryPath } from '../../src/backend/generated';
import type { TreeEntry } from '../../src/plugins/api';

/** What a card shows of an entry. What it holds is in the cards. */
export type CardEntry = Omit<TreeEntry, 'children'>;

export interface Card {
  readonly entry: CardEntry;
  /** The card that holds it. None in the first column. */
  readonly parent?: Card;
  readonly children: Card[];
  /** The column it is in, from 0. */
  readonly depth: number;
  /** Its place among the children of its parent, from 0. */
  readonly index: number;
}

export interface Board {
  /** From left to right. Each has the children of every card of the one before, in groups: one for each card that has some. */
  readonly columns: Card[][][];
  readonly cards: ReadonlyMap<EntryPath, Card>;
}

const isSame = (one: CardEntry, other: CardEntry) => JSON.stringify(one) === JSON.stringify(other);

/** `before`: an entry that did not change stays the same object, and its card has nothing to draw again. */
export const layOut = (entries: readonly TreeEntry[], before?: Board): Board => {
  const columns: Card[][][] = [];
  const cards = new Map<EntryPath, Card>();
  const addGroup = (entries: readonly TreeEntry[], depth: number, parent?: Card): Card[] => {
    if (!entries.length) return [];
    const group = entries.map(({ children: _, ...entry }, index): Card => {
      const known = before?.cards.get(entry.path)?.entry;
      return { entry: known && isSame(known, entry) ? known : entry, parent, children: [], depth, index };
    });
    (columns[depth] ??= []).push(group);
    group.forEach((card, index) => {
      cards.set(card.entry.path, card);
      card.children.push(...addGroup(entries[index].children, depth + 1, card));
    });
    return group;
  };
  addGroup(entries, 0);
  return { columns, cards };
};

const ancestorsOf = (card: Card): Card[] => (card.parent ? [...ancestorsOf(card.parent), card.parent] : []);

const withinOf = (card: Card): Card[] => [card, ...card.children.flatMap(withinOf)];

/** The card, its parents, and everything under it. */
export const litBy = (card: Card) => new Set([...ancestorsOf(card), ...withinOf(card)]);

/** The child where the user was last, by the path of each card. */
export type Visited = ReadonlyMap<EntryPath, EntryPath>;

/** The last child the user was on, or the first one. */
export const childOf = ({ entry, children }: Card, visited: Visited): Card | undefined => children.find(({ entry: { path } }) => path === visited.get(entry.path)) ?? children[0];

/** What is in front of a card: itself, its parents, its child, and so on. One by column, from the first one. */
export const inFrontOf = (card: Card, visited: Visited): Card[] => {
  const line = [...ancestorsOf(card), card];
  for (let child = childOf(card, visited); child; child = childOf(child, visited)) line.push(child);
  return line;
};

export type Move = 'above' | 'under' | 'parent' | 'child' | 'first' | 'last';
export type Command = Move | 'readBack' | 'readOn' | 'open';

/** What each key does on a card. Ctrl or Alt with an arrow, F2 and Delete are kept for what changes the cards. */
const commands: Record<string, Command | undefined> = {
  ArrowUp: 'above',
  ArrowDown: 'under',
  ArrowLeft: 'parent',
  ArrowRight: 'child',
  Home: 'first',
  End: 'last',
  PageUp: 'readBack',
  PageDown: 'readOn',
  Enter: 'open',
};

export const commandOf = ({ key, ctrlKey, altKey, metaKey, shiftKey }: KeyboardEvent): Command | undefined =>
  ctrlKey || altKey || metaKey || shiftKey ? undefined : commands[key];

/** Where a key goes from a card. Undefined at an end. */
export const moveFrom = ({ columns }: Board, card: Card, move: Move, visited: Visited): Card | undefined => {
  if (move === 'parent') return card.parent;
  if (move === 'child') return childOf(card, visited);
  const column = columns[card.depth].flat();
  if (move === 'first' || move === 'last') return column.at(move === 'first' ? 0 : -1);
  return column[column.indexOf(card) + (move === 'above' ? -1 : 1)];
};

const fileOf = (path: EntryPath) => path.slice(path.lastIndexOf('/') + 1);

/**
 * The card that is active once the tree is another one: the same; or else the only new one with this name, since it was moved; or what took
 * its place in its group; or its parent. Undefined: nothing is left.
 */
export const afterChange = (before: Board, after: Board, card: Card): Card | undefined => {
  const { path } = card.entry;
  const same = after.cards.get(path);
  if (same) return same;
  const moved = [...after.cards.values()].filter(({ entry }) => !before.cards.has(entry.path) && fileOf(entry.path) === fileOf(path));
  if (moved.length === 1) return moved[0];
  const parent = card.parent && afterChange(before, after, card.parent);
  const isThere = !card.parent || after.cards.has(card.parent.entry.path);
  const group = isThere ? (parent ? parent.children : (after.columns[0]?.[0] ?? [])) : [];
  return group[Math.min(card.index, group.length - 1)] ?? parent;
};
