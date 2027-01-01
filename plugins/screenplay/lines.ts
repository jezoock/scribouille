// The lines of a screenplay in the one form that two harmless writings of it have (`lines` of `registerTextType`). `<km-editor>` changes only
// these, which mean the same in Fountain:
// - the indentation of the title page, and the first value of a key on its line; a page break of more than three `=`, the order of the
//   marks in `_**text**_`;
// - the spaces inside `>centred<`, after the `>` of a transition, before the `^` of a dual dialogue;
// - the blank lines around a scene heading, a page break or a `>` line, the spaces at the end of a line.
import type { Line } from '../../src/plugins/api';

/** The lines that Fountain reads the same with or without a blank line around them: a scene heading, a page break, a `>` line. */
const standsAlone = /^(?:(?:int|ext|est|int\.?\/ext|i\/e)[. ]|\.(?!\.)|={3,}$|>)/i;

const sortMarks = (text: string) => text.replace(/[*_]{2,}/g, run => [...run].sort().join(''));

export const lines = (source: string): Line[] => {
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
