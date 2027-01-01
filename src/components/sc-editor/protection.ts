// What keeps a document whole. `<km-editor>` gives back the text it was given until the first edit, and then writes the whole
// document again in its own way: see docs/editor.md.
import type { DocumentType } from '../../backend/generated';
import type { Rewritten, TextForm } from '../../plugins/api';
import { loadTextType, textTypeOf } from '../../plugins/text-types';
import { firstRealChange } from './rewriting';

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

/**
 * How a document can be edited:
 * - `free`: in the rich view, that changes nothing but what the user edits, and harmless forms (rewriting.ts);
 * - `protected`: as text, in the source view. The rich view would change something else, first at this line of the document;
 * - `locked`: not at all. It has characters that no view of the editor keeps.
 */
export type Protection = { kind: 'free' } | { kind: 'protected'; line: number; excerpt: string } | { kind: 'locked' };

/** Control characters, a line end of the first Macs included: the page would lose them. */
// eslint-disable-next-line no-control-regex
const unkept = /[\0-\x08\x0b-\x1f\x7f]/;

/** A text without these characters. */
const withoutUnkept = (text: string) => text.replace(/\r\n?/g, '\n').replace(new RegExp(unkept, 'g'), '');

export type Rewrite = (type: DocumentType, text: string) => string;

let rewriteOnce: Promise<Rewrite> | undefined;

/**
 * What gives the text that `<km-editor>` writes for a whole document. Loaded once, with the types of text of the application. `type`: the
 * one of the document, that a plugin may have to load.
 */
export const loadRewrite = async (type?: DocumentType): Promise<Rewrite> => {
  if (type) await loadTextType(type);
  return (rewriteOnce ??= (async () => {
    // The modules of the editor itself, and not a second copy of them: it has no public function for this yet.
    const [{ readValue, writeValue }, { markdown }] = await Promise.all([
      import('k-meleon/dist/collection/core/format.js'),
      import('k-meleon/dist/collection/types/markdown/index.js'),
    ]);
    return (type, text) => {
      const added = textTypeOf(type);
      // Plain text is written as it is read, line by line. The editor takes a text whose plugin failed for one.
      if (type === 'plain' || added === null) return text;
      const textType = type === 'markdown' ? markdown : added?.type;
      // The document has just changed its type, whose plugin is not loaded: nothing says yet what the editor would write.
      return textType ? writeValue(textType, readValue(textType, text)) : '';
    };
  })());
};

export const protectionOf = (parts: Parts, type: DocumentType, rewrite: Rewrite): Protection => {
  const { head, body } = parts;
  if (unkept.test(join(parts))) return { kind: 'locked' };
  const line = firstRealChange(type, body, rewrite(type, body));
  if (line === undefined) return { kind: 'free' };
  return { kind: 'protected', line: head.split('\n').length - 1 + line, excerpt: body.split('\n')[line - 1].trim() };
};

/** What the editor would make of a text that comes from elsewhere. */
export const rewriteText = async (source: string, { type, asIs }: TextForm): Promise<Rewritten> => {
  const kept = withoutUnkept(source);
  if (asIs) return { text: kept };
  const text = (await loadRewrite(type))(type, kept);
  // The blank lines at the end are not in the text that the editor gets.
  const line = firstRealChange(type, kept.replace(/\n+$/, ''), text.replace(/\n+$/, ''));
  if (line === undefined) return { text };
  const following = kept.split('\n').slice(line - 1);
  return { text, lost: following.find(words => words.trim())?.trim() ?? '' };
};
