import { Component, Element, Host, Method, Prop, State, Watch, forceUpdate, h } from '@stencil/core';
import type { Action, Provider, ProviderId } from '../../src/backend/generated';
import type { EditorPlace, OpenDocument, PluginApi, ReadText, Stop } from '../../src/plugins/api';
import { countWords } from '../../src/words';
import { fr as texts, programError } from './fr';
import type { Answer } from './review-proposal';
import { outcomeOf, targetOf, type Outcome, type Target } from './review';
import { Run } from './run';

/** One request of the user, from the choice of an action to the answer to its proposal. */
interface Job {
  document: OpenDocument;
  action: Action;
  provider: ProviderId;
  target: Target;
  run: Run;
  /** How many passages the LLM changes: known once the run is done. */
  changes?: number;
}

/** The waiting time is told in steps, so that nothing moves without end beside the text. */
const step = 10;

/** The shortcut of the editor, as the system writes it. */
const undoLabel = () => (/Mac/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z');

const highlightName = 'review-selection';

/** Keeps a selection in sight while the keyboard is elsewhere. The older web views have not this: they show it until a field is used. */
const highlight = (range?: Range) => {
  const { highlights } = globalThis.CSS ?? {};
  if (!highlights) return;
  if (range) highlights.set(highlightName, new Highlight(range));
  else highlights.delete(highlightName);
};

/**
 * The text cleaned, improved or modified by an LLM: the choice of the action (`review-actions`), the line that says what runs or
 * waits, and the proposal in the place of the text (`review-proposal`). There is one request at a time: it belongs to its document,
 * goes on while another one is in front, and ends with its tab or its project. See docs/proposals.md.
 */
@Component({
  tag: 'review-panel',
  styleUrl: 'review-panel.scss',
})
export class ReviewPanel {
  private timer?: ReturnType<typeof setInterval>;
  private stopListening?: Stop;
  /** The line had the keyboard before it rendered again. */
  private lineHadFocus = false;

  @Element() host!: HTMLElement;

  @Prop() api!: PluginApi;
  @Prop() place!: EditorPlace;

  @State() choice?: { document: OpenDocument; target?: Target; obstacle?: string };
  @State() providers?: Provider[];
  @State() provider: ProviderId | null = null;
  @State() failure?: string;
  @State() instruction = '';
  @State() job?: Job;
  /** What the proposal makes of the text, once the user asked to see it. */
  @State() outcome?: Outcome;
  @State() notice?: string;
  /** The proposal can no longer be put in the text. */
  @State() blocked = false;
  @State() announcement = '';

  connectedCallback() {
    this.stopListening = this.place.onChange(() => this.changed());
  }

  disconnectedCallback() {
    // The project is closed.
    this.stopListening?.();
    this.drop();
    highlight();
  }

  componentWillRender() {
    this.lineHadFocus = !!this.host.querySelector('.review-panel__line')?.contains(document.activeElement);
  }

  componentDidRender() {
    // The button that had the keyboard is gone with what it stopped or showed.
    const { activeElement } = document;
    if (this.lineHadFocus && (!activeElement || activeElement === document.body)) {
      const next = this.host.querySelector<HTMLElement>('.review-panel__line button');
      if (next) next.focus();
      else void this.place.focusText();
    }
  }

  private get llm() {
    return this.api.native.llm!;
  }

  /** What the shortcut and the button do: open the choice, or go to the request there is. A second time, back to the text. */
  @Method()
  async toggle() {
    const { job } = this;
    if (this.choice) await this.closeChoice(true);
    else if (this.isReading) await this.answer('back');
    else if (job?.run.state === 'running') this.host.querySelector<HTMLElement>('.review-panel__line button')?.focus();
    else if (job?.changes) await this.read(job);
    else await this.openChoice();
  }

  /** Puts the keyboard in the proposal, when it is in the place of the text. */
  @Method()
  async focusProposal() {
    await this.host.querySelector('review-proposal')?.focusDifferences?.();
  }

  /** The proposal is in the place of the text in front. */
  private get isReading() {
    return !!this.outcome && this.job?.document === this.place.document;
  }

  /** At once, and not once rendered: the text has to be in its place before it gets the keyboard back. */
  @Watch('choice')
  @Watch('outcome')
  onState() {
    this.place.setOpen(!!this.choice);
    this.place.cover(this.outcome && this.job?.document);
  }

  private async changed() {
    const { choice, job, place } = this;
    if (choice && choice.document !== place.document) void this.closeChoice(false);
    if (job && !place.documents.includes(job.document)) this.drop();
    // Another application changed it, or a choice of the user did.
    else if (job && this.isReading && !job.target.selection) await this.follow(job);
    forceUpdate(this);
  }

  private errorText(reason: unknown) {
    return programError(reason) ?? this.api.errorText(reason);
  }

  private titleOf({ action, target, document }: Job) {
    return texts.title(action.kind, !!target.selection, document === this.place.document ? undefined : document.name);
  }

  private async openChoice() {
    const { document } = this.place;
    if (!document) return;
    // The text gets its selection back, if the keyboard was elsewhere.
    await this.place.focusText();
    const content = await document.read();
    if (!content || document !== this.place.document || this.choice) return;
    const target = targetOf(content);
    const obstacle = content.readonly ? texts.readonly : target.text.trim() ? undefined : texts.empty;
    if (target.selection) {
      const selection = getSelection();
      if (selection?.rangeCount) highlight(selection.getRangeAt(0).cloneRange());
    }
    this.failure = undefined;
    this.choice = { document, target, obstacle };
    // Not waited for: a program may take its time to say that it is there.
    if (!obstacle) void this.readPrograms();
  }

  /** Each time, since the user may have installed one meanwhile. */
  private async readPrograms() {
    try {
      const [providers, { provider }] = await Promise.all([this.llm.providers(), this.llm.choice()]);
      this.provider = provider ?? this.provider;
      this.providers = providers;
    } catch (reason) {
      this.failure = this.errorText(reason);
    }
  }

  private async chooseProgram(provider: ProviderId) {
    this.provider = provider;
    try {
      await this.llm.choose(provider);
    } catch (reason) {
      this.api.report(reason, texts.programNotSaved);
    }
  }

  private async closeChoice(back: boolean) {
    this.choice = undefined;
    highlight();
    if (back) await this.place.focusText();
  }

  private async ask(action: Action) {
    const { target, document } = this.choice!;
    await this.closeChoice(true);
    this.start({ document, action, provider: this.provider!, target: target! });
  }

  private start(request: Omit<Job, 'run'>) {
    this.drop();
    const { provider, action, target } = request;
    const { text, type } = target;
    const job: Job = { ...request, changes: undefined, run: new Run(this.llm, { provider, action, text, type }, () => void this.ended(job)) };
    this.job = job;
    this.timer = setInterval(() => forceUpdate(this), 1000);
    this.announcement = texts.started(this.titleOf(job));
  }

  private async ended(job: Job) {
    if (this.job !== job) return;
    clearInterval(this.timer);
    const { run, action, target } = job;
    if (run.state === 'stopped') this.drop();
    if (run.state === 'failed') this.announcement = texts.failed(this.titleOf(job), this.errorText(run.reason));
    if (run.state === 'done') {
      const content = await job.document.read();
      if (!content) return;
      const { changes } = await outcomeOf(target, action, run.answer, { ...content, text: target.text }, this.place.rewrite);
      if (this.job !== job) return;
      job.changes = changes;
      const title = this.titleOf(job);
      this.announcement = job.changes ? texts.ready(title, job.changes) : texts.same(title);
    }
    forceUpdate(this);
  }

  /** Forgets the request. What still runs is stopped. */
  private drop() {
    clearInterval(this.timer);
    this.job?.run.stop().catch(reason => this.api.report(reason, texts.stopFailed));
    this.job = undefined;
    this.leave();
  }

  /** The text comes back in its place. */
  private leave() {
    this.outcome = undefined;
    this.notice = undefined;
    this.blocked = false;
  }

  private readonly stop = async () => {
    this.drop();
    this.announcement = texts.stopped;
    await this.place.focusText();
  };

  private outcomeNow({ action, target, run }: Job, content: ReadText) {
    return outcomeOf(target, action, run.answer, content, this.place.rewrite);
  }

  private async read(job: Job) {
    if (job.document !== this.place.document) await job.document.show();
    const content = await job.document.read();
    if (!content || this.job !== job) return;
    const outcome = await this.outcomeNow(job, content);
    if (this.job === job) this.outcome = outcome;
  }

  /** Brings the differences up to date with the text. True when they were. */
  private async follow(job: Job, content?: ReadText) {
    const now = content ?? (await job.document.read());
    if (!now || this.job !== job || !this.outcome) return false;
    const outcome = await this.outcomeNow(job, now);
    if (this.job !== job || !this.outcome) return false;
    if (outcome.before === this.outcome.before && outcome.after === this.outcome.after) return true;
    this.outcome = outcome;
    this.notice = this.announcement = texts.updated;
    return false;
  }

  private async accept(job: Job) {
    const { outcome } = this;
    const content = await job.document.read();
    if (!content || !outcome) return;
    if (content.readonly) {
      this.blocked = true;
      this.notice = this.announcement = texts.noLongerWritable;
      return;
    }
    // Only what was shown is written.
    if (!(await this.follow(job, content)) || this.outcome !== outcome) return;
    const { selection } = job.target;
    const isReplaced = await job.document.replace(outcome.after, selection ? { selection } : { expected: content.text });
    // Answered twice, or its tab is closed.
    if (this.job !== job) return;
    if (isReplaced) {
      this.drop();
      this.announcement = texts.accepted(undoLabel());
      await this.place.focusText();
    } else if (selection) {
      this.blocked = true;
      this.notice = this.announcement = texts.stale;
    } else await this.follow(job);
  }

  /** The same request, on the text of now. */
  private async again(job: Job) {
    const { document, action, provider, target } = job;
    const content = await document.read();
    if (this.job !== job) return;
    const { blocked } = this;
    this.drop();
    if (document !== this.place.document) await document.show();
    else await this.place.focusText();
    if (!content || content.readonly) return this.openChoice();
    // The passage is another one: the user sees what would be sent.
    if (target.selection) return blocked ? this.openChoice() : this.start({ document, action, provider, target });
    const now = targetOf({ ...content, selected: { value: '', empty: true, id: '' } });
    return now.text.trim() ? this.start({ document, action, provider, target: now }) : this.openChoice();
  }

  private async copy(text: string) {
    // The older web views only copy this way.
    const write = (event: ClipboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      event.clipboardData?.setData('text/plain', text);
    };
    window.addEventListener('copy', write, { capture: true, once: true });
    const done = document.execCommand('copy');
    window.removeEventListener('copy', write, { capture: true });
    if (!done) await navigator.clipboard.writeText(text);
    this.notice = this.announcement = texts.copied;
  }

  private async answer(answer: Answer) {
    const { job, outcome } = this;
    if (!job) return;
    if (answer === 'accept') await this.accept(job);
    else if (answer === 'again') await this.again(job);
    else if (answer === 'copy') await this.copy(job.target.selection && outcome ? outcome.after : job.run.answer).catch(reason => this.api.report(reason, ''));
    else {
      if (answer === 'back') this.leave();
      else {
        this.drop();
        this.announcement = job.changes ? texts.refused : '';
      }
      await this.place.focusText();
    }
  }

  private progressOf({ run, provider }: Job) {
    const words = countWords(run.received);
    if (words) return texts.received(texts.wordCount(words));
    const seconds = Math.floor((Date.now() - run.startedAt) / 1000 / step) * step;
    return [seconds ? texts.waitingFor(seconds) : texts.waiting, provider === 'codex' && texts.waitingWhole].filter(Boolean).join(', ');
  }

  private renderButton(name: string, label: string, run: () => unknown) {
    return (
      <button key={name} type="button" class="sc-document__choice" data-action={name} onClick={() => run()}>
        {label}
      </button>
    );
  }

  /** The line under the text: what runs, or what waits for the user. */
  private renderLine(job: Job) {
    const { run, changes, provider } = job;
    const title = this.titleOf(job);
    const isWaited = run.state === 'running' || (run.state === 'done' && changes === undefined);
    const close = () => this.answer('refuse');
    return (
      <div
        key="line"
        class={{ 'review-panel__line': true, '--running': isWaited, '--failed': run.state === 'failed' }}
        role="group"
        aria-label={texts.region}
        onKeyDown={this.onLineKeyDown}
      >
        {isWaited && (
          <p>
            {title} {texts.by(provider)} <span class="review-panel__progress">({this.progressOf(job)})</span>
          </p>
        )}
        {run.state === 'failed' && <p>{texts.failed(title, this.errorText(run.reason))}</p>}
        {!isWaited && run.state === 'done' && <p>{changes ? texts.ready(title, changes) : texts.same(title)}</p>}
        <div class="review-panel__buttons">
          {isWaited && this.renderButton('stop', texts.stop, this.stop)}
          {changes ? this.renderButton('see', texts.see, () => this.read(job)) : null}
          {changes ? this.renderButton('refuse', texts.refuse, close) : null}
          {run.state === 'failed' && this.renderButton('again', texts.again, () => this.again(job))}
          {(run.state === 'failed' || changes === 0) && this.renderButton('close', texts.close, close)}
        </div>
      </div>
    );
  }

  private readonly onLineKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    void this.place.focusText();
  };

  render() {
    const { choice, job, outcome } = this;
    return (
      <Host>
        {choice && (
          <review-actions
            key="actions"
            target={choice.target}
            obstacle={choice.obstacle}
            providers={this.providers}
            provider={this.provider}
            failure={this.failure}
            instruction={this.instruction}
            anchor={this.place.button}
            onReviewAsk={(event: CustomEvent<Action>) => this.ask(event.detail)}
            onReviewProgram={(event: CustomEvent<ProviderId>) => this.chooseProgram(event.detail)}
            onReviewInstruction={(event: CustomEvent<string>) => (this.instruction = event.detail)}
            onReviewClose={(event: CustomEvent<{ back: boolean }>) => this.closeChoice(event.detail.back)}
          ></review-actions>
        )}
        {job && outcome && this.isReading && (
          <review-proposal
            key="proposal"
            heading={`${this.titleOf(job)}, ${texts.by(job.provider)}`}
            outcome={outcome}
            notice={this.notice}
            blocked={this.blocked}
            counts={{ sent: job.target.words, answered: countWords(job.run.answer) }}
            onReviewAnswer={(event: CustomEvent<Answer>) => this.answer(event.detail)}
          ></review-proposal>
        )}
        {job && !this.isReading && this.renderLine(job)}
        <p key="status" class="ds-visually-hidden" role="status">
          {this.announcement}
        </p>
      </Host>
    );
  }
}
