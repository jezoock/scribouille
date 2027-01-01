// The life of one run of an LLM, without the page.
import type { Llm } from '../../src/backend/backend';
import type { RunEvent, RunId, RunRequest } from '../../src/backend/generated';

/** The end of the last run, whatever its project: there is one at a time (LLM-4), and one that is stopped takes a moment to end. */
let lastEnd: Promise<void> = Promise.resolve();

export class Run {
  state: 'running' | 'done' | 'failed' | 'stopped' = 'running';
  /** What came so far: to show the progress. */
  received = '';
  /** The whole answer, once `done`. */
  answer = '';
  /** What the backend failed with. */
  reason?: unknown;
  readonly startedAt = Date.now();

  /** Undefined when it was stopped before it started. */
  private readonly id: Promise<RunId | undefined>;
  /** The next run can start. */
  private leave!: () => void;

  /** `onEnd` is called once, unless `stop` was. */
  constructor(
    private readonly llm: Llm,
    request: RunRequest,
    private readonly onEnd: () => void,
  ) {
    this.id = lastEnd.then(() => (this.state === 'running' ? llm.run(request, event => this.receive(event)) : undefined));
    lastEnd = new Promise(resolve => (this.leave = resolve));
    this.id.catch(reason => {
      this.reason = reason;
      this.end('failed');
    });
  }

  /** Stops it, at once for the user. Rejects when the backend could not. */
  async stop() {
    if (this.state !== 'running') return;
    this.state = 'stopped';
    try {
      const id = await this.id.catch(() => undefined);
      if (id === undefined) this.leave();
      // It leaves with its last event.
      else await this.llm.cancel(id);
    } catch (reason) {
      this.leave();
      throw reason;
    }
  }

  private receive(event: RunEvent) {
    if (event.kind === 'output') {
      this.received += event.text;
      return;
    }
    if (event.kind === 'done') this.answer = event.text;
    if (event.kind === 'failed') this.reason = event.error;
    this.end(event.kind === 'cancelled' ? 'stopped' : event.kind);
  }

  private end(state: Run['state']) {
    this.leave();
    if (this.state !== 'running') return;
    this.state = state;
    this.onEnd();
  }
}
