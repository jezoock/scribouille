import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Backend } from '../../src/backend/backend';
import { BackendError, type ErrorCode } from '../../src/backend/errors';
import type { CommandError, Entry, Preferences, Project, ProjectChange, RunEvent, RunRequest } from '../../src/backend/generated';
import paths from './paths.json';

/**
 * A new backend, and what a user or another application does around it. The titles of the tests start with the rule of
 * docs/contracts.md they check: a test on the Rust side of the same rule has its name too.
 */
export interface Harness {
  backend: Backend;
  /** Opens a project that has these files, as a user who chooses its folder. */
  openProject(name: string, files: Record<string, string | Uint8Array>): Promise<Project>;
  /** The user gives up in the next native dialog. */
  cancelNextDialog(): void;
  /** The disk of the open project, as another application sees it. */
  readFile(path: string): Uint8Array | undefined;
  writeFile(path: string, content: string | Uint8Array): void;
  removeEntry(path: string): void;
  /** The user closes the window. */
  requestClose(): void;
  isWindowClosed(): boolean;
  /** Another computer has sent these files: the next synchronisation brings them. */
  receiveNextSync(files: Record<string, string>): void;
  /** Another computer has changed these documents of the open project too. */
  conflictNextSync(paths: string[]): void;
  /** Makes `claude` available, and says how its next run ends: by itself, never, or with this error. */
  scriptNextRun(end: 'done' | 'never' | CommandError): void;
}

const refusal = async (promise: Promise<unknown>): Promise<ErrorCode> => {
  const reason = await promise.then(
    () => expect.fail('the command was not refused'),
    (error: unknown) => error,
  );
  expect(reason).toBeInstanceOf(BackendError);
  return (reason as BackendError).details.code;
};

const flat = (entries: Entry[]): string[] => entries.flatMap(entry => [entry.path, ...(entry.kind === 'folder' ? flat(entry.children) : [])]).sort();

const bytes = (text: string) => new TextEncoder().encode(text);

export const describeProjects = (create: () => Harness) => {
  describe('projects', () => {
    it('PRJ-1: opens the folder the user chooses, and nothing when the user gives up', async () => {
      const { backend, openProject, cancelNextDialog } = create();
      const project = await openProject('Roman', {});
      expect(project.name).toBe('Roman');

      cancelNextDialog();
      expect(await backend.projects.open()).toBeNull();
      expect(await backend.documents.tree(project.id)).toEqual([]);
    });

    it('PRJ-2: opens one project at a time, and refuses the commands about another', async () => {
      const { backend, openProject } = create();
      const first = await openProject('Roman', { 'notes.md': 'a' });
      const second = await openProject('Essai', {});

      expect(await refusal(backend.documents.read(first.id, 'notes.md'))).toBe('projectNotOpen');
      await backend.projects.close(second.id);
      expect(await refusal(backend.documents.tree(second.id))).toBe('projectNotOpen');
    });

    it('PRJ-3: writes nothing in the folder when it opens it', async () => {
      const { backend, openProject, readFile } = create();
      const { id } = await openProject('Roman', {});
      await backend.tags.list(id);
      expect(readFile('.scribouille/project.json')).toBeUndefined();
    });

    it('PRJ-4: lists the recent projects, the last one first, and opens them again under the same id', async () => {
      const { backend, openProject } = create();
      const first = await openProject('Roman', { 'notes.md': 'a' });
      const second = await openProject('Essai', {});
      expect((await backend.projects.recent()).slice(0, 2)).toEqual([second, first]);

      expect(await backend.projects.reopen(first.id)).toEqual(first);
      expect((await backend.projects.recent()).slice(0, 2)).toEqual([first, second]);
      expect(flat(await backend.documents.tree(first.id))).toEqual(['notes.md']);
      expect(await refusal(backend.projects.reopen('unknown'))).toBe('projectNotOpen');
    });

    it('PRJ-5: remembers the project that was open last, until the user closes it', async () => {
      const { backend, openProject } = create();
      const { id } = await openProject('Roman', {});
      expect((await backend.settings.read()).lastProject).toBe(id);
      await backend.projects.close(id);
      expect((await backend.settings.read()).lastProject).toBeNull();
    });

    it('PRJ-6: creates a folder of one name, that is not taken', async () => {
      const { backend, cancelNextDialog } = create();
      const project = await backend.projects.create('Nouveau roman');
      expect(project?.name).toBe('Nouveau roman');
      expect(await refusal(backend.projects.create('Nouveau roman'))).toBe('alreadyExists');
      expect(await refusal(backend.projects.create('a/b'))).toBe('invalidPath');
      cancelNextDialog();
      expect(await backend.projects.create('Autre')).toBeNull();
    });

    it('PRJ-7: tells what another application changes, and not what the page does', async () => {
      const { backend, openProject, writeFile, removeEntry } = create();
      const { id } = await openProject('Roman', { 'Chapitres/01.md': 'a' });
      const changes: ProjectChange[] = [];
      const stop = await backend.projects.onChange(change => changes.push(change));

      await backend.documents.create(id, 'notes.md', 'a');
      writeFile('Chapitres/01.md', 'b');
      await vi.waitFor(() => expect(changes).toEqual([{ project: id, paths: ['Chapitres/01.md'], tags: false }]));

      removeEntry('Chapitres');
      await vi.waitFor(() => expect(changes.at(-1)).toEqual({ project: id, paths: ['Chapitres'], tags: false }));

      stop();
      const count = changes.length;
      writeFile('notes.md', 'b');
      await backend.documents.read(id, 'notes.md');
      expect(changes).toHaveLength(count);
    });
  });
};

export const describeDocuments = (create: () => Harness) => {
  describe('documents', () => {
    it('DOC-1: refuses a path that is not allowed, in every command', async () => {
      const { backend, openProject } = create();
      const { id } = await openProject('Roman', { 'a.md': 'a' });
      const { documents, tags } = backend;

      for (const path of paths.refused) expect(await refusal(documents.read(id, path)), JSON.stringify(path)).toBe('invalidPath');
      for (const path of paths.allowed) expect(await refusal(documents.read(id, path)), path).not.toBe('invalidPath');

      const path = '../notes.md';
      const commands = [
        documents.createFolder(id, path),
        documents.move(id, 'a.md', path),
        documents.move(id, path, 'b.md'),
        documents.trash(id, path),
        documents.write(id, path, '', ''),
        documents.create(id, path, ''),
        tags.assign(id, path, []),
      ];
      expect(await Promise.all(commands.map(refusal))).toEqual(commands.map(() => 'invalidPath'));
    });

    it('DOC-2: lists the folders and the files with their type, without the hidden ones', async () => {
      const { backend, openProject } = create();
      const { id } = await openProject('Roman', {
        'Chapitres/01.md': '',
        'notes.TXT': '',
        'film.fountain': '',
        'carte.png': '',
        '.gitignore': '',
        '.git/config': '',
        '.scribouille/project.json': '{ "version": 1 }',
      });
      const tree = await backend.documents.tree(id);
      expect(tree.sort((a, b) => (a.path < b.path ? -1 : 1))).toEqual([
        { kind: 'folder', path: 'Chapitres', children: [{ kind: 'file', path: 'Chapitres/01.md', type: 'markdown' }] },
        { kind: 'file', path: 'carte.png', type: null },
        { kind: 'file', path: 'film.fountain', type: 'screenplay' },
        { kind: 'file', path: 'notes.TXT', type: 'plain' },
      ]);
    });

    it.each([
      ['Unix', 'a\nb\n'],
      ['Windows, with a byte order mark', '\ufeffa\r\nb\r\n'],
      ['no final newline', 'a\nb'],
      ['several final newlines', 'a\nb\n\n\n'],
      ['mixed ends of lines', 'a\r\nb\nc\r\n'],
      ['empty', ''],
      ['a byte order mark only', '\ufeff'],
    ])('DOC-3: writes the text it read without changing a byte (%s)', async (_name, content) => {
      const { backend, openProject, readFile } = create();
      const { id } = await openProject('Roman', { 'notes.md': content });
      const { text, revision } = await backend.documents.read(id, 'notes.md');
      expect(text).toBe(content.replace('\ufeff', '').replaceAll('\r\n', '\n'));
      expect(await backend.documents.write(id, 'notes.md', text, revision)).toBe(revision);
      expect(readFile('notes.md')).toEqual(bytes(content));
    });

    it('DOC-4: keeps the byte order mark, the ends of lines and the final newline of a document it changes', async () => {
      const { backend, openProject, readFile } = create();
      const { id } = await openProject('Roman', { 'windows.md': '\ufeffa\r\n', 'open.md': 'a\nb' });
      const edit = async (path: string, ...texts: string[]) => {
        let { revision } = await backend.documents.read(id, path);
        for (const text of texts) revision = await backend.documents.write(id, path, text, revision);
        return new TextDecoder('utf-8', { ignoreBOM: true }).decode(readFile(path));
      };

      expect(await edit('windows.md', 'a\nb\n')).toBe('\ufeffa\r\nb\r\n');
      expect(await edit('windows.md', 'c')).toBe('\ufeffc\r\n');
      // Even when a save comes while the document is empty.
      expect(await edit('windows.md', '', 'd\ne')).toBe('\ufeffd\r\ne\r\n');
      expect(await edit('open.md', 'c\n\n')).toBe('c');
      expect(await edit('open.md', '', 'd\n')).toBe('d');
    });

    it('DOC-5: refuses to write a document that changed on the disk, and writes nothing', async () => {
      const { backend, openProject, readFile, writeFile, removeEntry } = create();
      const { id } = await openProject('Roman', { 'notes.md': 'a\n' });
      const { revision } = await backend.documents.read(id, 'notes.md');

      writeFile('notes.md', 'b\n');
      expect(await refusal(backend.documents.write(id, 'notes.md', 'c\n', revision))).toBe('conflict');
      expect(readFile('notes.md')).toEqual(bytes('b\n'));

      // To keep the version of the user: read again, then write.
      const theirs = await backend.documents.read(id, 'notes.md');
      await backend.documents.write(id, 'notes.md', 'c\n', theirs.revision);
      expect(readFile('notes.md')).toEqual(bytes('c\n'));

      writeFile('notes.md', new Uint8Array([0xe9]));
      expect(await refusal(backend.documents.write(id, 'notes.md', 'd\n', theirs.revision))).toBe('conflict');
      removeEntry('notes.md');
      expect(await refusal(backend.documents.write(id, 'notes.md', 'd\n', theirs.revision))).toBe('notFound');
      expect(readFile('notes.md')).toBeUndefined();
    });

    it('DOC-6: gives the same revision to the same bytes, and another one to others', async () => {
      const { backend, openProject, writeFile } = create();
      const { id } = await openProject('Roman', { 'notes.md': 'a\n' });
      const { revision } = await backend.documents.read(id, 'notes.md');

      const written = await backend.documents.write(id, 'notes.md', 'b\n', revision);
      expect(written).not.toBe(revision);
      expect((await backend.documents.read(id, 'notes.md')).revision).toBe(written);
      expect(await backend.documents.write(id, 'notes.md', 'a\n', written)).toBe(revision);

      writeFile('notes.md', 'a\n');
      expect((await backend.documents.read(id, 'notes.md')).revision).toBe(revision);
      await backend.documents.move(id, 'notes.md', 'idées.md');
      await backend.documents.write(id, 'idées.md', 'c\n', revision);
    });

    it('DOC-7: refuses a document that is not UTF-8, and what the application cannot edit', async () => {
      const { backend, openProject, readFile } = create();
      const latin1 = new Uint8Array([0x4c, 0xe9, 0x61]);
      const { id } = await openProject('Roman', { 'latin1.md': latin1, 'carte.png': '', 'Notes.md/a.md': '' });
      const { documents } = backend;

      expect(await refusal(documents.read(id, 'latin1.md'))).toBe('notUtf8');
      expect(readFile('latin1.md')).toEqual(latin1);
      expect(await refusal(documents.read(id, 'carte.png'))).toBe('notEditable');
      expect(await refusal(documents.read(id, 'Notes.md'))).toBe('notEditable');
      expect(await refusal(documents.create(id, 'plan.png', ''))).toBe('notEditable');
      expect(await refusal(documents.read(id, 'absent.md'))).toBe('notFound');
    });

    it('DOC-8: creates a document or a folder, in a folder that exists, and never over another one', async () => {
      const { backend, openProject, readFile } = create();
      const { id } = await openProject('Roman', { 'notes.md': 'a' });
      const { documents } = backend;

      await documents.createFolder(id, 'Chapitres');
      const revision = await documents.create(id, 'Chapitres/01.md', 'un\ndeux');
      expect(readFile('Chapitres/01.md')).toEqual(bytes('un\ndeux\n'));
      expect(await documents.read(id, 'Chapitres/01.md')).toEqual({ text: 'un\ndeux\n', revision, type: 'markdown' });

      expect(await refusal(documents.create(id, 'notes.md', ''))).toBe('alreadyExists');
      expect(await refusal(documents.createFolder(id, 'notes.md'))).toBe('alreadyExists');
      expect(await refusal(documents.create(id, 'Absent/01.md', ''))).toBe('notFound');
      expect(await refusal(documents.createFolder(id, 'Absent/Notes'))).toBe('notFound');
      expect(readFile('notes.md')).toEqual(bytes('a'));
    });

    it('DOC-9: moves an entry with what it holds, and never over another one', async () => {
      const { backend, openProject, readFile } = create();
      const { id } = await openProject('Roman', { 'Notes/a.md': 'a', 'Notes/b/c.md': 'c', 'Archives/x.md': 'x', 'a.md': 'racine' });
      const { documents } = backend;

      expect(await refusal(documents.move(id, 'Notes/a.md', 'a.md'))).toBe('alreadyExists');
      expect(await refusal(documents.move(id, 'Notes', 'Archives'))).toBe('alreadyExists');
      expect(await refusal(documents.move(id, 'Notes', 'Notes/b/Notes'))).toBe('invalidPath');
      expect(await refusal(documents.move(id, 'absent.md', 'b.md'))).toBe('notFound');
      expect(await refusal(documents.move(id, 'a.md', 'Absent/a.md'))).toBe('notFound');
      expect(readFile('a.md')).toEqual(bytes('racine'));

      await documents.move(id, 'Notes', 'Archives/Notes');
      await documents.move(id, 'a.md', 'A.md');
      expect(flat(await documents.tree(id))).toEqual(['A.md', 'Archives', 'Archives/Notes', 'Archives/Notes/a.md', 'Archives/Notes/b', 'Archives/Notes/b/c.md', 'Archives/x.md']);
      expect(readFile('Archives/Notes/b/c.md')).toEqual(bytes('c'));
    });

    it('DOC-10: sends an entry to the trash with what it holds', async () => {
      const { backend, openProject } = create();
      const { id } = await openProject('Roman', { 'Notes/a.md': 'a', 'Notes 2/a.md': 'a' });
      await backend.documents.trash(id, 'Notes');
      expect(flat(await backend.documents.tree(id))).toEqual(['Notes 2', 'Notes 2/a.md']);
      expect(await refusal(backend.documents.trash(id, 'Notes'))).toBe('notFound');
    });

    it('DOC-11: does not read a file of more than 100 MiB', async () => {
      const { backend, openProject } = create();
      const { id } = await openProject('Roman', { 'a.md': new Uint8Array(100 * 2 ** 20 + 1) });
      expect(await refusal(backend.documents.read(id, 'a.md'))).toBe('tooLarge');
    });
  });
};

export const describeTags = (create: () => Harness) => {
  const file = (content: object) => JSON.stringify({ version: 1, ...content });

  describe('tags', () => {
    it('TAG-1: defines, changes and deletes the tags, and lists them by name', async () => {
      const { backend, openProject } = create();
      const { id } = await openProject('Roman', { 'a.md': '' });
      const { tags } = backend;

      const draft = await tags.create(id, 'Brouillon', 'gray');
      const review = await tags.create(id, 'À relire', 'orange');
      expect(await tags.list(id)).toEqual({ tags: [review, draft], assigned: {} });

      await tags.assign(id, 'a.md', [draft.id, review.id]);
      await tags.update(id, { ...draft, name: 'brouillon', color: 'blue' });
      await tags.delete(id, review.id);
      expect(await tags.list(id)).toEqual({ tags: [{ ...draft, name: 'brouillon', color: 'blue' }], assigned: { 'a.md': [draft.id] } });
      await tags.assign(id, 'a.md', []);
      expect((await tags.list(id)).assigned).toEqual({});
    });

    it('TAG-2: refuses a name that is empty or taken, an unknown tag and an entry that does not exist', async () => {
      const { backend, openProject } = create();
      const { id } = await openProject('Roman', { 'a.md': '' });
      const { tags } = backend;
      const draft = await tags.create(id, 'Brouillon', 'gray');
      const final = await tags.create(id, 'Fini', 'green');

      expect(await refusal(tags.create(id, 'BROUILLON', 'red'))).toBe('tagExists');
      expect(await refusal(tags.update(id, { ...final, name: 'brouillon' }))).toBe('tagExists');
      expect(await refusal(tags.create(id, ' ', 'red'))).toBe('invalidArgument');
      expect(await refusal(tags.update(id, { ...final, id: 'unknown' }))).toBe('tagNotFound');
      expect(await refusal(tags.assign(id, 'a.md', ['unknown']))).toBe('tagNotFound');
      expect(await refusal(tags.assign(id, 'absent.md', [draft.id]))).toBe('notFound');
    });

    it('TAG-2: lets two tags that already have one name keep it', async () => {
      const { backend, openProject, writeFile } = create();
      const { id } = await openProject('Roman', { 'a.md': '' });
      const tags = { x: { name: 'Lieu', color: 'red' }, y: { name: 'lieu', color: 'blue' } };
      writeFile('.scribouille/project.json', JSON.stringify({ version: 1, tags, entries: {} }));
      await backend.tags.update(id, { id: 'y', name: 'lieu', color: 'green' });
      expect((await backend.tags.list(id)).tags.find(tag => tag.id === 'y')?.color).toBe('green');
    });

    it('TAG-3: the tags follow an entry that the page moves, with those of what it holds', async () => {
      const { backend, openProject } = create();
      const { id } = await openProject('Roman', { 'Notes/a.md': '', 'Notes 2/a.md': '' });
      const { id: tag } = await backend.tags.create(id, 'Fini', 'green');
      for (const path of ['Notes', 'Notes/a.md', 'Notes 2/a.md']) await backend.tags.assign(id, path, [tag]);

      await backend.documents.move(id, 'Notes', 'Archives');
      expect((await backend.tags.list(id)).assigned).toEqual({ 'Archives': [tag], 'Archives/a.md': [tag], 'Notes 2/a.md': [tag] });
      await backend.documents.trash(id, 'Archives');
      expect((await backend.tags.list(id)).assigned).toEqual({ 'Notes 2/a.md': [tag] });
    });

    it('TAG-4: the tags stay at the path of an entry that another application removes', async () => {
      const { backend, openProject, removeEntry } = create();
      const { id } = await openProject('Roman', { 'a.md': '' });
      const { id: tag } = await backend.tags.create(id, 'Fini', 'green');
      await backend.tags.assign(id, 'a.md', [tag]);
      removeEntry('a.md');
      expect((await backend.tags.list(id)).assigned).toEqual({ 'a.md': [tag] });
    });

    it('TAG-5: keeps the fields of project.json it does not know', async () => {
      const { backend, openProject, readFile } = create();
      const { id } = await openProject('Roman', {
        'a.md': '',
        '.scribouille/project.json': file({ tags: { t1: { name: 'Fini', color: 'green', icon: 'check' } }, entries: { 'a.md': { tags: [], goal: 2000 } }, author: 'Moi' }),
      });
      await backend.tags.update(id, { id: 't1', name: 'Terminé', color: 'green' });
      await backend.tags.assign(id, 'a.md', ['t1']);
      expect(JSON.parse(new TextDecoder().decode(readFile('.scribouille/project.json')))).toEqual({
        version: 1,
        tags: { t1: { name: 'Terminé', color: 'green', icon: 'check' } },
        entries: { 'a.md': { tags: ['t1'], goal: 2000 } },
        author: 'Moi',
      });
    });

    it('TAG-6: never replaces a project.json it does not understand, and still reads the documents', async () => {
      const { backend, openProject, readFile, writeFile } = create();
      const { id } = await openProject('Roman', { 'a.md': 'a' });
      for (const [content, code] of [
        ['{', 'projectFileInvalid'],
        ['{ "version": 2 }', 'projectFileTooRecent'],
      ]) {
        writeFile('.scribouille/project.json', content);
        expect(await refusal(backend.tags.list(id))).toBe(code);
        expect(await refusal(backend.tags.create(id, 'Fini', 'green'))).toBe(code);
        expect(await refusal(backend.documents.move(id, 'a.md', 'b.md'))).toBe(code);
        expect(await refusal(backend.documents.trash(id, 'a.md'))).toBe(code);
        expect(readFile('.scribouille/project.json')).toEqual(bytes(content));
        expect((await backend.documents.read(id, 'a.md')).text).toBe('a');
      }
    });

    it('TAG-7: tells when another application changes the tags', async () => {
      const { backend, openProject, writeFile } = create();
      const { id } = await openProject('Roman', {});
      const changes: ProjectChange[] = [];
      onTestFinished(await backend.projects.onChange(change => changes.push(change)));
      writeFile('.scribouille/project.json', file({ tags: { t1: { name: 'Fini', color: 'green' } } }));
      await vi.waitFor(() => expect(changes).toEqual([{ project: id, paths: [], tags: true }]));
      expect((await backend.tags.list(id)).tags).toEqual([{ id: 't1', name: 'Fini', color: 'green' }]);
    });
  });
};

export const describeLlm = (create: () => Harness) => {
  const request: RunRequest = { provider: 'claude', action: { kind: 'clean' }, text: 'Il  était une fois un roi, et une reine.\n', type: 'markdown' };

  /** Starts a run and collects its events. */
  const start = async ({ backend }: Harness, changes: Partial<RunRequest> = {}) => {
    const events: RunEvent[] = [];
    const id = await backend.llm.run({ ...request, ...changes }, event => events.push(event));
    const ended = () => vi.waitFor(() => expect(events.at(-1)?.kind).toMatch(/done|cancelled|failed/));
    return { id, events, ended };
  };

  describe('llm', () => {
    it('LLM-1: lists every provider, available or not', async () => {
      const { backend } = create();
      expect((await backend.llm.providers()).map(({ id }) => id)).toEqual(['claude', 'codex', 'antigravity', 'ollama', 'custom']);
    });

    it('LLM-2: sends pieces of the answer, then the whole answer once', async () => {
      const harness = create();
      harness.scriptNextRun('done');
      const { events, ended } = await start(harness, { action: { kind: 'modify', instruction: 'Ajoute une phrase.' } });
      await ended();
      expect(events.length).toBeGreaterThan(1);
      expect(events.slice(0, -1).every(({ kind }) => kind === 'output')).toBe(true);
      expect(events.at(-1)).toEqual({ kind: 'done', text: expect.stringContaining('roi') });
    });

    it('LLM-3: cancels a run, which then sends nothing more', async () => {
      const harness = create();
      harness.scriptNextRun('never');
      const { id, events } = await start(harness);
      await vi.waitFor(() => expect(events).not.toEqual([]));
      await harness.backend.llm.cancel('unknown');
      expect(events.every(({ kind }) => kind === 'output')).toBe(true);

      await harness.backend.llm.cancel(id);
      await vi.waitFor(() => expect(events.at(-1)).toEqual({ kind: 'cancelled' }));
      const count = events.length;
      await harness.backend.llm.cancel(id);
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(events).toHaveLength(count);
    });

    it('LLM-4: runs one request at a time', async () => {
      const harness = create();
      harness.scriptNextRun('never');
      const { id, ended } = await start(harness);
      expect(await refusal(start(harness))).toBe('llmBusy');

      await harness.backend.llm.cancel(id);
      await ended();
      harness.scriptNextRun('done');
      const next = await start(harness);
      await next.ended();
      expect(next.events.at(-1)?.kind).toBe('done');
    });

    it('LLM-5: ends a run that fails with a typed error', async () => {
      const harness = create();
      const error: CommandError = { code: 'llmFailed', provider: 'claude', detail: 'exit status: 1' };
      harness.scriptNextRun(error);
      const { events, ended } = await start(harness);
      await ended();
      expect(events.at(-1)).toEqual({ kind: 'failed', error });
      expect(events.filter(({ kind }) => kind !== 'output')).toHaveLength(1);
    });

    it('LLM-6: refuses a provider that is not available, without an event', async () => {
      const { backend } = create();
      const events: RunEvent[] = [];
      expect(await refusal(backend.llm.run({ ...request, provider: 'custom' }, event => events.push(event)))).toBe('llmUnavailable');
      expect(events).toEqual([]);
    });
  });
};

export const describeGit = (create: () => Harness) => {
  describe('git', () => {
    const ignore = () => {};

    /** A project with these files, already sent to its repository. */
    const synchronised = async ({ backend, openProject }: Harness, files: Record<string, string>) => {
      const { id } = await openProject('Roman', files);
      await backend.git.link(id, 'moi/roman');
      await backend.git.sync(id, ignore);
      return id;
    };

    it('GIT-1: links a project to a repository of GitHub when the user accepts it', async () => {
      const { backend, openProject, cancelNextDialog } = create();
      const { id } = await openProject('Roman', { 'a.md': 'a' });
      expect(await backend.git.status(id)).toEqual({ kind: 'none' });
      expect(await refusal(backend.git.sync(id, ignore))).toBe('gitNotLinked');

      expect(await refusal(backend.git.link(id, 'https://github.com/moi/roman'))).toBe('invalidArgument');
      cancelNextDialog();
      expect(await backend.git.link(id, 'moi/roman')).toBe(false);
      expect(await backend.git.status(id)).toEqual({ kind: 'none' });

      expect(await backend.git.link(id, 'moi/roman')).toBe(true);
      expect(await backend.git.status(id)).toMatchObject({ kind: 'repository', remote: expect.stringContaining('moi/roman'), changes: 1 });
      expect(await backend.git.link(id, 'moi/essai')).toBe(true);
      expect(await backend.git.status(id)).toMatchObject({ remote: expect.stringContaining('moi/essai') });
    });

    it('GIT-2: sends what the page shows, and leaves nothing to send', async () => {
      const harness = create();
      const { git, documents, tags } = harness.backend;
      const id = await synchronised(harness, { 'a.md': 'a', '.env': 'secret' });
      expect(await git.status(id)).toMatchObject({ kind: 'repository', changes: 0, ahead: 0, behind: 0, conflicts: [] });

      harness.writeFile('.env', 'another secret');
      expect(await git.status(id)).toMatchObject({ changes: 0 });
      await documents.create(id, 'b.md', 'b');
      await tags.create(id, 'Fini', 'green');
      expect(await git.status(id)).toMatchObject({ changes: 2 });
    });

    it('GIT-3: refuses a repository that it cannot use safely', async () => {
      const { backend, openProject } = create();
      const { id } = await openProject('Roman', { '.git': 'gitdir: /ailleurs\n' });
      expect(await refusal(backend.git.status(id))).toBe('gitUnsupported');
      expect(await refusal(backend.git.link(id, 'moi/roman'))).toBe('gitUnsupported');
      expect(await refusal(backend.git.sync(id, ignore))).toBe('gitUnsupported');
    });

    it('GIT-4: clones a repository in a new folder of its name, and opens it', async () => {
      const { backend, cancelNextDialog } = create();
      const steps: string[] = [];
      const project = await backend.git.clone('moi/nouvelles', ({ step }) => steps.push(step));
      expect(project?.name).toBe('nouvelles');
      expect(new Set(steps)).toEqual(new Set(['clone']));
      expect(await backend.git.status(project!.id)).toMatchObject({ kind: 'repository', changes: 0 });

      expect(await refusal(backend.git.clone('moi/nouvelles', ignore))).toBe('alreadyExists');
      cancelNextDialog();
      expect(await backend.git.clone('moi/essai', ignore)).toBeNull();
    });

    it('GIT-5: tells its steps, and what it changes on the disk', async () => {
      const harness = create();
      const { git, projects, documents } = harness.backend;
      const id = await synchronised(harness, { 'a.md': 'a' });
      const changes: ProjectChange[] = [];
      onTestFinished(await projects.onChange(change => changes.push(change)));
      const steps: string[] = [];
      harness.receiveNextSync({ 'Chapitres/01.md': 'un' });
      await git.sync(id, ({ step }) => steps.push(step));
      expect([...new Set(steps)]).toEqual(['commit', 'pull', 'push']);
      await vi.waitFor(() => expect(changes.flatMap(({ paths }) => paths)).toContainEqual(expect.stringMatching(/^Chapitres/)));
      expect((await documents.read(id, 'Chapitres/01.md')).text).toBe('un');
    });

    it('GIT-6: keeps the version of the user in a conflict, until the user chooses', async () => {
      const harness = create();
      const { git, documents } = harness.backend;
      const id = await synchronised(harness, { 'a.md': 'a', 'b.md': 'b' });
      const [a, b] = ['a.md', 'b.md'].map(path => ({ path, kind: 'bothChanged' }));
      harness.conflictNextSync(['a.md', 'b.md']);
      expect(await git.sync(id, ignore)).toMatchObject({ conflicts: [a, b] });
      expect((await documents.read(id, 'a.md')).text).toBe('a');
      expect(await git.sync(id, ignore)).toMatchObject({ conflicts: [a, b] });

      expect(await git.resolve(id, 'a.md', 'mine')).toMatchObject({ conflicts: [b] });
      expect((await documents.read(id, 'a.md')).text).toBe('a');
      expect(await refusal(git.resolve(id, 'a.md', 'mine'))).toBe('notFound');
      const { behind } = (await git.resolve(id, 'b.md', 'theirs')) as { behind: number };
      expect(behind).toBeGreaterThan(0);
      expect((await documents.read(id, 'b.md')).text).not.toBe('b');
      expect(await git.sync(id, ignore)).toMatchObject({ changes: 0, ahead: 0, behind: 0, conflicts: [] });
    });

    it('GIT-8: gives the other version of a document in conflict, and of nothing else', async () => {
      const harness = create();
      const { git, documents } = harness.backend;
      const id = await synchronised(harness, { 'a.md': 'a', 'b.md': 'b' });
      expect(await refusal(git.otherVersion(id, 'a.md'))).toBe('notFound');
      harness.conflictNextSync(['a.md']);
      await git.sync(id, ignore);

      const other = await git.otherVersion(id, 'a.md');
      expect(other).toMatchObject({ text: expect.any(String), changedHere: expect.any(Number), changedThere: expect.any(Number) });
      expect(other.text).not.toBe('a');
      expect((await documents.read(id, 'a.md')).text).toBe('a');
      expect(await refusal(git.otherVersion(id, 'b.md'))).toBe('notFound');
      expect(await refusal(git.otherVersion(id, '.git/config'))).toBe('invalidPath');

      await git.resolve(id, 'a.md', 'theirs');
      expect((await documents.read(id, 'a.md')).text).toBe(other.text);
      expect(await refusal(git.otherVersion(id, 'a.md'))).toBe('notFound');
    });

    it('GIT-7: does one thing at a time', async () => {
      const harness = create();
      const { git } = harness.backend;
      const id = await synchronised(harness, { 'a.md': 'a' });
      const first = git.sync(id, ignore);
      expect(await refusal(git.sync(id, ignore))).toBe('gitBusy');
      await first;
      await git.sync(id, ignore);
    });
  });
};

export const describeSettings = (create: () => Harness) => {
  describe('settings', () => {
    it('SET-1: gives back the preferences the page wrote', async () => {
      const { settings } = create().backend;
      expect((await settings.read()).preferences).toEqual({ theme: 'system', textSize: 'normal', textFont: 'serif', provider: null });
      const chosen: Preferences = { theme: 'dark', textSize: 'large', textFont: 'typewriter', provider: 'ollama' };
      await settings.write(chosen);
      expect((await settings.read()).preferences).toEqual(chosen);
    });

    it('SET-2: changes the custom command only when the user accepts it', async () => {
      const { backend, cancelNextDialog } = create();
      cancelNextDialog();
      expect(await backend.settings.chooseCommand(['--quiet'])).toBeNull();
      expect(await backend.settings.read()).toMatchObject({ customCommand: null, preferences: { provider: null } });

      const command = await backend.settings.chooseCommand(['--quiet']);
      expect(command?.arguments).toEqual(['--quiet']);
      expect(await backend.settings.read()).toMatchObject({ customCommand: command, preferences: { provider: 'custom' } });
      expect((await backend.llm.providers()).at(-1)).toEqual({ id: 'custom', available: true });
      expect(await refusal(backend.settings.chooseCommand(['a'.repeat(5000)]))).toBe('invalidArgument');
    });
  });
};

export const describeWindow = (create: () => Harness) => {
  describe('window', () => {
    it('WIN-1: asks the page before it closes, and closes once everything is saved', async () => {
      const { backend, requestClose, isWindowClosed } = create();
      const asked = vi.fn();
      const stop = await backend.window.onCloseRequest(asked);
      requestClose();
      await vi.waitFor(() => expect(asked).toHaveBeenCalledOnce());
      expect(isWindowClosed()).toBe(false);
      await backend.window.close(true);
      await vi.waitFor(() => expect(isWindowClosed()).toBe(true));
      stop();
    });

    it('WIN-2: lets the user go back to the text, or close, when something is not saved', async () => {
      const { backend, requestClose, isWindowClosed, cancelNextDialog } = create();
      requestClose();
      cancelNextDialog();
      await backend.window.close(false);
      expect(isWindowClosed()).toBe(false);
      requestClose();
      await backend.window.close(false);
      await vi.waitFor(() => expect(isWindowClosed()).toBe(true));
    });

    it('WIN-3: does nothing when the user is not closing the window', async () => {
      const { backend, isWindowClosed } = create();
      await backend.window.close(true);
      await backend.window.close(false);
      expect(isWindowClosed()).toBe(false);
    });
  });
};

export const describeBackend = (create: () => Harness) => {
  describeProjects(create);
  describeDocuments(create);
  describeTags(create);
  describeLlm(create);
  describeGit(create);
  describeSettings(create);
  describeWindow(create);
};
