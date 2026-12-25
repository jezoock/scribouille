// Two changes of one text put together, by lines: what the user typed while an LLM was working, and what the LLM proposes. No state,
// no page.
import { hunksOf, type Hunk } from './differences';

export interface Merge {
  text: string;
  /** How many passages of the proposal were left out, since the user changed them too. */
  kept: number;
}

const linesOf = (text: string) => text.split('\n');

/** As many lines in the place of others (the items of a list, the lines of a dialogue): one change for each. */
const byLine = (hunks: Hunk[]): Hunk[] =>
  hunks.flatMap(hunk =>
    hunk.lines.length === hunk.to - hunk.from ? hunk.lines.map((line, index) => ({ from: hunk.from + index, to: hunk.from + index + 1, lines: [line] })) : [hunk],
  );

/** Whether two changes of the same lines are about the same place: one in the other, or two insertions at one point. */
const meet = (one: Hunk, other: Hunk) => (one.from < other.to && other.from < one.to) || (one.from === one.to && other.from === other.to && one.from === other.from);

const isSame = (one: Hunk, other: Hunk) => one.from === other.from && one.to === other.to && one.lines.join('\n') === other.lines.join('\n');

/**
 * The text of now with what the proposal changes in `base`, the text that both come from. Where both changed the same lines, those
 * of now stay as they are.
 */
export const merge = (base: string, now: string, proposal: string): Merge => {
  if (now === base) return { text: proposal, kept: 0 };
  const source = linesOf(base);
  const mine = byLine(hunksOf(source, linesOf(now)));
  const lines = linesOf(now);
  let kept = 0;
  // From the end: the places of the changes still to come stay right.
  for (const change of byLine(hunksOf(source, linesOf(proposal))).reverse()) {
    const met = mine.filter(other => meet(change, other));
    if (met.length) {
      if (met.length > 1 || !isSame(change, met[0])) kept++;
      continue;
    }
    const moved = mine.filter(({ to }) => to <= change.from).reduce((sum, { from, to, lines: { length } }) => sum + length - (to - from), 0);
    lines.splice(change.from + moved, change.to - change.from, ...change.lines);
  }
  return { text: lines.join('\n'), kept };
};
