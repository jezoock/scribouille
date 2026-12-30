import { Component, Element, Event, EventEmitter, Host, Prop, h } from '@stencil/core';
import { fr as texts } from '../../i18n/fr';
import type { Question } from '../../plugins/api';
import { Dialog, openDialog } from '../dialog';

/** A question of a plugin to the user. `sc-app` shows one at a time, and removes it after the answer. */
@Component({
  tag: 'sc-question',
  styleUrl: '../dialog.scss',
})
export class ScQuestion {
  @Element() host!: HTMLElement;

  @Prop() question!: Question;

  @Event() scAnswer!: EventEmitter<boolean>;

  componentDidLoad() {
    // The answer that changes nothing has the keyboard first.
    void openDialog(this.host, '[data-answer="cancel"]');
  }

  render() {
    const { title, text, action, dismiss = texts.cancel } = this.question;
    return (
      <Host>
        <Dialog id="sc-question-title" title={title} onClose={() => this.scAnswer.emit(false)}>
          {text && <p>{text}</p>}
          <div class="sc-dialog__buttons">
            <ds-trigger type="button" mods="stl-2" data-answer="cancel" onClick={() => this.scAnswer.emit(false)}>
              {dismiss}
            </ds-trigger>
            <ds-trigger type="button" mods="stl-1" data-answer="confirm" onClick={() => this.scAnswer.emit(true)}>
              {action}
            </ds-trigger>
          </div>
        </Dialog>
      </Host>
    );
  }
}
