// What differs between two texts: the lines first, then the words of the lines that differ. No state, no page: to show two
// versions of a document, or what an LLM proposes.

/** A piece of a line, and whether the other text has it too. */
export interface Passage {
  text: string;
  changed: boolean;
}

export type Line = Passage[];

/** Lines that both texts have, or the lines that one has in the place of those of the other (one of the two may be empty). */
export type Block = { changed: false; lines: string[] } | { changed: true; before: Line[]; after: Line[] };

/** Past this many insertions and removals, the two are told as one change: the work grows with their square. */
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
    removed.fill(true, start, endBefore);
    added.fill(true, start, endAfter);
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

/** The words that differ between two groups of lines. */
const byWords = (before: string[], after: string[]) => {
  const a = tokensOf(before);
  const b = tokensOf(after);
  const { removed, added } = compare(a, b);
  const words = a.filter(token => !isSpace(token)).length + b.filter(token => !isSpace(token)).length;
  const common = 2 * a.filter((token, index) => !removed[index] && !isSpace(token)).length;
  // Texts with little in common are two texts: the few words they share would only be noise.
  const apart = common * 5 < words;
  for (const [tokens, changed] of [
    [a, removed],
    [b, added],
  ] as const) {
    if (apart) changed.fill(true);
    // A space between two changed words belongs to the change.
    else tokens.forEach((token, index) => isSpace(token) && token !== '\n' && changed[index - 1] && changed[index + 1] && (changed[index] = true));
  }
  return { before: toLines(a, removed, before.length), after: toLines(b, added, after.length) };
};

export const differences = (before: string, after: string): Block[] => {
  const a = linesOf(before);
  const b = linesOf(after);
  const { removed, added } = compare(a, b);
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
