import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunRequest } from '../../src/backend/generated';
import { createSimulation } from '../../src/backend/simulation/simulation';
import { Run } from './run';

const request: RunRequest = { provider: 'claude', action: { kind: 'clean' }, text: "Il pleut...  C'est tout ce soir, dit-elle.", type: 'markdown' };

const runs: Run[] = [];
const start = (backend = createSimulation({ pace: 0 }), changes: Partial<RunRequest> = {}) => {
  const onEnd = vi.fn();
  const run = new Run(backend.llm, { ...request, ...changes }, onEnd);
  runs.push(run);
  const ended = () => vi.waitFor(() => expect(onEnd).toHaveBeenCalledOnce());
  return { backend, run, onEnd, ended };
};

// The next test waits for the end of the run before it, as the next run of the application does.
afterEach(async () => {
  await Promise.all(runs.splice(0).map(run => run.stop()));
});

describe('a run', () => {
  it('keeps what comes, then the whole answer', async () => {
    const { run, ended } = start();
    expect(run.state).toBe('running');
    await vi.waitFor(() => expect(run.received).not.toBe(''));
    await ended();
    expect([run.state, run.answer]).toEqual(['done', 'Il pleut… C’est tout ce soir, dit-elle.']);
  });

  it('keeps the reason of a failure, whether it had started or not', async () => {
    const backend = createSimulation({ pace: 0 });
    backend.controls.scriptNextRun({ error: { code: 'llmFailed', provider: 'claude', detail: 'exit status: 1' } });
    const failed = start(backend);
    await failed.ended();
    expect([failed.run.state, failed.run.reason]).toEqual(['failed', { code: 'llmFailed', provider: 'claude', detail: 'exit status: 1' }]);
    const refused = start(backend, { provider: 'codex' });
    await refused.ended();
    expect([refused.run.state, refused.run.reason]).toMatchObject(['failed', { details: { code: 'llmUnavailable' } }]);
    // It holds nothing back.
    const next = start(backend);
    await next.ended();
    expect(next.run.state).toBe('done');
  });

  it('stops at any moment, says nothing after, and lets the next one start', async () => {
    const backend = createSimulation({ pace: 0 });
    const cancel = vi.spyOn(backend.llm, 'cancel');
    backend.controls.scriptNextRun({ endless: true });
    const first = start(backend);
    await vi.waitFor(() => expect(first.run.received).not.toBe(''));
    const stopped = first.run.stop();
    expect(first.run.state).toBe('stopped');
    const second = start(backend);
    await stopped;
    expect(cancel).toHaveBeenCalledOnce();
    await second.ended();
    expect(second.run.state).toBe('done');

    // Before the backend gave its id, and before it started at all.
    const third = start(backend);
    const fourth = start(backend);
    void fourth.run.stop();
    await third.run.stop();
    const last = start(backend);
    await last.ended();
    expect(last.run.state).toBe('done');
    for (const { run, onEnd } of [first, third, fourth]) {
      expect(run.state).toBe('stopped');
      expect(onEnd).not.toHaveBeenCalled();
    }
  });

  it('that cannot be stopped says so, and does not hold the next one back', async () => {
    const backend = createSimulation({ pace: 0 });
    backend.controls.scriptNextRun({ endless: true });
    const { run } = start(backend);
    await vi.waitFor(() => expect(run.received).not.toBe(''));
    const { cancel } = backend.llm;
    vi.spyOn(backend.llm, 'cancel').mockRejectedValueOnce(new Error('no'));
    await expect(run.stop()).rejects.toThrow('no');
    const next = start(backend);
    await next.ended();
    expect(next.run.reason).toMatchObject({ details: { code: 'llmBusy' } });
    await cancel('run-1');
  });
});
