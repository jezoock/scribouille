import { Component, Element, Event, EventEmitter, Host, Method, Prop, h } from '@stencil/core';
import { fold, type Piece } from '../../differences';
import { fr } from '../../i18n/fr';
import { linesOf, type Outcome } from '../sc-review/review';

const texts = fr.review;

/** What the user answers to a proposal. */
export type Answer = 'accept' | 'refuse' | 'again' | 'back' | 'copy';

/**
 * A proposal in the place of the text, at its width: what is removed and what is added, in one text, with the passages that do not
 * change folded. Escape goes back to the text, and the proposal waits.
 */
@Component({
  tag: 'sc-review-proposal',
  styleUrl: 'sc-review-proposal.scss',
})
export class ScReviewProposal {
  @Element() host!: HTMLElement;

  /** What was asked, and to which program. */
  @Prop() heading!: string;
  @Prop() outcome!: Outcome;
  /** Why it was not accepted, or what changed since it was shown. */
  @Prop() notice?: string;
  /** The words of the text that was sent, and of the answer. */
  @Prop() counts!: { sent: number; answered: number };
  /** It can no longer be put in the text. */
  @Prop() blocked = false;

  @Event() scReviewAnswer!: EventEmitter<Answer>;

  componentDidLoad() {
    void this.focusDifferences();
  }

  /** Puts the keyboard on the differences, which it scrolls. */
  @Method()
  async focusDifferences() {
    this.host.querySelector<HTMLElement>('.sc-review-proposal__scroller')?.focus({ preventScroll: true });
  }

  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    // It is not for the focus mode, which it leaves elsewhere.
    event.preventDefault();
    this.scReviewAnswer.emit('back');
  };

  private renderPiece({ text, change }: Piece) {
    if (!change) return text;
    const Tag = change === 'added' ? 'ins' : 'del';
    return (
      <Tag>
        <span class="ds-visually-hidden">{change === 'added' ? texts.added : texts.removed} </span>
        {text}
        <span class="ds-visually-hidden"> {texts.end}</span>
      </Tag>
    );
  }

  private renderLines(lines: string[]) {
    return lines.map(line => <div class={{ 'sc-review-proposal__line': true, '--blank': !line.trim() }}>{line || '\u00a0'}</div>);
  }

  private renderSame(lines: string[], isFirst: boolean, isLast: boolean) {
    const { before, left, after } = fold(lines, isFirst, isLast);
    const count = left.filter(line => line.trim()).length;
    return (
      <div class="sc-review-proposal__same">
        {this.renderLines(before)}
        {count > 1 ? <div class="sc-review-proposal__folded">{texts.sameLines(count)}</div> : this.renderLines(left)}
        {this.renderLines(after)}
      </div>
    );
  }

  private renderNotes() {
    const { outcome, notice, counts } = this;
    const notes = [
      notice,
      outcome.shortened && texts.shortened(fr.wordCount(counts.sent), fr.wordCount(counts.answered)),
      outcome.kept > 0 && texts.kept(outcome.kept),
      outcome.lost !== undefined && texts.lost(outcome.lost),
      !outcome.changes && texts.nothingLeft,
    ].filter(Boolean);
    return (
      notes.length > 0 && (
        <div class="sc-review-proposal__notes">
          {notes.map(note => (
            <p>{note}</p>
          ))}
        </div>
      )
    );
  }

  private renderButton(answer: Answer, label: string, mods?: string) {
    const answered = (event: MouseEvent) => {
      // The end of a double click on the button that was in this place before is not an answer.
      if (event.detail < 2) this.scReviewAnswer.emit(answer);
    };
    if (!mods)
      return (
        <button key={answer} type="button" class="sc-document__choice" data-answer={answer} onClick={answered}>
          {label}
        </button>
      );
    return (
      <ds-trigger key={answer} type="button" mods={mods} data-answer={answer} onClick={answered}>
        {label}
      </ds-trigger>
    );
  }

  render() {
    const { outcome, blocked } = this;
    const { blocks, changes } = outcome;
    const canAccept = changes > 0 && !blocked;
    return (
      <Host onKeyDown={this.onKeyDown}>
        <section class="sc-review-proposal" aria-labelledby="sc-review-proposal-title">
          <div class="sc-review-proposal__scroller" role="group" aria-labelledby="sc-review-proposal-title" tabindex="0">
            <div class="sc-review-proposal__page">
              <header>
                <h2 id="sc-review-proposal-title">{this.heading}</h2>
                {changes > 0 && (
                  <p class="sc-review-proposal__legend" aria-hidden="true">
                    <del>{texts.legend.removed}</del> <ins>{texts.legend.added}</ins>
                  </p>
                )}
              </header>
              {this.renderNotes()}
              {changes > 0 && (
                <div class="sc-review-proposal__text">
                  {blocks.map((block, index) =>
                    block.changed ? (
                      <div class="sc-review-proposal__change">
                        {linesOf(block).map(line => (
                          <div class={{ 'sc-review-proposal__line': true, '--blank': !line.length }}>{line.length ? line.map(piece => this.renderPiece(piece)) : '\u00a0'}</div>
                        ))}
                      </div>
                    ) : (
                      this.renderSame(block.lines, index === 0, index === blocks.length - 1)
                    ),
                  )}
                </div>
              )}
            </div>
          </div>
          <div class="sc-review-proposal__answers">
            <div>
              {canAccept && this.renderButton('accept', texts.accept, 'stl-1')}
              {this.renderButton('refuse', canAccept ? texts.refuse : fr.close, 'stl-2')}
              {!canAccept && this.renderButton('copy', texts.copy)}
              {this.renderButton('again', texts.again)}
              {this.renderButton('back', texts.back)}
            </div>
          </div>
        </section>
      </Host>
    );
  }
}
