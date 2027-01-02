import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunEvent } from '../../src/backend/generated';
import { createTauriBackend } from '../../src/backend/tauri';
import { commandEvents, events, results } from './samples';

// The desktop client, over a fake IPC. What it sends goes in calls.json, that `cargo test` gives to the real commands.

const backend = createTauriBackend();

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
});

afterEach(() => {
  clearMocks();
  vi.unstubAllGlobals();
});

/** What a page can call, with an example of each kind of argument. */
const callEverything = async () => {
  const { projects, documents, tags, llm, git, settings, plugins, window } = backend;
  const project = 'p1';
  const path = 'Chapitres/01.md';
  const run = { provider: 'claude', text: 'Il était', type: 'markdown' } as const;
  const ignore = () => {};
  return [
    await projects.open(),
    await projects.create('Roman'),
    await projects.recent(),
    await projects.reopen(project),
    await projects.close(project),
    await documents.tree(project),
    await documents.createFolder(project, 'Chapitres'),
    await documents.move(project, path, 'Chapitres/02.md'),
    await documents.move(project, path, path, { path: 'Chapitres/02.md', side: 'before' }),
    await documents.move(project, path, path, { path: 'Chapitres/02.md', side: 'after' }),
    await documents.trash(project, path),
    await documents.read(project, path),
    await documents.write(project, path, 'Il était', 'r1'),
    await documents.create(project, path, ''),
    await tags.list(project),
    await tags.create(project, 'À relire', 'orange'),
    await tags.update(project, { id: 't1', name: 'Fini', color: 'green' }),
    await tags.delete(project, 't1'),
    await tags.assign(project, path, ['t1']),
    await llm.providers(),
    await llm.run({ ...run, action: { kind: 'clean' } }, ignore),
    await llm.run({ ...run, action: { kind: 'improve' } }, ignore),
    await llm.run({ ...run, action: { kind: 'modify', instruction: 'Plus court' } }, ignore),
    await llm.cancel('1'),
    await llm.choice(),
    await llm.choose('claude'),
    await llm.chooseCommand(['--quiet']),
    await llm.saveKey('openai', 'une-clé'),
    await llm.removeKey('openai'),
    await llm.readModels('openai'),
    await llm.chooseModel('openai', 'm1'),
    await git.status(project),
    await git.link(project, 'moi/roman'),
    await git.clone('moi/roman', ignore),
    await git.sync(project, ignore),
    await git.resolve(project, path, 'mine'),
    await git.resolve(project, path, 'theirs'),
    await git.otherVersion(project, path),
    await settings.read(),
    await settings.write({ theme: 'dark', textSize: 'extraLarge', textFont: 'sansSerif' }),
    await settings.write({ theme: 'system', textSize: 'small', textFont: 'typewriter' }),
    await plugins.list(),
    await plugins.catalogue(),
    await plugins.install('columns', '1.0.0'),
    await plugins.switch('columns', false),
    await plugins.remove('columns'),
    await window.close(true),
    await window.close(false),
  ];
};

describe('the client of the desktop application', () => {
  it('sends what the commands take, and gives their results back', async () => {
    const calls: Record<string, unknown[]> = {};
    mockIPC((command, args) => {
      // As the IPC does: a channel is written as a text.
      (calls[command] ??= []).push(JSON.parse(JSON.stringify(args)));
      return results[command as keyof typeof results][0];
    });

    const answers = await callEverything();

    expect(Object.keys(calls).sort()).toEqual(Object.keys(results).sort());
    expect(answers.slice(0, 5)).toEqual([
      ...['project_open', 'project_create', 'project_recent', 'project_reopen'].map(name => results[name as keyof typeof results][0]),
      undefined,
    ]);
    await expect(`${JSON.stringify(calls, null, 2).replace(/__CHANNEL__:\d+/g, '__CHANNEL__:0')}\n`).toMatchFileSnapshot('./calls.json');
  });

  it('gives the events of a run to its listener, in order', async () => {
    const samples = commandEvents.llm_run!;
    mockIPC((_command, args) => {
      const { id } = (args as { events: { id: number } }).events;
      const { runCallback } = (globalThis as unknown as { __TAURI_INTERNALS__: { runCallback: (id: number, message: unknown) => void } }).__TAURI_INTERNALS__;
      samples.forEach((message, index) => runCallback(id, { index, message }));
      return '1';
    });
    const received: RunEvent[] = [];
    await backend.llm.run({ provider: 'claude', action: { kind: 'clean' }, text: '', type: 'plain' }, event => received.push(event));
    expect(received).toEqual(samples);
  });

  it('listens to the changes of the project until it is told to stop', async () => {
    const { emit } = await import('@tauri-apps/api/event');
    mockIPC(() => {}, { shouldMockEvents: true });
    const [change] = events['project-changed'];
    const listener = vi.fn();
    const stop = await backend.projects.onChange(listener);
    await emit('project-changed', change);
    expect(listener).toHaveBeenCalledExactlyOnceWith(change);

    stop();
    await emit('project-changed', change);
    expect(listener).toHaveBeenCalledOnce();
  });

  it('listens to the closing of the window until it is told to stop', async () => {
    const { emit } = await import('@tauri-apps/api/event');
    mockIPC(() => {}, { shouldMockEvents: true });
    const listener = vi.fn();
    const stop = await backend.window.onCloseRequest(listener);
    await emit('close-requested', events['close-requested'][0]);
    expect(listener).toHaveBeenCalledExactlyOnceWith();

    stop();
    await emit('close-requested', null);
    expect(listener).toHaveBeenCalledOnce();
  });

  it('rejects with a typed error, even when Tauri gives a text', async () => {
    mockIPC(command => {
      throw command === 'tree_read' ? { code: 'projectNotOpen' } : 'Command document_read not allowed by ACL';
    });
    await expect(backend.documents.tree('p1')).rejects.toMatchObject({ name: 'BackendError', details: { code: 'projectNotOpen' } });
    await expect(backend.documents.read('p1', 'a.md')).rejects.toMatchObject({ details: { code: 'internal', detail: expect.stringContaining('not allowed') } });
  });
});
