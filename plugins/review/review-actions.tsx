import { Component, Element, Event, EventEmitter, Host, Listen, Prop, State, h } from '@stencil/core';
import type { Action, Provider, ProviderId } from '../../src/backend/generated';
import { fr as texts } from './fr';
import { Programs, currentProgram, knownPrograms, modelOf } from './programs';
import type { Target } from './review';

/**
 * The choice of what to do with the text: the selection or the document, the three actions, and the program that does it. The first
 * time, the program is the question, since the text may leave the computer. It is a dialog beside the text, which stays in sight:
 * Escape, or going elsewhere, closes it.
 */
@Component({
  tag: 'review-actions',
  styleUrls: ['choices.scss', 'review-actions.scss'],
})
export class ReviewActions {
  /** The choices are other ones: the first one gets the keyboard. */
  private toFocus = true;

  @Element() host!: HTMLElement;

  /** Undefined when nothing can be done: `obstacle` says why. */
  @Prop() target?: Target;
  @Prop() obstacle?: string;
  /** The programs, once they are known. */
  @Prop() providers?: Provider[];
  /** The one the user chose. */
  @Prop() provider: ProviderId | null = null;
  /** Why the programs are not known. */
  @Prop() failure?: string;
  /** The last instruction of the user, to try another one from it. */
  @Prop() instruction = '';
  /** What opens and closes the panel: a click on it is not a click elsewhere. */
  @Prop() anchor?: HTMLElement;

  /** The user wants another program than the one of last time. */
  @State() changing = false;
  @State() isMissing = false;

  @Event() reviewAsk!: EventEmitter<Action>;
  @Event() reviewProgram!: EventEmitter<ProviderId>;
  /** What is typed as an instruction, to find it again. */
  @Event() reviewInstruction!: EventEmitter<string>;
  /** `back`: the keyboard goes back to the text. */
  @Event() reviewClose!: EventEmitter<{ back: boolean }>;

  componentDidLoad() {
    this.host.querySelector<HTMLElement>('.review-actions__panel')?.focus({ preventScroll: true });
    this.focusFirst();
  }

  componentDidUpdate() {
    this.focusFirst();
  }

  /** The first choice gets the keyboard once it is there, unless the user went elsewhere meanwhile. */
  private focusFirst() {
    const first = this.toFocus && this.host.querySelector<HTMLElement>('[data-first]');
    if (!first) return;
    this.toFocus = false;
    const { activeElement } = document;
    if (!activeElement || activeElement === document.body || this.host.contains(activeElement)) first.focus({ preventScroll: true });
  }

  @Listen('pointerdown', { target: 'document', capture: true })
  onPointerElsewhere(event: PointerEvent) {
    const target = event.target as Node;
    if (!this.host.contains(target) && !this.anchor?.contains(target)) this.reviewClose.emit({ back: false });
  }

  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    this.reviewClose.emit({ back: true });
  };

  private readonly onFocusOut = ({ relatedTarget }: FocusEvent) => {
    if (relatedTarget && !this.host.contains(relatedTarget as Node) && !this.anchor?.contains(relatedTarget as Node)) this.reviewClose.emit({ back: false });
  };

  private get current() {
    return currentProgram(this.providers, this.provider);
  }

  private choose(id: ProviderId) {
    this.changing = false;
    this.toFocus = true;
    this.reviewProgram.emit(id);
  }

  private readonly modify = (event?: Event) => {
    event?.preventDefault();
    const instruction = this.instruction.trim();
    this.isMissing = !instruction;
    if (instruction) this.reviewAsk.emit({ kind: 'modify', instruction });
    else this.host.querySelector('textarea')?.focus();
  };

  private renderAction(kind: 'clean' | 'improve', label: string, hint: string) {
    return (
      <button type="button" class="review-choice" data-first={kind === 'clean' || undefined} data-action={kind} onClick={() => this.reviewAsk.emit({ kind })}>
        <strong>{label}</strong>
        <span>{hint}</span>
      </button>
    );
  }

  private renderActions(current: ProviderId) {
    return [
      <div key="actions" class="review-choices">
        {this.renderAction('clean', texts.clean, texts.cleanHint)}
        {this.renderAction('improve', texts.improve, texts.improveHint)}
      </div>,
      <form key="modify" class="review-actions__modify" onSubmit={this.modify}>
        <label htmlFor="review-actions-instruction">{texts.instruction}</label>
        <textarea
          id="review-actions-instruction"
          rows={2}
          placeholder={texts.instructionHint}
          value={this.instruction}
          aria-invalid={this.isMissing ? 'true' : undefined}
          aria-describedby={this.isMissing ? 'review-actions-missing' : undefined}
          onInput={(event: Event) => {
            this.isMissing = false;
            this.reviewInstruction.emit((event.target as HTMLTextAreaElement).value);
          }}
          onKeyDown={(event: KeyboardEvent) => {
            // Enter also ends the writing of an accent or a character: this one is not for the form.
            if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) this.modify(event);
          }}
        ></textarea>
        {this.isMissing && (
          <p id="review-actions-missing" class="review-actions__missing" role="alert">
            {texts.instructionMissing}
          </p>
        )}
        <ds-trigger type="button" mods="stl-2" data-action="modify" onClick={() => this.modify()}>
          {texts.modify}
        </ds-trigger>
      </form>,
      <p key="program" class="review-actions__note">
        {texts.with(current, modelOf(this.providers, current))} {texts.destinations[current]} {texts.nothingYet}{' '}
        <button
          type="button"
          class="sc-document__choice"
          data-action="change"
          onClick={() => {
            this.changing = true;
            this.toFocus = true;
          }}
        >
          {texts.changeProgram}
        </button>
      </p>,
    ];
  }

  private renderPrograms() {
    const { provider } = this;
    const known = knownPrograms(this.providers);
    const intro = known.some(({ service }) => service) ? texts.anyIntro : texts.programIntro;
    const isGone = provider && !this.current;
    return [
      <h2 key="title" id="review-actions-title">
        {texts.programTitle}
      </h2>,
      isGone && <p key="gone">{texts.programGone(provider)}</p>,
      <p key="intro" class="review-actions__note">
        {known.some(({ available }) => available) ? intro : `${texts.noProgram} ${texts.orSettings}`}
      </p>,
      <Programs providers={known} chosen={provider} onChoose={id => this.choose(id)} />,
    ];
  }

  private renderTarget({ words, selection }: Target) {
    return (
      <h2 key="title" id="review-actions-title">
        {(selection ? texts.selection : texts.document)(texts.wordCount(words))}
      </h2>
    );
  }

  private renderContent() {
    const { target, obstacle, failure, current } = this;
    if (obstacle || failure || !target)
      return (
        <p key="obstacle" id="review-actions-title">
          {obstacle ?? failure}
        </p>
      );
    if (!this.providers) return [this.renderTarget(target), <p key="looking">{texts.looking}</p>];
    if (!current || this.changing) return this.renderPrograms();
    return [this.renderTarget(target), ...this.renderActions(current)];
  }

  render() {
    return (
      <Host>
        <div
          class="review-actions__panel"
          id="review-actions"
          role="dialog"
          aria-labelledby="review-actions-title"
          tabindex="-1"
          onKeyDown={this.onKeyDown}
          onFocusout={this.onFocusOut}
        >
          {this.renderContent()}
        </div>
      </Host>
    );
  }
}
