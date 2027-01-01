// A panel of a plugin in the text, once its button was pressed: what it gets of the editor, and what it shows. See docs/plugins.md.
import type { EditorPlace, OpenDocument } from '../../plugins/api';
import type { Point } from '../../plugins/host';
import { rewriteText } from './protection';

/** What the editor does for its panels. */
export interface EditorOfPanels extends Pick<EditorPlace, 'document' | 'documents' | 'focusText'> {
  /** What one of them shows changed. */
  panelChanged(): void;
  panelFailed(panel: TextPanel): void;
}

export class TextPanel {
  zone?: HTMLScPluginZoneElement;
  /** What its button says. */
  isOpen = false;
  /** The document whose text gives its place. */
  covered?: OpenDocument;
  /** The last press is not finished. */
  isBusy = false;
  readonly place: EditorPlace;
  private readonly listeners = new Set<() => void>();
  private isOver = false;

  constructor(
    readonly point: Point<'editorPanels'>,
    private readonly editor: EditorOfPanels,
    button: HTMLElement,
  ) {
    const { listeners } = this;
    this.place = {
      button,
      get document() {
        return editor.document;
      },
      get documents() {
        return editor.documents;
      },
      onChange: listener => {
        // Each call has its own: the same function can listen twice.
        const heard = () => listener();
        listeners.add(heard);
        return () => void listeners.delete(heard);
      },
      focusText: async () => void (this.isOver || (await editor.focusText())),
      cover: document => this.set({ covered: document }),
      setOpen: isOpen => this.set({ isOpen }),
      rewrite: rewriteText,
    };
  }

  /** The documents changed. */
  changed() {
    for (const listener of [...this.listeners]) void this.point.plugin.follow(listener).then(isDone => isDone || this.isOver || this.editor.panelFailed(this));
  }

  /** What the plugin still does has no effect on the editor. */
  end() {
    this.isOver = true;
    this.listeners.clear();
    this.covered = undefined;
    this.isOpen = false;
  }

  private set(state: Partial<Pick<TextPanel, 'covered' | 'isOpen'>>) {
    if (this.isOver || Object.entries(state).every(([name, value]) => this[name as keyof typeof state] === value)) return;
    Object.assign(this, state);
    this.editor.panelChanged();
  }
}
