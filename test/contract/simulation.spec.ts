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
      receiveNextSync: controls.receiveNextSync,
      conflictNextSync: controls.conflictNextSync,
      setPlugins: controls.setPlugins,
      setCatalogue: controls.setCatalogue,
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

  it('fails the next command when a test asks for it', async () => {
    const { projects, documents, controls } = createSimulation();
    const { id } = (await projects.open())!;
    controls.failNext({ code: 'diskFailed', detail: 'full' });
    await expect(documents.tree(id)).rejects.toMatchObject({ details: { code: 'diskFailed' } });
    await documents.tree(id);
  });
});

describe('the rules of docs/contracts.md', () => {
  it('are all in the contract suite, and the other way round', () => {
    const rulesOf = (file: string, pattern: RegExp) => [...new Set([...readFileSync(new URL(file, import.meta.url), 'utf8').matchAll(pattern)].map(([, rule]) => rule))].sort();
    expect(rulesOf('./suite.ts', /\('([A-Z]{3}-\d+): /g)).toEqual(rulesOf('../../docs/contracts.md', /^- \*\*([A-Z]{3}-\d+)\*\*/gm));
  });
});
