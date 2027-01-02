import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Backend } from '../../src/backend/backend';
import { BackendError, type ErrorCode } from '../../src/backend/errors';
import type { AvailablePlugin, CommandError, Entry, Plugin, Preferences, Project, ProjectChange, ProviderId, RunEvent, RunRequest } from '../../src/backend/generated';
import names from './names.json';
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
  /** The application started with these plugins. */
  setPlugins(plugins: Plugin[]): void;
  setCatalogue(plugins: AvailablePlugin[]): void;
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

const listed = (entries: Entry[]): string[] => entries.flatMap(entry => [entry.path, ...listed(entry.children ?? [])]);

const flat = (entries: Entry[]) => listed(entries).sort();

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
        { kind: 'folder', path: 'Chapitres', children: [{ kind: 'file', path: 'Chapitres/01.md', type: 'markdown', folder: 'Chapitres/01', children: null }] },
        { kind: 'file', path: 'carte.png', type: null, folder: null, children: null },
        { kind: 'file', path: 'film.fountain', type: null, folder: 'film', children: null },
        { kind: 'file', path: 'notes.TXT', type: 'plain', folder: 'notes', children: null },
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

const projectFile = '.scribouille/project.json';
const known = (content: Uint8Array | undefined) => JSON.parse(new TextDecoder().decode(content)) as { version: number; entries: Record<string, { tags: string[]; rank?: string }> };

export const describePairs = (create: () => Harness) => {
  describe('pairs', () => {
    it('PAR-1: a document and the folder of its name are one entry', async () => {
      const { backend, openProject } = create();
      const { id } = await openProject('Roman', {
        'Un.txt': '',
        'Un.md': '',
        'Un/a.md': '',
        'Un/a/b.md': '',
        // Neither another case, nor another writing of the accents, nor a file that is not a document.
        'deux.md': '',
        'Deux/a.md': '',
        'été.md': '',
        'e\u0301te\u0301/a.md': '',
        'Trois.png': '',
        'Trois/a.md': '',
        // The name of its folder is taken.
        'Quatre.md': '',
        'Quatre': '',
      });
      const tree = await backend.documents.tree(id);
      const find = (path: string) => tree.find(entry => entry.path === path);
      expect(find('Un.md')).toMatchObject({ kind: 'file', type: 'markdown', folder: 'Un', children: [{ path: 'Un/a.md', folder: 'Un/a', children: [{ path: 'Un/a/b.md' }] }] });
      expect(find('Un.txt')).toMatchObject({ folder: null, children: null });
      expect(find('Un')).toBeUndefined();
      for (const path of ['Deux', 'e\u0301te\u0301', 'Trois']) expect(find(path), path).toMatchObject({ kind: 'folder' });
      for (const path of ['deux.md', 'été.md']) expect(find(path), path).toMatchObject({ children: null });
      expect(find('Quatre.md')).toMatchObject({ folder: null });
    });

    it('PAR-1: a document of an official plugin keeps its folder and its place without the plugin', async () => {
      const { backend, openProject, setPlugins } = create();
      const { documents } = backend;
      const files = { 'Film.fountain': '', 'Film/a.md': '', 'Un.fountain': '', 'Un.md': '', 'Un/a.md': '', 'Deux.fountain': '', 'Deux.other': '', 'Deux/a.md': '' };
      const { id } = await openProject('Roman', files);
      const pairs = async () => (await documents.tree(id)).flatMap(entry => (entry.kind === 'file' && entry.children ? [[entry.path, entry.type]] : []));
      const expected = (type: string | null) => [
        ['Deux.fountain', type],
        ['Film.fountain', type],
        ['Un.md', 'markdown'],
      ];
      expect(await pairs()).toEqual(expected(null));
      expect(await refusal(documents.read(id, 'Film.fountain'))).toBe('notEditable');
      expect(await refusal(documents.create(id, 'Trois.fountain', ''))).toBe('notEditable');
      const before = flat(await documents.tree(id));
      await documents.move(id, 'Film.fountain', 'Court.fountain');
      expect(flat(await documents.tree(id))).toContain('Court/a.md');
      await documents.move(id, 'Court', 'Film');
      expect(flat(await documents.tree(id))).toEqual(before);

      // A plugin that comes before it does not change its place.
      setPlugins([plugin('other', 'ready', 'other'), plugin('screenplay', 'ready', 'fountain')]);
      expect(await pairs()).toEqual(expected('screenplay'));
      setPlugins([]);
      await documents.trash(id, 'Film.fountain');
      expect(flat(await documents.tree(id))).not.toContain('Film/a.md');
    });

    it('PAR-2: moves, renames and trashes both parts, with their tags, under either path', async () => {
      const { backend, openProject, readFile } = create();
      const { id } = await openProject('Roman', { 'Un.md': 'un', 'Un/a.md': 'a', 'Archives/x.md': '' });
      const { documents, tags } = backend;
      const { id: tag } = await tags.create(id, 'Fini', 'green');
      await tags.assign(id, 'Un.md', [tag]);
      await tags.assign(id, 'Un/a.md', [tag]);

      await documents.move(id, 'Un.md', 'Archives/Deux.txt');
      expect(flat(await documents.tree(id))).toEqual(['Archives', 'Archives/Deux.txt', 'Archives/Deux/a.md', 'Archives/x.md']);
      expect(readFile('Archives/Deux.txt')).toEqual(bytes('un'));
      expect((await tags.list(id)).assigned).toEqual({ 'Archives/Deux.txt': [tag], 'Archives/Deux/a.md': [tag] });

      await documents.move(id, 'Archives/Deux', 'Trois');
      expect(flat(await documents.tree(id))).toEqual(['Archives', 'Archives/x.md', 'Trois.txt', 'Trois/a.md']);
      expect(await refusal(documents.move(id, 'Trois.txt', 'Trois/Trois.txt'))).toBe('invalidPath');

      await documents.trash(id, 'Trois.txt');
      expect(flat(await documents.tree(id))).toEqual(['Archives', 'Archives/x.md']);
      expect((await tags.list(id)).assigned).toEqual({});
    });

    it('PAR-3: a move neither makes a pair nor breaks one', async () => {
      const { backend, openProject } = create();
      const files = { 'Un.md': '', 'Un/a.md': '', 'Un.txt': '', 'Deux/a.md': '', 'Trois.md': '', 'Quatre.md': '', 'Cinq.txt': '', 'Cinq/a.md': '', 'Six.md': '' };
      const { id } = await openProject('Roman', files);
      const { documents } = backend;
      const before = flat(await documents.tree(id));
      for (const [from, to] of [
        ['Trois.md', 'Deux.md'],
        ['Deux', 'Trois'],
        // The folder of another document.
        ['Trois.md', 'Cinq.md'],
        // The document that is there would take the folder.
        ['Un.md', 'Un.fountain'],
        ['Cinq.txt', 'Six.txt'],
        // One of the parts has no place.
        ['Un.md', 'Deux.md'],
      ])
        expect(await refusal(documents.move(id, from, to)), `${from} → ${to}`).toBe('alreadyExists');
      expect(await refusal(documents.move(id, 'Cinq.txt', 'Cinq.png'))).toBe('notEditable');
      // Neither does a creation take the folder of another document.
      expect(await refusal(documents.create(id, 'Cinq.md', ''))).toBe('alreadyExists');
      expect(flat(await documents.tree(id))).toEqual(before);

      await documents.move(id, 'Cinq.txt', 'Cinq.md');
      expect((await documents.tree(id)).find(({ path }) => path === 'Cinq.md')?.children).toHaveLength(1);
      await documents.create(id, 'Deux.md', 'Le texte du dossier.');
      expect((await documents.tree(id)).find(({ path }) => path === 'Deux.md')?.children).toHaveLength(1);
    });

    it('PAR-4: makes the folder of a document with its first child', async () => {
      const { backend, openProject } = create();
      const { id } = await openProject('Roman', { 'Un.md': '', 'Deux.md': '', 'Trois.md': '' });
      const { documents } = backend;
      await documents.create(id, 'Un/a.md', '');
      await documents.createFolder(id, 'Deux/Notes');
      await documents.move(id, 'Trois.md', 'Un/a/Trois.md');
      expect(flat(await documents.tree(id))).toEqual(['Deux.md', 'Deux/Notes', 'Un.md', 'Un/a.md', 'Un/a/Trois.md']);

      expect(await refusal(documents.move(id, 'Deux.md', 'Deux/Deux.md'))).toBe('invalidPath');
      expect(await refusal(documents.move(id, 'Un/a/Trois.md', 'Un/a/Trois/Trois.md'))).toBe('invalidPath');
      expect(await refusal(documents.create(id, 'Quatre/a.md', ''))).toBe('notFound');
      expect(flat(await documents.tree(id))).toHaveLength(5);
    });

    it('PAR-5: follows the pairs that another application makes and breaks, with the tags and the place of both parts', async () => {
      const { backend, openProject, writeFile, removeEntry } = create();
      const { id } = await openProject('Roman', { 'Un/a.md': '', 'Zoé.md': '' });
      const { documents, tags } = backend;
      const draft = await tags.create(id, 'Brouillon', 'gray');
      const final = await tags.create(id, 'Fini', 'green');
      await tags.assign(id, 'Un', [draft.id]);
      await documents.move(id, 'Un', 'Un', { path: 'Zoé.md', side: 'after' });

      writeFile('Un.md', 'Le texte.');
      expect((await documents.tree(id)).map(({ path }) => path)).toEqual(['Zoé.md', 'Un.md']);
      expect((await tags.list(id)).assigned).toEqual({ 'Un.md': [draft.id] });
      await tags.assign(id, 'Un.md', [final.id]);
      expect((await tags.list(id)).assigned).toEqual({ 'Un.md': [final.id] });

      removeEntry('Un.md');
      expect((await documents.tree(id)).find(({ path }) => path === 'Un')).toMatchObject({ kind: 'folder' });
    });
  });
};

export const describeOrder = (create: () => Harness) => {
  describe('order', () => {
    const order = async ({ backend }: Harness, id: string, folder?: string) => {
      const tree = await backend.documents.tree(id);
      return (folder === undefined ? tree : tree.find(({ path }) => path === folder)!.children!).map(({ path }) => path.slice(path.lastIndexOf('/') + 1));
    };

    it('ORD-1: lists the folders, then the names as a French reader sorts them, until something is moved', async () => {
      const harness = create();
      const files = Object.fromEntries([...names].reverse().map(name => [`${name}.md`, '']));
      const { id } = await harness.openProject('Roman', { ...files, 'zz/a.md': '', 'Notes 10/a.md': '', 'Notes 2/a.md': '', 'Яша.md': '', 'Яша/a.md': '' });
      expect(await order(harness, id)).toEqual(['Notes 2', 'Notes 10', 'zz', ...names.map(name => `${name}.md`), 'Яша.md']);
      expect(harness.readFile(projectFile)).toBeUndefined();
    });

    it('ORD-2: puts an entry before or after another one, and can move it there', async () => {
      const harness = create();
      const { id } = await harness.openProject('Roman', { 'a.md': 'a', 'b.md': 'b', 'c.md': 'c', 'Notes/x.md': 'x', 'Notes/y.md': 'y' });
      const { documents } = harness.backend;
      await documents.move(id, 'c.md', 'c.md', { path: 'a.md', side: 'before' });
      expect(await order(harness, id)).toEqual(['Notes', 'c.md', 'a.md', 'b.md']);
      // The folders are not put aside any more.
      await documents.move(id, 'Notes', 'Notes', { path: 'a.md', side: 'after' });
      expect(await order(harness, id)).toEqual(['c.md', 'a.md', 'Notes', 'b.md']);
      await documents.move(id, 'c.md', 'Notes/c.md', { path: 'Notes/x.md', side: 'after' });
      expect(await order(harness, id, 'Notes')).toEqual(['x.md', 'c.md', 'y.md']);
      expect(harness.readFile('Notes/c.md')).toEqual(bytes('c'));

      const { documents: refused } = harness.backend;
      expect(await refusal(refused.move(id, 'a.md', 'Notes/a.md', { path: 'b.md', side: 'after' }))).toBe('notFound');
      expect(await refusal(refused.move(id, 'a.md', 'a.md', { path: 'a.md', side: 'after' }))).toBe('notFound');
      expect(await refusal(refused.move(id, 'a.md', 'a.md', { path: '../b.md', side: 'after' }))).not.toBe('notFound');
      expect(await order(harness, id)).toEqual(['a.md', 'Notes', 'b.md']);
    });

    it('ORD-3: changes the entry that moves and the ones that need a rank, and nothing when the place is the same', async () => {
      const harness = create();
      const { id } = await harness.openProject('Roman', { 'a.md': '', 'b.md': '', 'c.md': '', 'd.md': '', 'Notes/x.md': '' });
      const { documents } = harness.backend;
      const ranks = () => Object.fromEntries(Object.entries(known(harness.readFile(projectFile)).entries).map(([path, { rank }]) => [path, rank]));

      await documents.move(id, 'c.md', 'c.md', { path: 'b.md', side: 'after' });
      expect(harness.readFile(projectFile)).toBeUndefined();

      await documents.move(id, 'c.md', 'c.md', { path: 'a.md', side: 'after' });
      const first = ranks();
      expect(Object.keys(first).sort()).toEqual(['Notes', 'a.md', 'c.md']);
      await documents.move(id, 'c.md', 'c.md', { path: 'Notes', side: 'before' });
      expect(await order(harness, id)).toEqual(['c.md', 'Notes', 'a.md', 'b.md', 'd.md']);
      expect(ranks()).toEqual({ ...first, 'c.md': expect.any(String) });

      // The rank follows a new name, and not a move to another folder.
      await documents.move(id, 'c.md', 'C2.md');
      expect(await order(harness, id)).toEqual(['C2.md', 'Notes', 'a.md', 'b.md', 'd.md']);
      await documents.move(id, 'C2.md', 'Notes/C2.md');
      expect(Object.keys(ranks()).sort()).toEqual(['Notes', 'a.md']);
      expect(known(harness.readFile(projectFile)).version).toBe(1);
    });

    it('ORD-3: finds room for any number of moves', async () => {
      const harness = create();
      const all = Array.from({ length: 60 }, (_, at) => `${at}.md`);
      const { id } = await harness.openProject('Roman', Object.fromEntries(all.map(path => [path, ''])));
      const expected = [...all];
      const put = async (path: string, beside: string, side: 'before' | 'after') => {
        await harness.backend.documents.move(id, path, path, { path: beside, side });
        expected.splice(expected.indexOf(path), 1);
        expected.splice(expected.indexOf(beside) + Number(side === 'after'), 0, path);
      };
      for (let turn = 0; turn < 400; turn++) await put(all[(turn * 7) % 59], all[59], turn % 2 ? 'before' : 'after');
      for (let turn = 0; turn < 300; turn++) await put(expected[59], expected[0], 'before');
      expect(await order(harness, id)).toEqual(expected);
      const lengths = Object.values(known(harness.readFile(projectFile)).entries).map(({ rank }) => rank?.length ?? 0);
      expect(Math.max(...lengths)).toBeLessThanOrEqual(64);
      // 700 moves: 2 s, and more when the computer is busy.
    }, 30_000);

    it('ORD-4: does without a rank that is not one, and keeps the order the same when two are equal', async () => {
      const harness = create();
      const entry = (rank: unknown) => ({ tags: [], rank });
      const { id } = await harness.openProject('Roman', { 'a.md': '', 'b.md': '', 'c.md': '', 'd.md': '', 'e.md': '', 'f.md': '', 'g.md': '' });
      const entries = {
        'g.md': entry('b'),
        'f.md': entry('b'),
        'a.md': entry(3),
        'b.md': entry('b0'),
        'c.md': entry('A é'),
        'd.md': entry(''),
        'e.md': entry('b'.repeat(100_000)),
        'absent.md': entry('c'),
      };
      harness.writeFile(projectFile, JSON.stringify({ version: 1, entries }));
      expect(await order(harness, id)).toEqual(['f.md', 'g.md', 'a.md', 'b.md', 'c.md', 'd.md', 'e.md']);

      await harness.backend.documents.move(id, 'a.md', 'a.md', { path: 'f.md', side: 'after' });
      expect(await order(harness, id)).toEqual(['f.md', 'a.md', 'g.md', 'b.md', 'c.md', 'd.md', 'e.md']);
      const after = known(harness.readFile(projectFile)).entries;
      for (const path of ['b.md', 'c.md', 'e.md', 'absent.md'] as const) expect(after[path], path).toEqual(entries[path]);

      harness.writeFile(projectFile, '{');
      expect(await order(harness, id)).toEqual(['a.md', 'b.md', 'c.md', 'd.md', 'e.md', 'f.md', 'g.md']);
      expect(await refusal(harness.backend.documents.move(id, 'g.md', 'g.md', { path: 'a.md', side: 'before' }))).toBe('projectFileInvalid');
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
      expect((await backend.llm.providers()).map(({ id }) => id)).toEqual(['claude', 'codex', 'antigravity', 'ollama', 'custom', 'anthropic', 'openai', 'mistral']);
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

    it('LLM-7: keeps the program that the user chose, and the preferences as they are', async () => {
      const { llm, settings } = create().backend;
      const { preferences } = await settings.read();
      expect(await llm.choice()).toEqual({ provider: null, customCommand: null });
      await llm.choose('ollama');
      expect(await llm.choice()).toEqual({ provider: 'ollama', customCommand: null });
      expect((await settings.read()).preferences).toEqual(preferences);
      await settings.write({ ...preferences, theme: 'dark' });
      expect((await llm.choice()).provider).toBe('ollama');
    });

    it('LLM-8: changes the custom command only when the user accepts it', async () => {
      const { backend, cancelNextDialog } = create();
      const { llm } = backend;
      cancelNextDialog();
      expect(await llm.chooseCommand(['--quiet'])).toBeNull();
      expect(await llm.choice()).toEqual({ provider: null, customCommand: null });

      const customCommand = await llm.chooseCommand(['--quiet']);
      expect(customCommand?.arguments).toEqual(['--quiet']);
      expect(await llm.choice()).toEqual({ provider: 'custom', customCommand });
      expect(await llm.providers()).toContainEqual({ id: 'custom', available: true, service: null });
      expect(await refusal(llm.chooseCommand(['a'.repeat(5000)]))).toBe('invalidArgument');
    });

    /** What the page knows of a service. */
    const known = async ({ backend }: Harness, service: ProviderId) => (await backend.llm.providers()).find(({ id }) => id === service);

    it('LLM-9: keeps a key only when the user accepts it, and never gives it back', async () => {
      const harness = create();
      const { llm } = harness.backend;
      const nothing = { supported: true, hasKey: false, model: null, models: [] };
      expect((await known(harness, 'openai'))?.service).toEqual(nothing);
      for (const key of ['', 'deux mots ici', 'clé-de-Marie', 'sk-12345678\nx: y']) expect(await refusal(llm.saveKey('openai', key))).toBe('invalidArgument');
      expect(await refusal(llm.saveKey('claude', 'sk-12345678'))).toBe('invalidArgument');
      harness.cancelNextDialog();
      expect(await llm.saveKey('openai', 'sk-12345678')).toBe(false);
      expect((await known(harness, 'openai'))?.service).toEqual(nothing);

      expect(await llm.saveKey('openai', ' sk-12345678\n')).toBe(true);
      expect(await known(harness, 'openai')).toMatchObject({ available: false, service: { hasKey: true, model: null } });
      expect(JSON.stringify(await llm.providers())).not.toContain('sk-1234');
    });

    it('LLM-10: reviews with a model that the user chose, until its key is removed', async () => {
      const harness = create();
      const { llm } = harness.backend;
      const unavailable = async () => refusal(llm.run({ ...request, provider: 'mistral' }, () => {}));
      expect(await refusal(llm.readModels('mistral'))).toBe('llmUnavailable');
      expect(await refusal(llm.chooseModel('mistral', 'grand'))).toBe('llmUnavailable');
      await llm.saveKey('mistral', 'sk-12345678');
      expect(await unavailable()).toBe('llmUnavailable');

      const [model] = (await known(harness, 'mistral'))!.service!.models;
      expect(await refusal(llm.chooseModel('mistral', 'un autre'))).toBe('invalidArgument');
      await llm.chooseModel('mistral', model.id);
      await llm.readModels('mistral');
      expect(await known(harness, 'mistral')).toMatchObject({ available: true, service: { model: model.id } });
      expect((await llm.choice()).provider).toBe('mistral');

      await llm.removeKey('mistral');
      await llm.removeKey('mistral');
      expect((await known(harness, 'mistral'))?.service).toMatchObject({ hasKey: false, model: null, models: [] });
      expect((await llm.choice()).provider).toBeNull();
      expect(await unavailable()).toBe('llmUnavailable');
    });

    it('LLM-11: says why an online service does not answer', async () => {
      const harness = create();
      await harness.backend.llm.saveKey('anthropic', 'sk-12345678');
      const [model] = (await known(harness, 'anthropic'))!.service!.models;
      await harness.backend.llm.chooseModel('anthropic', model.id);
      const error: CommandError = { code: 'llmRefused', provider: 'anthropic', reason: 'credit', detail: 'No credit' };
      harness.scriptNextRun(error);
      const { events, ended } = await start(harness, { provider: 'anthropic' });
      await ended();
      expect(events.at(-1)).toEqual({ kind: 'failed', error });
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
      expect((await settings.read()).preferences).toEqual({ theme: 'system', textSize: 'normal', textFont: 'serif' });
      const chosen: Preferences = { theme: 'dark', textSize: 'large', textFont: 'typewriter' };
      await settings.write(chosen);
      expect((await settings.read()).preferences).toEqual(chosen);
    });
  });
};

const plugin = (id: string, state: 'ready' | 'off', extension: string): Plugin => ({
  id,
  version: '1.0.0',
  name: id,
  state: {
    kind: state,
    manifest: {
      ...{ id, version: '1.0.0', api: 1, app: '0.1.0', name: id, description: id, main: 'main.js', styles: [], files: {} },
      ...{ needs: [], views: [], panels: [], bar: [], settings: [], welcome: [], shortcuts: [], editorPanels: [] },
      textTypes: [{ name: id, extensions: [extension], label: id, newLabel: id, icon: 'doc', shortcuts: [] }],
    },
  },
});

const available = (id: string, version = '1.0.0', changes: Partial<AvailablePlugin> = {}): AvailablePlugin => ({
  ...{ id, version, name: id, description: id, size: 1000, needs: [], refusal: null },
  ...changes,
});

const statesOf = (plugins: Plugin[]) => plugins.map(({ id, version, state }) => [id, version, state.kind]);

export const describePlugins = (create: () => Harness) => {
  describe('plugins', () => {
    it('PLG-1: lists the plugins that are installed, those that are off or refused included', async () => {
      const { backend, setPlugins } = create();
      expect(await backend.plugins.list()).toEqual([]);
      const plugins: Plugin[] = [
        plugin('columns', 'ready', 'columns'),
        { id: 'forged', version: '1.0.0', name: null, state: { kind: 'refused', reason: { code: 'signature' } } },
        plugin('music', 'off', 'music'),
      ];
      setPlugins(plugins);
      expect(await backend.plugins.list()).toEqual(plugins);
    });

    it('PLG-2: takes the types of the plugins that are ready for those of the application', async () => {
      const { backend, openProject, setPlugins } = create();
      setPlugins([plugin('sampling', 'ready', 'sampling'), plugin('sleeping', 'off', 'sleeping')]);
      const { id } = await openProject('Roman', { 'a.sampling': 'a', 'a/b.md': 'b', 'c.sampling': 'c', 'c.md': 'c', 'c/d.md': 'd', 'e.sleeping': 'e' });
      const entries = await backend.documents.tree(id);
      expect(entries.map(entry => [entry.path, entry.kind === 'file' ? entry.type : null, !!entry.children])).toEqual([
        ['a.sampling', 'sampling', true],
        ['c.md', 'markdown', true],
        ['c.sampling', 'sampling', false],
        ['e.sleeping', null, false],
      ]);
      expect(await backend.documents.read(id, 'a.sampling')).toMatchObject({ type: 'sampling', text: 'a' });
      await backend.documents.create(id, 'f.sampling', '');
      expect(await refusal(backend.documents.read(id, 'e.sleeping'))).toBe('notEditable');
      setPlugins([]);
      expect(await refusal(backend.documents.read(id, 'a.sampling'))).toBe('notEditable');
    });

    it('PLG-3: says what the catalogue has, and installs nothing else', async () => {
      const { backend, setCatalogue } = create();
      expect(await backend.plugins.catalogue()).toEqual([]);
      const later = available('later', '2.0.0', { refusal: { code: 'application', version: '99.0.0' } });
      setCatalogue([available('columns'), later]);
      expect(await refusal(backend.plugins.install('columns', '1.0.0'))).toBe('invalidArgument');
      expect(await backend.plugins.catalogue()).toEqual([available('columns'), later]);
      expect(await refusal(backend.plugins.install('columns', '1.0.1'))).toBe('invalidArgument');
      expect(await refusal(backend.plugins.install('later', '2.0.0'))).toBe('pluginRefused');
      expect(await backend.plugins.list()).toEqual([]);
    });

    it('PLG-4: installs a plugin, on, then its newer versions, and never an older one', async () => {
      const { backend, setCatalogue } = create();
      const install = async (version: string) => {
        setCatalogue([available('columns', version)]);
        await backend.plugins.catalogue();
        return backend.plugins.install('columns', version);
      };
      const plugins = await install('1.9.0');
      expect(statesOf(plugins)).toEqual([['columns', '1.9.0', 'ready']]);
      expect(await backend.plugins.list()).toEqual(plugins);
      expect(statesOf(await install('1.10.0'))).toEqual([['columns', '1.10.0', 'ready']]);
      expect(await refusal(install('1.9.0'))).toBe('invalidArgument');
    });

    it('PLG-5: turns a plugin off and on, and an update leaves it so', async () => {
      const { backend, setPlugins, setCatalogue } = create();
      setPlugins([plugin('columns', 'ready', 'columns'), plugin('music', 'ready', 'music')]);
      expect(statesOf(await backend.plugins.switch('columns', false))).toEqual([
        ['columns', '1.0.0', 'off'],
        ['music', '1.0.0', 'ready'],
      ]);
      setCatalogue([available('columns', '1.1.0')]);
      await backend.plugins.catalogue();
      expect(statesOf(await backend.plugins.install('columns', '1.1.0'))[0]).toEqual(['columns', '1.1.0', 'off']);
      expect(statesOf(await backend.plugins.switch('columns', true))[0]).toEqual(['columns', '1.1.0', 'ready']);
      expect(await refusal(backend.plugins.switch('other', true))).toBe('invalidArgument');
    });

    it('PLG-6: removes a plugin, and no document', async () => {
      const { backend, openProject, setPlugins, readFile } = create();
      setPlugins([plugin('columns', 'ready', 'columns'), plugin('music', 'ready', 'music')]);
      const { id } = await openProject('Roman', { 'a.columns': 'a' });
      expect(statesOf(await backend.plugins.remove('columns'))).toEqual([['music', '1.0.0', 'ready']]);
      expect(readFile('a.columns')).toBeDefined();
      expect(await refusal(backend.documents.read(id, 'a.columns'))).toBe('notEditable');
      expect(await refusal(backend.plugins.remove('columns'))).toBe('invalidArgument');
    });

    it('PLG-7: changes nothing while an LLM works, since the page has to load again', async () => {
      const { backend, setPlugins, scriptNextRun } = create();
      setPlugins([plugin('columns', 'ready', 'columns')]);
      scriptNextRun('never');
      const run = await backend.llm.run({ provider: 'claude', action: { kind: 'clean' }, text: 'a', type: 'plain' }, () => undefined);
      expect(await refusal(backend.plugins.switch('columns', false))).toBe('llmBusy');
      await backend.llm.cancel(run);
      await vi.waitFor(async () => expect(statesOf(await backend.plugins.switch('columns', false))).toEqual([['columns', '1.0.0', 'off']]));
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
  describePairs(create);
  describeOrder(create);
  describeTags(create);
  describeLlm(create);
  describeGit(create);
  describeSettings(create);
  describePlugins(create);
  describeWindow(create);
};
