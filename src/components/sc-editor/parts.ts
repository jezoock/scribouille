// What the editor gets of a document, and what is kept aside. Pure: a plugin may use it.
import type { DocumentType } from '../../backend/generated';

/** A document in three parts: the editor only gets the body, and the two others go back to the file as they were. */
export interface Parts {
  /** The front matter of a Markdown document, and the blank lines before the text. */
  head: string;
  body: string;
  /** The blank lines at the end. */
  tail: string;
}

/** YAML between `---`, or TOML between `+++`, whose first line is a key or a comment: a document may also start with a rule. */
const frontMatter = /^(?:---[ \t]*\n(?=#|[^\s:](?:[^:\n]*[^\s:])?:(?:\s|$))(?:.*\n)*?(?:---|\.\.\.)|\+\+\+[ \t]*\n(?:.*\n)*?\+\+\+)[ \t]*(?:\n|$)/;

export const split = (text: string, type: DocumentType): Parts => {
  // In plain text, a blank line is a line like another.
  if (type === 'plain') return { head: '', body: text, tail: '' };
  let start = 0;
  if (type === 'markdown') {
    start = frontMatter.exec(text)?.[0].length ?? 0;
    start += /^(?:[ \t]*\n)*/.exec(text.slice(start))![0].length;
  }
  const lines = text.slice(start).split('\n');
  let last = lines.length;
  while (last > 1 && lines[last - 1].trim() === '') last--;
  const body = lines.slice(0, last).join('\n');
  return { head: text.slice(0, start), body, tail: text.slice(start + body.length) };
};

export const join = ({ head, body, tail }: Parts) => head + body + tail;

/** The front matter alone, to show it. Empty when there is none. */
export const frontMatterOf = ({ head }: Parts) => head.trim();
