import { Component, Element, Event, EventEmitter, Host, Method, Prop, h } from '@stencil/core';
import { fr as editorLabels } from 'k-meleon/labels/fr';
import type { Backend } from '../../backend/backend';
import type { EntryPath, Project } from '../../backend/generated';
import { fr as texts } from '../../i18n/fr';
import type { ErrorDetail } from '../../zones';

/**
 * The middle: the text. A placeholder until T11 puts the tabs and the documents in it: a sample text, saved nowhere. `sc-app`
 * makes a new one for each project.
 */
@Component({
  tag: 'sc-editor',
  styleUrl: 'sc-editor.scss',
})
export class ScEditor {
  @Element() host!: HTMLElement;

  @Prop() backend!: Backend;
  @Prop() project!: Project;
  /** Only the text is shown: no tab, no toolbar. */
  @Prop() focusMode = false;

  /** The document that is shown changed: null when none is. */
  @Event() scCurrentDocument!: EventEmitter<EntryPath | null>;
  @Event() scError!: EventEmitter<ErrorDetail>;

  /** Shows a document, in its tab. */
  @Method()
  async openDocument(_path: EntryPath) {
    // Nothing to open yet: T11.
  }

  /**
   * Saves every document that is not. False when one could not be, and the project must stay: the editor says why. `sc-app`
   * calls it before it closes the project.
   */
  @Method()
  async save() {
    return true;
  }

  /** The application moved an entry, or sent it to the trash (`to` null): the open documents follow. */
  @Method()
  async entryMoved(_from: EntryPath, _to: EntryPath | null) {
    // No open document yet: T11.
  }

  /** Puts the keyboard in the text. */
  @Method()
  async focusText() {
    // Both are loaded when first used: wait for the editor to be there, then to have its content. A test in the simulated DOM has
    // no `componentOnReady`.
    await (this.host as HTMLScEditorElement).componentOnReady?.();
    await this.host.querySelector('km-editor')?.componentOnReady?.();
    this.host.querySelector<HTMLElement>('.km-editor__content')?.focus({ preventScroll: true });
  }

  render() {
    return (
      <Host class={{ '--focus': this.focusMode }}>
        <div class="sc-editor__page">
          <km-editor type="markdown" toolbar label={texts.editorLabel} labels={editorLabels} value={texts.sampleText}></km-editor>
        </div>
      </Host>
    );
  }
}
