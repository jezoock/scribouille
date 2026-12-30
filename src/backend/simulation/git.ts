import type { Git } from '../backend';
import type { GitStatus, SyncProgress, SyncStep } from '../generated';
import { decode, typeOf } from './documents';
import type { Content } from './disk';
import { isEntryPath } from './paths';
import { fail, projectFile, type Folder, type State } from './state';

const isRepository = (text: string) => /^[a-z\d][a-z\d-]{0,38}\/[\w.-]{1,100}$/i.test(text) && !/\/\.{1,2}$/.test(text);

/** The version of the other side of a document in conflict, when a test gives none. */
const theirVersion = 'La version de l’autre ordinateur.\n';

/** The dates of the two versions, in seconds since 1970: 2 and 3 March 2026. */
const changedHere = 1_772_445_600;
const changedThere = 1_772_532_000;

const textOf = (path: string, content: Content): string | null => {
  if (!typeOf(path)) return null;
  if (typeof content === 'string') return content;
  try {
    return decode(path, content).text;
  } catch {
    return null;
  }
};

/** What a synchronisation sends: the files that the page shows, and `project.json`. */
const filesOf = ({ disk }: Folder) =>
  new Map(
    disk
      .paths()
      .filter(path => path === projectFile || isEntryPath(path))
      .flatMap(path => [[path, disk.read(path)] as const])
      .filter((file): file is [string, Uint8Array] => file[1] !== undefined),
  );

const statusOf = (folder: Folder): GitStatus => {
  if (!folder.git) return { kind: 'none' };
  const { remote, synced, conflicts, merging } = folder.git;
  const files = filesOf(folder);
  const changes = [...new Set([...files.keys(), ...synced.keys()])].filter(path => files.get(path)?.join() !== synced.get(path)?.join()).length;
  return { kind: 'repository', remote, changes, ahead: merging ? 1 : 0, behind: merging ? 1 : 0, conflicts };
};

export const simulateGit = (state: State): Git => {
  /** Waits when a test holds the next synchronisation or clone, and says how far it went. */
  const hold = async (step: SyncStep, onProgress: (progress: SyncProgress) => void) => {
    const held = state.nextHold;
    state.nextHold = undefined;
    if (!held) return;
    onProgress({ step, percent: 40 });
    await held;
  };

  const checkRepository = (repository: string) => {
    if (!isRepository(repository)) fail({ code: 'invalidArgument', name: 'repository' });
  };

  const startIn = async (project: string, ...paths: string[]) => {
    const folder = await state.startIn(project, ...paths);
    // The repository of a worktree is in another folder.
    if (folder.disk.read('.git')) fail({ code: 'gitUnsupported', reason: 'elsewhere' });
    return folder;
  };

  /** One thing at a time. */
  const alone = async <Result>(run: () => Promise<Result>): Promise<Result> => {
    if (state.busy.git) return fail({ code: 'gitBusy' });
    state.busy.git = true;
    try {
      return await run();
    } finally {
      state.busy.git = false;
    }
  };

  return {
    async status(project) {
      return statusOf(await startIn(project));
    },
    link: (project, repository) =>
      alone(async () => {
        const folder = await startIn(project);
        checkRepository(repository);
        const remote = `github.com/${repository}`;
        if (folder.git?.remote === remote) return true;
        if (!state.acceptsDialog()) return false;
        folder.git = { remote, synced: new Map(), conflicts: [], theirs: new Map() };
        return true;
      }),
    clone: (repository, onProgress) =>
      alone(async () => {
        await state.start();
        checkRepository(repository);
        const name = repository.split('/')[1];
        if (!state.acceptsDialog()) return null;
        if (state.folders.some(({ project }) => project.name === name)) fail({ code: 'alreadyExists', path: name });
        onProgress({ step: 'clone', percent: null });
        await hold('clone', onProgress);
        onProgress({ step: 'clone', percent: 100 });
        const folder = state.addFolder(name, { 'README.md': `# ${repository}\n` });
        folder.git = { remote: `github.com/${repository}`, synced: filesOf(folder), conflicts: [], theirs: new Map() };
        return state.open(folder);
      }),
    sync: (project, onProgress) =>
      alone(async () => {
        const folder = await startIn(project);
        const { git, disk } = folder;
        if (!git) return fail({ code: 'gitNotLinked' });
        for (const step of ['commit', 'pull'] as const) onProgress({ step, percent: null });
        await hold('pull', onProgress);
        // The project was closed meanwhile (GIT-7).
        if (state.opened !== folder) return fail({ code: 'projectNotOpen' });
        git.synced = filesOf(folder);
        if (state.nextConflicts.length) {
          git.conflicts = state.nextConflicts;
          git.theirs = state.nextTheirs;
          state.nextConflicts = [];
          state.nextTheirs = new Map();
        }
        git.merging = git.conflicts.length > 0;
        if (git.merging) return statusOf(folder);

        const received = Object.entries(state.nextFiles);
        state.nextFiles = {};
        received.forEach(([path, content]) => disk.write(path, content));
        if (received.length) state.changed(received.map(([path]) => path));
        onProgress({ step: 'push', percent: null });
        git.synced = filesOf(folder);
        return statusOf(folder);
      }),
    resolve: (project, path, keep) =>
      alone(async () => {
        const folder = await startIn(project, path);
        const { git, disk } = folder;
        if (!git) return fail({ code: 'gitNotLinked' });
        const conflict = git.conflicts.find(other => other.path === path) ?? fail({ code: 'notFound', path });
        git.conflicts = git.conflicts.filter(other => other !== conflict);
        if (keep === 'theirs') {
          if (conflict.kind === 'removedThere') disk.remove(path);
          else disk.write(path, git.theirs.get(path) ?? theirVersion);
          state.changed([path]);
        }
        return statusOf(folder);
      }),
    async otherVersion(project, path) {
      const folder = await startIn(project, path);
      const { git } = folder;
      if (!git) return fail({ code: 'gitNotLinked' });
      const { kind } = git.conflicts.find(other => other.path === path) ?? fail({ code: 'notFound', path });
      return {
        text: kind === 'removedThere' ? null : textOf(path, git.theirs.get(path) ?? theirVersion),
        changedHere: kind === 'removedHere' ? null : changedHere,
        changedThere,
      };
    },
  };
};
