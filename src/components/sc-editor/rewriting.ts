// What `<km-editor>` changes when it writes a whole document again, and which of these changes are only another way to write the same
// thing. Both texts are read here line by line, without k-meleon: each line loses what may be written in another way, and nothing
// else. Two texts with the same lines then differ by the harmless rewrites only:
//
// Markdown
// - the mark of a list (`*`, `+`, `-`; `1)` or `1.`), the spaces after it and the indentation it gives to what it holds, tabs
//   included;
// - the numbers of a list, when all the items have the first one (`1. 1. 1.`);
// - `[X]` for `[x]`, in a task;
// - a heading underlined with `===` or `---`, the `#` that close a heading, the spaces around its text;
// - `_emphasis_` for `*emphasis*`, and `__strong__`, between spaces or punctuation (`__*both*__` becomes `***both***`);
// - a line break written with two spaces, instead of a backslash;
// - `***` or `* * *` for `---`; a fence of `~~~`, or longer than it needs, and the spaces around its info string;
// - `>text` for `> text`, and the lines of a quote or of a list item that go on without their mark;
// - `<https://…>` for `[https://…](https://…)`;
// - a backslash before a punctuation mark that means nothing: `\.`, `\(`…;
// - the blank lines, but between two paragraphs; the spaces at the end of a line.
//
// Fountain
// - the indentation of the title page, and the first value of a key on its line; a page break of more than three `=`, the order of the marks in `_**text**_`;
// - the spaces inside `>centred<`, after the `>` of a transition, before the `^` of a dual dialogue;
// - the blank lines around a scene heading, a page break or a `>` line, the spaces at the end of a line.
//
// Anything else is a real change, whether it matters or not: when in doubt, the document is protected (protection.ts).
import type { DocumentType } from '../../backend/generated';
import { textTypeOf } from '../../plugins/text-types';

export interface Line {
  text: string;
  /** Its number in the text, from 1. */
  number: number;
}

type Container = { kind: 'quote' } | { kind: 'item'; indent: number; list: List };

interface List {
  delimiter: string;
  first: number;
  last: number;
}

/** The parts of a line where a mark of emphasis or a backslash is not one: code, HTML, formulas. */
const verbatim = /(`+)(?!`).*?[^`]\1(?!`)|<[a-z/!][^>]*>|\$[^$]+\$/gi;

const escaped = /\\([\\`*_{}[\]()#+\-.!~|<>&$^=:"'/,;?@%])/g;
const meaningless = `.,;?!()'"/`;

const opensAfter = /^$|[\s(«“‘—–*~"'[]/;
const closesBefore = /^$|[\s.,;:!?…)»”’—–*~"'\]]/;

const inlineForm = (text: string): string => {
  const form = (part: string) =>
    part
      // Without a lookbehind, which the older web views of macOS do not read.
      .replace(/_+/g, (run, at: number) => {
        const [before, after] = [part.charAt(at - 1), part.charAt(at + run.length)];
        const inWikiLink = part.slice(Math.max(at - 2, 0), at) === '[[' || part.slice(at + run.length).startsWith(']]');
        const opens = opensAfter.test(before) && /\S/.test(after);
        const closes = /[^\s\\]/.test(before) && closesBefore.test(after);
        return (opens || closes) && !inWikiLink ? '*'.repeat(run.length) : run;
      })
      .replace(escaped, (whole, character: string, at: number) => (meaningless.includes(character) && part.slice(at, at + 3) !== '\\![' ? character : whole));
  let result = '';
  let end = 0;
  for (const match of text.matchAll(verbatim)) {
    const [link] = /^<https?:\/\/[^\s<>]+>$/i.exec(match[0]) ?? [];
    result += form(text.slice(end, match.index)) + (link ? form(`[${link.slice(1, -1)}](${link.slice(1, -1)})`) : match[0]);
    end = match.index + match[0].length;
  }
  return result + form(text.slice(end));
};

const spaces = (text: string) => /^ */.exec(text)![0].length;

/** A line without the tabs of its indentation, as Markdown counts them. */
const expandIndent = (text: string, column: number) => {
  let width = 0;
  const [indent] = /^[ \t]*/.exec(text)!;
  for (const character of indent) width += character === '\t' ? 4 - ((column + width) % 4) : 1;
  return ' '.repeat(width) + text.slice(indent.length);
};

/** A line that starts a block of HTML: a comment, an element of a page, or any tag alone. A paragraph may also start with a tag. */
const htmlBlock =
  /^ {0,3}<(?:[!?]|\/?(?:address|article|aside|blockquote|body|center|dd|details|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|iframe|li|main|nav|ol|p|pre|script|section|style|summary|table|tbody|td|textarea|tfoot|th|thead|title|tr|ul)(?=[\s/>]|$)|\/?[a-z][a-z\d-]*(?:\s[^<>]*)?>\s*$)/i;

/** What starts lines that are read as they are, and the line that ends them. */
const rawStart = (text: string): ((line: string) => boolean) | undefined => {
  if (/^ {0,3}\$\$/.test(text)) return line => line.includes('$$');
  if (!htmlBlock.test(text)) return undefined;
  const [, tag] = /^ {0,3}<(pre|script|style|textarea)\b/i.exec(text) ?? [];
  if (tag) return line => line.toLowerCase().includes(`</${tag.toLowerCase()}>`);
  if (/^ {0,3}<!--/.test(text)) return line => line.includes('-->');
  return line => line.trim() === '';
};

const markdownLines = (source: string): Line[] => {
  const result: Line[] = [];
  let containers: Container[] = [];
  /** The list that may go on at each depth. */
  let lists: (List | undefined)[] = [];
  let fence: { mark: string; indent: number; depth: number } | undefined;
  let raw: { ends: (line: string) => boolean; depth: number } | undefined;
  /** The line before, when it is of a paragraph: what the next one may still change. */
  let paragraph: { line: Line; prefix: string; lines: number; break: boolean } | undefined;
  /** The last paragraph and the blank lines after it, while there is nothing else. */
  let above: { depth: number; blanks: number } | undefined;

  source.split('\n').forEach((whole, index) => {
    const add = (text: string) => {
      const line = { text, number: index + 1 };
      result.push(line);
      return line;
    };
    let text = expandIndent(whole, 0);
    // In what is read as it is, a tab is not some spaces.
    const tabs = '\t'.repeat(whole.split('\t').length - 1);
    let column = 0;
    let prefix = '';
    let depth = 0;
    const eat = (length: number) => {
      column += length;
      text = expandIndent(text.slice(length), column);
    };

    for (const container of containers) {
      if (container.kind === 'quote') {
        const mark = /^ {0,3}>/.exec(text)?.[0];
        if (!mark) break;
        eat(mark.length);
        if (text.startsWith(' ')) eat(1);
        prefix += '>';
      } else {
        if (text.trim() !== '' && spaces(text) < container.indent) break;
        eat(Math.min(container.indent, spaces(text)));
        prefix += ' ';
      }
      depth++;
    }
    const blank = text.trim() === '';

    if (fence) {
      if (depth >= fence.depth) {
        const closes = new RegExp(`^ {0,3}${fence.mark[0]}{${fence.mark.length},} *$`).test(text);
        add(closes ? `${prefix}\`\`\`` : `${prefix}code:${text.slice(Math.min(fence.indent, spaces(text)))}${tabs}`);
        if (closes) fence = undefined;
        return;
      }
      fence = undefined;
    }
    if (raw) {
      if (depth >= raw.depth) {
        add(`${prefix}raw:${text}${tabs}`);
        if (raw.ends(text)) raw = undefined;
        return;
      }
      raw = undefined;
    }

    if (blank) {
      containers = containers.slice(0, depth);
      if (above) above.blanks++;
      paragraph = undefined;
      return;
    }

    // What opens here: quotes and items.
    const rule = () => /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(text);
    const kept = depth;
    let opened = false;
    const open = (container: Container, sign: string) => {
      containers = [...containers.slice(0, depth), container];
      depth++;
      prefix += sign;
      opened = true;
    };
    while (!(paragraph && depth === containers.length && /^ {0,3}-+ *$/.test(text)) && !rule()) {
      const quote = /^ {0,3}>/.exec(text)?.[0];
      const item = /^( {0,3})([-*+]|(\d{1,9})([.)]))(?=\s|$)/.exec(text);
      if (quote) {
        eat(quote.length);
        if (text.startsWith(' ')) eat(1);
        lists = lists.slice(0, depth);
        open({ kind: 'quote' }, '»');
      } else if (item) {
        eat(item[0].length);
        const after = spaces(text);
        const padding = text.trim() === '' || after > 4 ? 1 : after;
        const delimiter = item[4] ?? item[2];
        const number = Number(item[3] ?? 0);
        let list = lists[depth];
        let sign = item[4] ? `${number}. ` : '- ';
        if (list?.delimiter === delimiter) {
          if (item[4] && (number === list.last + 1 || (number === list.first && number === list.last))) sign = 'n. ';
          list.last = number;
        } else {
          list = { delimiter, first: number, last: number };
          // Another list right after a list: the mark is what tells them apart.
          if (lists[depth]) sign = `new ${sign}`;
        }
        lists = [...lists.slice(0, depth), list];
        open({ kind: 'item', indent: item[0].length + padding, list }, sign);
        eat(Math.min(padding, spaces(text)));
        text = text.replace(/^\[X\](?=\s)/, '[x]');
      } else break;
    }

    const inParagraph = paragraph && !opened;
    if (inParagraph && kept === containers.length) {
      const underline = /^ {0,3}(=+|-+) *$/.exec(text);
      // The underline of a heading of one line. With more lines, the heading is written on one: a real change. Under the definition
      // of a link or of a note, it is not a heading.
      if (underline && paragraph!.lines === 1 && !/^\[[^\]]+\]:/.test(paragraph!.line.text.slice(paragraph!.prefix.length))) {
        const level = underline[1].startsWith('=') ? '#' : '##';
        paragraph!.line.text = `${paragraph!.prefix}${level} ${paragraph!.line.text.slice(paragraph!.prefix.length).trim()}`;
        paragraph = above = undefined;
        return;
      }
    }
    if (rule()) {
      containers = containers.slice(0, depth);
      lists = lists.slice(0, depth);
      add(`${prefix}---`);
      paragraph = above = undefined;
      return;
    }
    const start = /^( {0,3})(`{3,}(?=[^`]*$)|~{3,})(.*)$/.exec(text);
    const heading = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(text);
    const ends = rawStart(text);
    // A line that only goes on with the paragraph, without the marks of what holds it.
    const lazy = inParagraph && kept < containers.length && !start && !heading && !ends;
    if (lazy) {
      const holders = containers.slice(kept);
      prefix += holders.map(({ kind }) => (kind === 'quote' ? '>' : ' ')).join('');
      if (holders.every(({ kind }) => kind === 'item')) text = text.trimStart();
    } else {
      containers = containers.slice(0, depth);
      if (!opened) lists = lists.slice(0, depth);
    }

    if (start) {
      fence = { mark: start[2], indent: start[1].length, depth };
      add(`${prefix}\`\`\`${start[3].trim()}`);
      paragraph = above = undefined;
    } else if (heading) {
      add(`${prefix}${heading[1]} ${inlineForm(heading[2] ?? '')}`.trimEnd());
      paragraph = above = undefined;
    } else if (ends) {
      add(`${prefix}raw:${text}${tabs}`);
      if (!ends(text.replace(/^ *(\$\$|<!--)/, ''))) raw = { ends, depth };
      paragraph = above = undefined;
    } else if (!paragraph && spaces(text) >= 4) {
      add(`${prefix}indented:${text}`);
      above = undefined;
    } else {
      // Without its space, a backslash at the end would be a line break.
      const content = /\\\s+$/.test(text) ? text : text.trimEnd();
      if (inParagraph) {
        if (paragraph!.break) paragraph!.line.text += '\\';
      } else if (above && !opened && above.depth === depth) {
        for (let blanks = above.blanks; blanks > 0; blanks--) add('');
      }
      const line = add(prefix + inlineForm(content));
      paragraph = { line, prefix, lines: inParagraph ? paragraph!.lines + 1 : 1, break: /[^ ] {2,}$/.test(text) };
      above = { depth: containers.length, blanks: 0 };
    }
  });
  return result;
};

/** The lines that Fountain reads the same with or without a blank line around them: a scene heading, a page break, a `>` line. */
const standsAlone = /^(?:(?:int|ext|est|int\.?\/ext|i\/e)[. ]|\.(?!\.)|={3,}$|>)/i;

const sortMarks = (text: string) => text.replace(/[*_]{2,}/g, run => [...run].sort().join(''));

const screenplayLines = (source: string): Line[] => {
  const result: Line[] = [];
  let titlePage = /^[^\s:][^:]*:/.test(source);
  let blanks: Line[] = [];
  let boneyard = false;
  let alone = false;
  source.split('\n').forEach((whole, index) => {
    let text = whole.trimEnd();
    if (text === '') {
      titlePage = false;
      // Two spaces are an empty line of a speech, not the end of it.
      blanks.push({ text: !boneyard && /^ {2,}$/.test(whole) ? '  ' : '', number: index + 1 });
      return;
    }
    const wasAlone = alone;
    alone = !boneyard && standsAlone.test(text);
    if (alone || wasAlone) result.push({ text: '', number: index + 1 });
    else result.push(...blanks);
    blanks = [];
    if (titlePage) {
      text = text.replace(/^(?:\t| {3,})/, '    ');
      const key = result.at(-1);
      if (key?.text.endsWith(':') && text.startsWith('    ')) {
        key.text += sortMarks(text.slice(3));
        return;
      }
    }
    if (!boneyard) {
      if (/^={3,}$/.test(text)) text = '===';
      text = text
        .replace(/^>\s*(.*?)\s*<$/, '> $1 <')
        .replace(/^>\s*/, '> ')
        .replace(/\s*\^$/, ' ^');
    }
    result.push({ text: sortMarks(text), number: index + 1 });
    if (text.includes('/*')) boneyard = !text.slice(text.lastIndexOf('/*')).includes('*/');
    else if (text.includes('*/')) boneyard = false;
  });
  return result;
};

const linesOf: Partial<Record<DocumentType, (source: string) => Line[]>> = {
  markdown: markdownLines,
  screenplay: screenplayLines,
};

/** Without any harmless rewrite. */
const plainLines = (source: string): Line[] => source.split('\n').map((text, index) => ({ text, number: index + 1 }));

/**
 * The number of the first line that `<km-editor>` really changes when it writes `source` as `written`. Undefined when both are the
 * same, or differ by harmless rewrites only.
 */
export const firstRealChange = (type: DocumentType, source: string, written: string): number | undefined => {
  if (source === written) return undefined;
  const lines = linesOf[type] ?? textTypeOf(type)?.lines ?? plainLines;
  const [before, after] = [lines(source), lines(written)];
  const index = before.findIndex(({ text }, position) => text !== after[position]?.text);
  if (index >= 0) return before[index].number;
  return after.length > before.length ? (before.at(-1)?.number ?? 1) : undefined;
};
