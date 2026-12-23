import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createSimulation } from '../../src/backend/simulation/simulation';
import { describeBackend } from './suite';

describe('the simulation', () => {
  describeBackend(() => {
    const backend = createSimulation({ pace: 0 });
    const { controls } = backend;
    return {
      backend,
      openProject: async (name, files) => {
        controls.chooseFolder(name, files);
        return (await backend.projects.open())!;
      },
      cancelNextDialog: controls.cancelNextDialog,
      readFile: controls.readFile,
      writeFile: controls.writeFile,
      removeEntry: controls.removeEntry,
      requestClose: controls.requestClose,
      isWindowClosed: controls.isWindowClosed,
      scriptNextRun: end => controls.scriptNextRun(end === 'done' ? {} : end === 'never' ? { endless: true } : { error: end }),
    };
  });

  it('starts with a sample project, that was open last', async () => {
    const { projects, documents, tags, settings } = createSimulation();
    const { lastProject } = await settings.read();
    const { id } = await projects.reopen(lastProject!);
    const types = JSON.stringify(await documents.tree(id));
    for (const type of ['"markdown"', '"plain"', '"screenplay"', 'null']) expect(types).toContain(`"type":${type}`);
    expect((await tags.list(id)).tags.map(({ name }) => name)).toEqual(['À relire', 'Brouillon', 'Fini']);
  });

  it('fails the next command, or ends the next synchronisation with a conflict, when a test asks for it', async () => {
    const { projects, documents, git, controls } = createSimulation();
    const { id } = (await projects.open())!;
    controls.failNext({ code: 'diskFailed', detail: 'full' });
    await expect(documents.tree(id)).rejects.toMatchObject({ details: { code: 'diskFailed' } });
    await documents.tree(id);

    const path = 'Notes/Personnages.md';
    await git.link(id, 'moi/roman');
    controls.conflictNextSync([path]);
    expect(await git.sync(id, () => {})).toMatchObject({ conflicts: [path] });
    expect(await git.resolve(id, path, 'mine')).toMatchObject({ conflicts: [] });
  });
});

describe('the rules of docs/contracts.md', () => {
  it('are all in the contract suite, and the other way round', () => {
    const rulesOf = (file: string, pattern: RegExp) => [...new Set([...readFileSync(new URL(file, import.meta.url), 'utf8').matchAll(pattern)].map(([, rule]) => rule))].sort();
    expect(rulesOf('./suite.ts', /\('([A-Z]{3}-\d+): /g)).toEqual(rulesOf('../../docs/contracts.md', /^- \*\*([A-Z]{3}-\d+)\*\*/gm));
  });
});
