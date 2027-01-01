// What an LLM gets of a document, and what its answer becomes: see docs/proposals.md. No state, no page.
import type { SelectedValue } from 'k-meleon';
import type { Action, DocumentType } from '../../src/backend/generated';
import { differences, type Block, type Piece } from '../../src/differences';
import { merge } from '../../src/merge';
import type { EditorPlace, ReadText } from '../../src/plugins/api';
import { countWords } from '../../src/words';

/** What a request is about. */
export interface Target {
  text: string;
  type: DocumentType;
  words: number;
  /** The part of the document it is, which `<km-editor>` finds again. Without it, the whole document. */
  selection?: SelectedValue;
  inCode: boolean;
}

/** The selection when there is one, else the whole text. Spaces are not a selection, and the selection of everything is the document. */
export const targetOf = ({ text: body, type, selected, inCode }: ReadText): Target => {
  const isPart = !selected.empty && selected.value.trim() !== '' && selected.value !== body;
  const text = isPart ? selected.value : body;
  return {
    text,
    // No LLM has to know the syntax around a piece of code, and it would put its answer in this syntax.
    type: isPart && inCode ? 'plain' : type,
    words: countWords(text),
    selection: isPart ? selected : undefined,
    inCode: isPart && inCode,
  };
};

/** What a proposal would make of the text: everything the user has to know before accepting it. */
export interface Outcome {
  /** The text as it is now, and as it will be: what is shown is the difference between them. */
  before: string;
  after: string;
  blocks: Block[];
  /** How many passages change. */
  changes: number;
  /** How many passages of the proposal are left out, since the user changed them meanwhile. */
  kept: number;
  /** The first line of the proposal that the rich view cannot hold as it is. */
  lost?: string;
  /** The proposal is far shorter than what it was made from, when nobody asked for it: the LLM may have stopped too soon. */
  shortened: boolean;
}

/** Under this many words, a shorter text says nothing. */
const fewWords = 20;

const isShortened = ({ kind }: Action, before: string, after: string) => {
  const words = countWords(before);
  return kind !== 'modify' && words >= fewWords && countWords(after) < (words * 2) / 3;
};

/**
 * `now`: what the document has at this moment. In the rich view, all the texts are compared as the editor writes them: it writes the whole
 * document in this form at the next edit anyway, and only real changes are then shown.
 */
export const outcomeOf = async (target: Target, action: Action, answer: string, now: ReadText, rewrite: EditorPlace['rewrite']): Promise<Outcome> => {
  const form = { type: now.type, asIs: now.asIs || target.inCode };
  const written = async (text: string) => (await rewrite(text, form)).text;
  const [before, proposal] = await Promise.all([written(target.selection ? target.text : now.text), rewrite(answer, form)]);
  let after = proposal.text;
  let kept = 0;
  if (!target.selection) {
    const base = await written(target.text);
    const merged = merge(base, before, after);
    kept = merged.kept;
    if (before !== base) after = await written(merged.text);
  }
  const blocks = differences(before, after);
  return {
    before,
    after,
    blocks,
    changes: blocks.filter(({ changed }) => changed).length,
    kept,
    lost: proposal.lost,
    shortened: isShortened(action, target.text, answer),
  };
};

/**
 * The pieces of a change cut into the lines to show. The end of a paragraph that comes or goes alone is drawn (¶), since nothing else
 * would say it, and two texts with nothing in common come one after the other.
 */
export const linesOf = ({ before, after, together: pieces }: Extract<Block, { changed: true }>): Piece[][] => {
  if (!pieces.length) return [[{ text: '¶', change: before.length > after.length ? 'removed' : 'added' }]];
  const isWhole = pieces.length > 1 && pieces.every(({ change }) => change);
  const lines: Piece[][] = [[]];
  pieces.forEach((piece, index) => {
    if (isWhole && index > 0) lines.push([]);
    const { change } = piece;
    const isBreak = !!change && !piece.text.trim() && piece.text.includes('\n');
    // Without this break, the text goes on in the same line.
    if (isBreak && change === 'removed') return void lines[lines.length - 1].push({ text: '¶', change });
    const [first, ...others] = piece.text.split('\n');
    const add = (text: string) => text && lines[lines.length - 1].push({ ...piece, text });
    add(isBreak ? `${first}¶` : first);
    for (const text of others) {
      lines.push([]);
      add(text);
    }
  });
  return lines;
};
