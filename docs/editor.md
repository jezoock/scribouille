# The editor

The middle of the window: documents in tabs, that are saved by themselves, never lost and never damaged. The rules of the disk are in [contracts.md](contracts.md), and what a zone is in [architecture.md](architecture.md).

| Where (`src/components/`)                             | What                                                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `sc-editor/protection.ts`                             | What the editor may touch: the view a document opens in                                                      |
| `sc-editor/parts.ts`                                  | The front matter kept aside. Without the editor: a plugin may import it                                      |
| `sc-editor/rewriting.ts`                              | The list of the harmless rewrites, but those of the plugins                                                  |
| `sc-editor/tabs.ts`, `shortcuts.ts`                   | The names of the tabs, the tabs kept for the next start (`localStorage`, `sc-tabs:<project>`), the shortcuts |
| `sc-editor/sc-editor.tsx`                             | The tabs, and what the window asks (`openDocument`, `save`, `entryMoved`, `focusText`)                       |
| `sc-document/sc-document.tsx`, `sc-document/caret.ts` | The page of a document: its messages, its `<km-editor>`, its caret when the text is replaced                 |

A tab that is behind keeps its page, hidden: caret, scroll and undo history stay. At the start, only the document in front is read; the others are when their tab is first shown.

A document whose official plugin is not there has its tab too, with a message in the place of the text and a button to the plugins ([plugins.md](plugins.md#a-text-type)). It is kept as the others: once the plugin is back, or the document renamed to a type of the application, the tab has its text.

## The live documents

They are in `src/documents/`, out of the editor, because a tab is not the only place that shows a document: a view may too, and both must have one text, one autosave and one conflict. `sc-app` makes a `DocumentStore` for each project and closes it with the project.

| Where (`src/documents/`) | What                                                                                                      |
| ------------------------ | --------------------------------------------------------------------------------------------------------- |
| `open-document.ts`       | `OpenDocument`: the life of one document, without the page. Only the store has it                         |
| `document-store.ts`      | `DocumentStore`: one `OpenDocument` for each path, and what is done for all of them                       |
| `live-document.ts`       | `LiveDocument`: what a place gets of a document. The type that a plugin will have ([plugins](plugins.md)) |

- **A place** is a tab or a card. Each asks for its own `LiveDocument`: `use(path)`, or `hold(path)` and later `open()` for a tab that is not shown yet. The document is read once, whoever asks. It has nothing of its own but its listeners: the text, the path and the problem are those of the document.
- **Typing in one place** tells the others (`typed`), never the one that types, which keeps its caret and its undo history. The others take the text as one from the disk: their undo history starts again, so that undo never removes what was typed elsewhere. A page that nobody sees (another tab, a proposal over it, a view in the place of the editor) only notes that its text is old: it takes the new one before it is painted again, gets the keyboard, or gives its text to an LLM, and what it could still write meanwhile is ignored.
- **The store looks after every document, with a tab or not**: the changes of the disk, the save when the window loses the focus or before something closes, the entries that move or go to the trash. When a save that was asked for is refused, `sc-editor` shows the document in a tab, which says why.
- **Released** by its last place, a document is saved, then forgotten. When it cannot be (the disk refuses, a conflict, it is gone with something typed), it stays, and gets a tab behind the one in front. Asked for again meanwhile, it is the same one.
- **In a view that only shows it** (`api.documents.mount`, `reading` of `sc-document`), the page has no toolbar nor message and is as high as its text. It always has the formatting, even where the protection would open the source view: it writes nothing.
- **Given up** ("Fermer sans enregistrer") or in the trash, it is `closed` in all its places. What was typed between the save and the trash is not given up: the document is then gone, and the user decides.
- **One path, one document, always.** When a document moves to the path of another one, the disk had nothing there, so the other one is gone. If its text is only here, it goes on under the name of a copy, where "Recréer le document" works. Else it is closed.

## The life of a document

`OpenDocument` does what ["The life of a document"](contracts.md#the-life-of-a-document) says. What it adds:

- Everything it asks to the disk goes one at a time, in one loop (`work`), which looks each time at what is to be done now. An event only says what changed.
- A text that is put back as it was while another one is being written is not saved yet: it is written again.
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

## The text, for the rest of the application

`sc-document` is the only one that touches `<km-editor>`: `readContent` gives its text and its selection, `replaceContent` puts another one in their place in one undo step, saved like any other change, and only if the text is still the one that was read.

A plugin gets them as `OpenDocument.read` and `replace`, with a panel in the text ([plugins.md](plugins.md#a-panel-in-the-text)). `sc-editor` has the buttons of these panels beside the tabs, and each one is a `TextPanel` (`sc-editor/text-panel.ts`) from its first press until it fails or its project closes. The page of a document whose place is taken (`covered`) only shows its messages: the text is hidden, never removed, so its caret and its history are there when it comes back.
