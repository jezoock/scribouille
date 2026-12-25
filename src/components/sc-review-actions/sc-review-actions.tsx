import { Component, Element, Event, EventEmitter, Host, Listen, Prop, State, h } from '@stencil/core';
import type { Action, Provider, ProviderId } from '../../backend/generated';
import { fr } from '../../i18n/fr';
import type { Target } from '../sc-review/review';

const texts = fr.review;

/**
 * The choice of what to do with the text: the selection or the document, the three actions, and the program that does it. The first
 * time, the program is the question, since the text may leave the computer. It is a dialog beside the text, which stays in sight:
 * Escape, or going elsewhere, closes it.
 */
@Component({
  tag: 'sc-review-actions',
  styleUrl: 'sc-review-actions.scss',
})
export class ScReviewActions {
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

  @Event() scReviewAsk!: EventEmitter<Action>;
  @Event() scReviewProgram!: EventEmitter<ProviderId>;
  /** What is typed as an instruction, to find it again. */
  @Event() scReviewInstruction!: EventEmitter<string>;
  /** `back`: the keyboard goes back to the text. */
  @Event() scReviewClose!: EventEmitter<{ back: boolean }>;

  componentDidLoad() {
    this.host.querySelector<HTMLElement>('.sc-review-actions__panel')?.focus({ preventScroll: true });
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
    if (!this.host.contains(target) && !this.anchor?.contains(target)) this.scReviewClose.emit({ back: false });
  }

  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    this.scReviewClose.emit({ back: true });
  };

  private readonly onFocusOut = ({ relatedTarget }: FocusEvent) => {
    if (relatedTarget && !this.host.contains(relatedTarget as Node) && !this.anchor?.contains(relatedTarget as Node)) this.scReviewClose.emit({ back: false });
  };

  /** The programs to show: the custom command only when it is set. */
  private get known() {
    return (this.providers ?? []).filter(({ id, available }) => available || id !== 'custom');
  }

  private get current() {
    return this.known.find(({ id, available }) => available && id === this.provider)?.id;
  }

  private choose(id: ProviderId) {
    this.changing = false;
    this.toFocus = true;
    this.scReviewProgram.emit(id);
  }

  private readonly modify = (event?: Event) => {
    event?.preventDefault();
    const instruction = this.instruction.trim();
    this.isMissing = !instruction;
    if (instruction) this.scReviewAsk.emit({ kind: 'modify', instruction });
    else this.host.querySelector('textarea')?.focus();
  };

  private renderAction(kind: 'clean' | 'improve', label: string, hint: string) {
    return (
      <button type="button" class="sc-review-actions__action" data-first={kind === 'clean' || undefined} data-action={kind} onClick={() => this.scReviewAsk.emit({ kind })}>
        <strong>{label}</strong>
        <span>{hint}</span>
      </button>
    );
  }

  private renderActions(current: ProviderId) {
    return [
      <div key="actions" class="sc-review-actions__list">
        {this.renderAction('clean', texts.clean, texts.cleanHint)}
        {this.renderAction('improve', texts.improve, texts.improveHint)}
      </div>,
      <form key="modify" class="sc-review-actions__modify" onSubmit={this.modify}>
        <label htmlFor="sc-review-instruction">{texts.instruction}</label>
        <textarea
          id="sc-review-instruction"
          rows={2}
          placeholder={texts.instructionHint}
          value={this.instruction}
          aria-invalid={this.isMissing ? 'true' : undefined}
          aria-describedby={this.isMissing ? 'sc-review-missing' : undefined}
          onInput={(event: Event) => {
            this.isMissing = false;
            this.scReviewInstruction.emit((event.target as HTMLTextAreaElement).value);
          }}
          onKeyDown={(event: KeyboardEvent) => {
            // Enter also ends the writing of an accent or a character: this one is not for the form.
            if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) this.modify(event);
          }}
        ></textarea>
        {this.isMissing && (
          <p id="sc-review-missing" class="sc-review-actions__missing" role="alert">
            {texts.instructionMissing}
          </p>
        )}
        <ds-trigger type="button" mods="stl-2" data-action="modify" onClick={() => this.modify()}>
          {texts.modify}
        </ds-trigger>
      </form>,
      <p key="program" class="sc-review-actions__note">
        {texts.with(current)} {texts.destinations[current]} {texts.nothingYet}{' '}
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
    const { known, provider } = this;
    const first = known.find(({ available }) => available);
    const isGone = provider && !this.current;
    return [
      <h2 key="title" id="sc-review-title">
        {texts.programTitle}
      </h2>,
      isGone && <p key="gone">{texts.programGone(texts.programs[provider])}</p>,
      <p key="intro" class="sc-review-actions__note">
        {first ? texts.programIntro : texts.noProgram}
      </p>,
      <ul key="programs" class="sc-review-actions__programs">
        {known.map(({ id, available }) => (
          <li key={id}>
            {available ? (
              <button
                type="button"
                class="sc-review-actions__action"
                data-program={id}
                data-first={id === (this.current ?? first?.id) || undefined}
                aria-current={id === this.current ? 'true' : undefined}
                onClick={() => this.choose(id)}
              >
                <strong>
                  {texts.programs[id]}
                  {id === this.current && <em> ({texts.currentProgram})</em>}
                </strong>
                <span>{texts.destinations[id]}</span>
              </button>
            ) : (
              <div class="sc-review-actions__action --missing" data-program={id}>
                <strong>
                  {texts.programs[id]} <em>({texts.notInstalled})</em>
                </strong>
              </div>
            )}
          </li>
        ))}
      </ul>,
    ];
  }

  private renderTarget({ words, selection }: Target) {
    return (
      <h2 key="title" id="sc-review-title">
        {(selection ? texts.selection : texts.document)(fr.wordCount(words))}
      </h2>
    );
  }

  private renderContent() {
    const { target, obstacle, failure, current } = this;
    if (obstacle || failure || !target)
      return (
        <p key="obstacle" id="sc-review-title">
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
          class="sc-review-actions__panel"
          id="sc-review-actions"
          role="dialog"
          aria-labelledby="sc-review-title"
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
