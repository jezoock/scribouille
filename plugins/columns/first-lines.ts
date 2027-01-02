// The first lines of a document, for its card at rest: what the writer wrote, without the marks of the syntax nor the front matter. This is
// not a reader of Markdown: the active card has the real one. Pure.
import type { DocumentType } from '../../src/backend/generated';
import { split } from '../../src/components/sc-editor/parts';

export interface Block {
  /** Its lines are kept. */
  text: string;
  /** The level of a heading, from 1. */
  level?: number;
}

/** More than a card shows, and little enough for a thousand of them. */
const longest = { source: 3000, blocks: 8, text: 600 };

/** The text of a line of Markdown. */
const inline = (text: string) =>
  text
    .replace(/!?\[([^\]]*)\](?:\([^()\s]*(?:\s+"[^"]*")?\)|\[[^\]]*\])/g, '$1')
    .replace(/<(https?:[^>\s]+|[^@>\s]+@[^>\s]+)>/g, '$1')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/(`+)(.+?)\1/g, '$2')
    .replace(/(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/(?<![\p{L}\p{N}\\])([*_])(?=\S)(.+?)(?<=[^\s\\])\1(?![\p{L}\p{N}])/gu, '$2')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .trim();

/** What a line adds: some text, a heading, the end of a block (null), or nothing (undefined). */
type Read = (line: string, previous?: Block) => Block | null | undefined;

const markdown: Read = (line, previous) => {
  const text = line.replace(/^\s*(?:>\s?)+/, '').trim();
  if (!text || /^(?:([-*_])\s*)(?:\1\s*){2,}$/.test(text) || /^(?:`{3}|~{3})/.test(text)) return null;
  if (/^=+$/.test(text) && previous) {
    previous.level = 1;
    return null;
  }
  if (/^\[[^\]]+\]:\s/.test(text) || /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/.test(text)) return undefined;
  const [, marks, heading] = /^(#{1,6})\s+(.*?)(?:\s+#+)?$/.exec(text) ?? [];
  if (marks) return { text: inline(heading), level: marks.length };
  const [, bullet, item] = /^([-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(text) ?? [];
  if (bullet) return { text: `${/\d/.test(bullet) ? bullet : '•'} ${inline(item)}` };
  if (text.startsWith('|')) return { text: inline(text.replace(/^\||\|$/g, '').replace(/\s*\|\s*/g, ' · ')) };
  return { text: inline(text) };
};

const screenplay: Read = line => {
  const text = line.replace(/\s*\^$/, '').trim();
  if (!text || /^={3,}$/.test(text)) return null;
  const isHeading = /^(?:(?:int|ext|est|int\.?\/ext|i\/e)[. ]|\.(?!\.)|#)/i.test(text);
  const words = text
    .replace(/\s*#[^#]+#$/, '')
    .replace(/^(?:\.(?!\.)|[@!~]|#+\s*|=\s*|>\s*)/, '')
    .replace(/\s*<$/, '')
    .replace(/(\*{1,3}|_)(?=\S)(.+?)(?<=\S)\1/g, '$2');
  return isHeading ? { text: words, level: 3 } : { text: words };
};

const plain: Read = line => (line.trim() ? { text: line.trimEnd() } : null);

/** The title of a screenplay, then its text without its title page. */
const openScreenplay = (source: string) => {
  const page = /^(?:[^\s:][^:\n]*:.*\n?|[ \t]+\S.*\n?)+/.exec(source)?.[0] ?? '';
  const title = /^title:\s*(.+)/im.exec(page)?.[1];
  return { title, text: source.slice(page.length) };
};

const without = (source: string, type: DocumentType) => {
  if (type === 'markdown') return source.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  return type === 'screenplay' ? source.replace(/\/\*[\s\S]*?(?:\*\/|$)|\[\[[\s\S]*?(?:\]\]|$)/g, '') : source;
};

/** Empty: the document has no text. */
export const firstLines = (source: string, type: DocumentType): Block[] => {
  let text = without(split(source, type).body.slice(0, longest.source), type);
  const blocks: Block[] = [];
  if (type === 'screenplay') {
    const opening = openScreenplay(text);
    if (opening.title) blocks.push({ text: opening.title.replace(/[*_]/g, ''), level: 1 });
    text = opening.text;
  }
  const read = { markdown, screenplay }[type as string] ?? plain;
  let open = false;
  let length = 0;
  for (const line of text.split('\n')) {
    const last = blocks.at(-1);
    const block = read(line, open ? last : undefined);
    if (block === undefined) continue;
    if (block?.text) {
      if (open && !block.level) last!.text += `\n${block.text}`;
      else if (blocks.length === longest.blocks || length > longest.text) break;
      else blocks.push(block);
      length += block.text.length;
    }
    open = !!block && !block.level;
  }
  return blocks;
};
