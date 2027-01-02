# The proposals of an LLM

"Nettoyer", "Améliorer" and "Modifier": a program of the user, or an online service with a key of the user ([llm.md](llm.md)), gets the selection or the document, and its answer is a proposal that the user accepts or refuses as a whole. Nothing changes the text without this answer.

This is the official plugin `review` (« Relecture », [plugins.md](plugins.md)): without it, the window shows nothing of an LLM, and the native code sleeps. The application keeps the native code and the prompts.

| Where (`plugins/review/`)                               | What                                                                                                        |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `plugin.json`, `index.ts`                               | The panel in the text, with its button and its shortcut, and the section « IA » of the settings             |
| `review-panel.tsx`                                      | The request from its choice to its answer, and the line under the text that says what runs or waits         |
| `review.ts`                                             | Pure: what a request is about (`targetOf`), what a proposal makes of the text (`outcomeOf`), its lines      |
| `run.ts`                                                | `Run`: the life of one run, without the page                                                                |
| `review-actions.tsx`                                    | The choice: what would be sent, the actions, the program and where it sends the text                        |
| `review-proposal.tsx`                                   | The differences in the place of the text, the warnings, the answers                                         |
| `review-settings.tsx`                                   | The program that reviews the texts, and the custom command                                                  |
| `fr.ts`                                                 | Its texts, with those of the errors of a program: the application does not know its name                    |
| `src/differences.ts`, `merge.ts` and `words.ts`         | Pure, and of the application: by lines then by words; a proposal put together with what was typed meanwhile |
| `EditorPlace` and `OpenDocument` (`src/plugins/api.ts`) | The only way to the text: see [A panel in the text](plugins.md#a-panel-in-the-text)                         |

There is one `review-panel` for the project, so there is one request at a time in the project, and in the application since a project is closed before another one opens. A run that was stopped may take a moment to end: the next one waits for it (`run.ts`), instead of failing with `llmBusy`.

## What is sent

- The selection when there is one, else the whole document. A selection of spaces, or of everything, is the whole document.
- Never the front matter: `<km-editor>` does not have it.
- A selection inside a block of code is sent as plain text: no LLM has to know the syntax around it.
- In the source view, the source; in the rich view, what `<km-editor>` gives in the syntax of the type.
- Nothing from an empty document, nor from one that is read-only in its view: the panel says why.

The program is asked the first time, and never chosen silently: the text may leave the computer. The panel says where it goes each time. The programs are looked for each time the panel opens. The same list is in the settings, where the user can also set a command of their own, and give a key to an online service and choose its model. A service is in the list once it has both, with the name of its model, since each review is paid for. One that was chosen and lost its key or its model is said to be missing: nothing takes its place. Both read the choice again each time they open (`llm_choice`): there is no event from one to the other. The arguments of the command are typed one per line, and the blank lines are left out: an empty argument cannot be typed. The rest is in [security.md](security.md#the-custom-command).

## What is shown is what is written

In the rich view, the text sent, the text of now and the proposal are all compared **as `<km-editor>` writes them** (`EditorPlace.rewrite`). The list marks that an LLM changes are then not differences, and what `replace` gets is already in its final form. What the view cannot hold is said (`lost`), with the first line concerned. In the source view, in a plain text and in a block of code, texts are compared and written as they are.

A proposal is recomputed from the text of now when it is shown, each time the document changes under it, and when it is accepted. If this last time gives something else than what is on the screen, the new differences are shown with a sentence, and nothing is written.

## What the user typed meanwhile

- **On the whole document**, `merge(base, now, proposal)` puts the changes of the LLM in the text of now, line by line. Where both changed the same lines, the version of the user stays, and a sentence counts these passages.
- **On a selection**, `replace` finds the passage where the edits took it. When the passage itself changed, or when the view is another one, it gives `false`: nothing is written, and the user can copy the proposal or start again from the choice.
- **A document in conflict or gone** can get a proposal, which goes in its text only: the choice between the versions stays to be made.
- Closing the tab or the project stops the run and drops the proposal. Going back to the text (Escape) does not: the proposal waits.

An accepted proposal is one undo step, saved like what is typed.

## The interface

- The end of a run never takes the focus and never moves the text away: the line says it, and a status region announces it. `Ctrl+Shift+K` (neither L, which searches the selection with Google on a Mac, nor a letter that a web view or GTK takes: C, E, I, J, P, R, U) goes to whatever there is: the choice, the button that stops, or the differences. In the focus mode it is the way in, and the line stays, without a frame.
- The selection stays in sight while the panel has the keyboard, thanks to the CSS Custom Highlight API. In a web view without it, it is not drawn while a field of the panel is used, but it is not lost.
- The waiting time is told by steps of 10 s, then by minutes. Codex sends nothing before its end: the line says so.
- "Accepter" ignores the second click of a double click, which may have started on "Voir les différences".
- A warning is shown when "Nettoyer" or "Améliorer" gives back at least a third fewer words: some models stop before the end without an error.

## Limits

- When more than 1,000 paragraphs change (2,000 removed and added), `differences` compares them place by place. If their number is not the same, it gives one change for the whole passage: in `merge`, this change meets anything that was typed, and the text of the user stays as it is.
- No real program was run to check this: the simulation, and a script that plays the samples of `src-tauri/src/llm/samples/`.
