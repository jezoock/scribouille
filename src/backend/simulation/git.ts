import type { Git } from '../backend';
import type { GitStatus } from '../generated';
import { fail, type Folder, type State } from './state';

const isRepository = (text: string) => /^[a-z\d][a-z\d-]{0,38}\/[\w.-]{1,100}$/i.test(text) && !/\/\.{1,2}$/.test(text);

const filesOf = ({ disk }: Folder) =>
  new Map(
    disk
      .paths()
      .flatMap(path => [[path, disk.read(path)] as const])
      .filter((file): file is [string, Uint8Array] => file[1] !== undefined),
  );

const statusOf = (folder: Folder): GitStatus => {
  if (!folder.git) return { kind: 'none' };
  const { remote, synced, conflicts } = folder.git;
  const files = filesOf(folder);
  const changes = [...new Set([...files.keys(), ...synced.keys()])].filter(path => files.get(path)?.join() !== synced.get(path)?.join()).length;
  return { kind: 'repository', remote, changes, ahead: 0, behind: 0, conflicts };
};

/** A first version, enough for the states of the interface: T13 may refine it. */
export const simulateGit = (state: State): Git => {
  const checkRepository = (repository: string) => {
    if (!isRepository(repository)) fail({ code: 'invalidArgument', name: 'repository' });
  };

  return {
    async status(project) {
      return statusOf(await state.startIn(project));
    },
    async link(project, repository) {
      const folder = await state.startIn(project);
      checkRepository(repository);
      if (!state.acceptsDialog()) return false;
      folder.git = { remote: `github.com/${repository}`, synced: new Map(), conflicts: [] };
      return true;
    },
    async clone(repository, onProgress) {
      await state.start();
      checkRepository(repository);
      if (!state.acceptsDialog()) return null;
      onProgress({ step: 'clone', percent: 100 });
      const folder = state.addFolder(repository.split('/')[1], { 'README.md': `# ${repository}\n` });
      folder.git = { remote: `github.com/${repository}`, synced: filesOf(folder), conflicts: [] };
      return state.open(folder);
    },
    async sync(project, onProgress) {
      const folder = await state.startIn(project);
      if (!folder.git) return fail({ code: 'gitNotLinked' });
      for (const step of ['commit', 'pull', 'push'] as const) onProgress({ step, percent: null });
      folder.git.synced = filesOf(folder);
      folder.git.conflicts = state.nextConflicts;
      state.nextConflicts = [];
      return statusOf(folder);
    },
    async resolve(project, path) {
      const folder = await state.startIn(project, path);
      if (!folder.git) return fail({ code: 'gitNotLinked' });
      if (!folder.git.conflicts.includes(path)) fail({ code: 'notFound', path });
      folder.git.conflicts = folder.git.conflicts.filter(other => other !== path);
      return statusOf(folder);
    },
  };
};
