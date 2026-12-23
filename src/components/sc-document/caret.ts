// The caret of an editor, as a number of characters from the start of its text: what `<km-editor>` cannot keep when its whole text
// is replaced.

/** Where the caret is. Undefined when it is not in this text. */
export const caretOf = (content: HTMLElement): number | undefined => {
  const { anchorNode, anchorOffset } = getSelection() ?? {};
  if (!anchorNode || !content.contains(anchorNode)) return undefined;
  const range = document.createRange();
  range.setStart(content, 0);
  range.setEnd(anchorNode, anchorOffset!);
  return range.toString().length;
};

/** Where the same place is in a text that changed: after what both have at their start, or before what both have at their end. */
export const follow = (before: string, after: string, caret: number): number => {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start++;
  if (caret <= start) return caret;
  let end = 0;
  while (end < shortest - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return caret >= before.length - end ? after.length - (before.length - caret) : start;
};

/** Puts the caret there. The text must have the focus. */
export const placeCaret = (content: HTMLElement, caret: number) => {
  const texts = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  let left = caret;
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const { length } = node.textContent!;
    if (left <= length) {
      getSelection()?.collapse(node, left);
      return;
    }
    left -= length;
  }
};
