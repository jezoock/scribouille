// What differs between two texts: the lines first, then the words of the lines that differ. No state, no page: to show two
// versions of a document, or what an LLM proposes.

/** A piece of a line, and whether the other text has it too. */
export interface Passage {
  text: string;
  changed: boolean;
}

export type Line = Passage[];

/** A piece of the two texts told as one: what both have, what only the first one has, what only the second one has. */
export interface Piece {
  text: string;
  change?: 'removed' | 'added';
}

/**
 * Lines that both texts have, or the lines that one has in the place of those of the other (one of the two may be empty): each
 * with its own passages, and `together` in one text, with its line ends.
 */
export type Block = { changed: false; lines: string[] } | { changed: true; before: Line[]; after: Line[]; together: Piece[] };

/** Past this many insertions and removals, the two are only compared place by place: the work grows with their square. */
const mostChanges = 2000;

/** Which elements of each list the other one does not have, along a longest common subsequence (Myers, 1986). */
const compare = (before: string[], after: string[]) => {
  const removed = before.map(() => false);
  const added = after.map(() => false);
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  const a = before.slice(start, endBefore);
  const b = after.slice(start, endAfter);
  const all = a.length + b.length;
  const offset = all + 1;
  /** The furthest place of each diagonal, and what it was before each number of changes. */
  const furthest = new Int32Array(2 * all + 3);
  const history: Int32Array[] = [];
  let changes = -1;

  search: for (let count = 0; count <= Math.min(all, mostChanges); count++) {
    history.push(furthest.slice(offset - count, offset + count + 1));
    for (let diagonal = -count; diagonal <= count; diagonal += 2) {
      const down = diagonal === -count || (diagonal !== count && furthest[offset + diagonal - 1] < furthest[offset + diagonal + 1]);
      let x = down ? furthest[offset + diagonal + 1] : furthest[offset + diagonal - 1] + 1;
      let y = x - diagonal;
      while (x < a.length && y < b.length && a[x] === b[y]) {
        x++;
        y++;
      }
      furthest[offset + diagonal] = x;
      if (x >= a.length && y >= b.length) {
        changes = count;
        break search;
      }
    }
  }

  if (changes < 0) {
    // As many on each side: a long text where nearly every paragraph changed, each one in its place.
    const isInPlace = a.length === b.length;
    a.forEach((value, index) => (removed[start + index] = !isInPlace || value !== b[index]));
    b.forEach((value, index) => (added[start + index] = !isInPlace || value !== a[index]));
    return { removed, added };
  }

  let x = a.length;
  let y = b.length;
  for (let count = changes; count > 0; count--) {
    const previous = history[count];
    const at = (diagonal: number) => previous[diagonal + count];
    const diagonal = x - y;
    const down = diagonal === -count || (diagonal !== count && at(diagonal - 1) < at(diagonal + 1));
    const from = down ? diagonal + 1 : diagonal - 1;
    x = at(from);
    y = x - from;
    if (down) added[start + y] = true;
    else removed[start + x] = true;
  }
  return { removed, added };
};

/**
 * The same for the lines of a text. Those that say something first, then the blank ones between them: a new paragraph is then one,
 * and not a change of each paragraph between two blank lines that stay.
 */
const compareLines = (before: string[], after: string[]) => {
  const removed = before.map(() => true);
  const added = after.map(() => true);
  const placesOf = (lines: string[]) => lines.map((_, index) => index).filter(index => lines[index].trim());
  const [fullBefore, fullAfter] = [placesOf(before), placesOf(after)];
  const full = compare(
    fullBefore.map(index => before[index]),
    fullAfter.map(index => after[index]),
  );
  /** The places of the lines that both have, in each list. */
  const kept = fullBefore.filter((_, index) => !full.removed[index]);
  const found = fullAfter.filter((_, index) => !full.added[index]);
  let i = 0;
  let j = 0;
  for (let index = 0; index <= kept.length; index++) {
    const [endBefore, endAfter] = [kept[index] ?? before.length, found[index] ?? after.length];
    const between = compare(before.slice(i, endBefore), after.slice(j, endAfter));
    between.removed.forEach((value, place) => (removed[i + place] = value));
    between.added.forEach((value, place) => (added[j + place] = value));
    if (index < kept.length) removed[endBefore] = added[endAfter] = false;
    [i, j] = [endBefore + 1, endAfter + 1];
  }
  return { removed, added };
};

/** The lines of a text: a final newline does not make one more. */
const linesOf = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));

const tokensOf = (lines: string[]) => lines.join('\n').match(/\n|[^\S\n]+|[\p{L}\p{M}\p{N}]+|./gu) ?? [];

const isSpace = (token: string) => !token.trim();

/** The tokens cut again into their lines, the neighbours of one kind put together. */
const toLines = (tokens: string[], changed: boolean[], count: number): Line[] => {
  if (!count) return [];
  const lines: Line[] = [[]];
  tokens.forEach((text, index) => {
    if (text === '\n') return void lines.push([]);
    const line = lines[lines.length - 1];
    const last = line[line.length - 1];
    if (last?.changed === changed[index]) last.text += text;
    else line.push({ text, changed: changed[index] });
  });
  return lines;
};

/** Both texts in one: what is removed comes before what is added in its place. */
const toPieces = (before: string[], removed: boolean[], after: string[], added: boolean[]): Piece[] => {
  const pieces: Piece[] = [];
  const add = (text: string, change?: Piece['change']) => {
    const last = pieces[pieces.length - 1];
    if (last && last.change === change) last.text += text;
    else pieces.push(change ? { text, change } : { text });
  };
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    while (removed[i]) add(before[i++], 'removed');
    while (added[j]) add(after[j++], 'added');
    if (i >= before.length) continue;
    // A space alone between two changes is not worth cutting them.
    const isBetween = isSpace(before[i]) && !before[i].includes('\n') && (removed[i - 1] || added[j - 1]) && (removed[i + 1] || added[j + 1]);
    const [last, previous] = [pieces[pieces.length - 1], pieces[pieces.length - 2]];
    if (isBetween && last?.change === 'added' && previous?.change === 'removed') {
      previous.text += before[i];
      last.text += before[i];
      i++;
      j++;
      while (removed[i]) previous.text += before[i++];
      while (added[j]) last.text += after[j++];
    } else {
      add(before[i++]);
      j++;
    }
  }
  return pieces;
};

/** The words that differ between two groups of lines. */
const byWords = (before: string[], after: string[]) => {
  const a = tokensOf(before);
  const b = tokensOf(after);
  const { removed, added } = compare(a, b);
  const words = a.filter(token => !isSpace(token)).length + b.filter(token => !isSpace(token)).length;
  const common = 2 * a.filter((token, index) => !removed[index] && !isSpace(token)).length;
  // Texts with little in common are two texts: the few words they share would only be noise.
  const apart = common * 5 < words;
  const everything = (tokens: string[], change: Piece['change']): Piece[] => (tokens.length ? [{ text: tokens.join(''), change }] : []);
  const together = apart ? [...everything(a, 'removed'), ...everything(b, 'added')] : toPieces(a, removed, b, added);
  for (const [tokens, changed] of [
    [a, removed],
    [b, added],
  ] as const) {
    if (apart) changed.fill(true);
    // A space between two changed words belongs to the change.
    else tokens.forEach((token, index) => isSpace(token) && token !== '\n' && changed[index - 1] && changed[index + 1] && (changed[index] = true));
  }
  return { before: toLines(a, removed, before.length), after: toLines(b, added, after.length), together };
};

/** Lines of the second list in the place of those of the first one from `from` to `to`, excluded: none of either is possible. */
export interface Hunk {
  from: number;
  to: number;
  lines: string[];
}

/** How to go from the first list of lines to the second one, in order. */
export const hunksOf = (before: string[], after: string[]): Hunk[] => {
  const { removed, added } = compareLines(before, after);
  const hunks: Hunk[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    const [from, start] = [i, j];
    while (removed[i]) i++;
    while (added[j]) j++;
    if (i > from || j > start) hunks.push({ from, to: i, lines: after.slice(start, j) });
    i++;
    j++;
  }
  return hunks;
};

/** The lines around a change that show where it is. */
const around = 2;

/** What to show of lines that both texts have: some near the changes before and after them, and how many are left out in between. */
export const fold = (lines: string[], isFirst: boolean, isLast: boolean) => {
  const before = isFirst ? 0 : around;
  const after = isLast ? 0 : around;
  const left = lines.slice(before, lines.length - after);
  if (left.length < 2) return { before: lines, left: [], after: [] };
  return { before: lines.slice(0, before), left, after: lines.slice(lines.length - after) };
};

export const differences = (before: string, after: string): Block[] => {
  const a = linesOf(before);
  const b = linesOf(after);
  const { removed, added } = compareLines(a, b);
  const blocks: Block[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const lines: string[] = [];
    while (i < a.length && j < b.length && !removed[i] && !added[j]) {
      lines.push(a[i]);
      i++;
      j++;
    }
    if (lines.length) blocks.push({ changed: false, lines });
    const gone: string[] = [];
    const come: string[] = [];
    while (removed[i]) gone.push(a[i++]);
    while (added[j]) come.push(b[j++]);
    if (gone.length || come.length) blocks.push({ changed: true, ...byWords(gone, come) });
  }
  return blocks;
};
