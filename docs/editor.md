# The editor

The middle of the window: documents in tabs, that are saved by themselves, never lost and never damaged. The rules of the disk are in [contracts.md](contracts.md), and what a zone is in [architecture.md](architecture.md).

| Where (`src/components/`)                             | What                                                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `sc-editor/open-document.ts`                          | `OpenDocument`: the life of one document, without the page                                                   |
| `sc-editor/protection.ts`                             | What the editor may touch: the front matter kept aside, the view a document opens in                         |
| `sc-editor/rewriting.ts`                              | The list of the harmless rewrites                                                                            |
| `sc-editor/tabs.ts`, `shortcuts.ts`                   | The names of the tabs, the tabs kept for the next start (`localStorage`, `sc-tabs:<project>`), the shortcuts |
| `sc-editor/sc-editor.tsx`                             | The tabs, and what the window asks (`openDocument`, `save`, `entryMoved`, `focusText`)                       |
| `sc-document/sc-document.tsx`, `sc-document/caret.ts` | The page of a document: its messages, its `<km-editor>`, its caret when the text is replaced                 |

A tab that is behind keeps its page, hidden: caret, scroll and undo history stay. At the start, only the document in front is read; the others are when their tab is first shown.

## The life of a document

`OpenDocument` does what ["The life of a document"](contracts.md#the-life-of-a-document) says. What it adds:

- Everything it asks to the disk goes one at a time, in one loop (`work`), which looks each time at what is to be done now. An event only says what changed.
- It saves 1 s after the last key, every 10 s when the typing never pauses, and when the window or the text loses the focus.
- After a failure it tries again after 2 s, then twice as long each time, up to a minute. The user is told at the third failure in a row, or at once when a save was asked for.
- After a conflict, a document that is gone or a failure, a message above the text gives the choices. It is announced to a screen reader and never takes the focus. In the focus mode it stays, and a line tells of a document that is in another tab.
- A text that comes from the disk starts the undo history again, so that undo never brings back, without a word, what the other application replaced.

## The protection

Until the first edit, `<km-editor>` gives back the text it was given. Then it writes the **whole** document again, in its own form. So, when a document opens:

1. The front matter (`---`, `+++`) and the blank lines at both ends are kept out of the editor, and put back as they were.
2. The rest is written as the editor would, and compared line by line with the original (`firstRealChange`). Only forms of the list at the top of `rewriting.ts` may differ.
3. Nothing else differs: the rich view. Something does: the source view, where nothing is rewritten, with a message that quotes the first line concerned. "Voir la mise en forme" shows the rich view, read-only until the user chooses to write there. Control characters, which no view keeps: read-only.

The list only grows with a test, and with the proof that the document means the same: `protection.spec.ts` compares the HTML that `commonmark`, another parser, gives for the examples of CommonMark and for random documents. When in doubt, protect.

## For what comes next

The document in front is `front` in `sc-editor`: `front.document` has its `path`, `type` and `text` (all of it, front matter included). Its `<km-editor>` is in the `sc-document` that is not hidden, and has the body only. To replace this body in one undo step: `setValue(text, { addToHistory: true, emit: true })`; the change is then saved like any other. A protected document is in the source view, where this works too.
