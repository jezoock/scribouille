import type { Backend } from '../backend';
import { setPluginTypes } from '../../document-types';
import type { AvailablePlugin, CommandError, ConflictKind, Plugin } from '../generated';
import type { Content } from './disk';
import { simulateDocuments } from './documents';
import { simulateGit } from './git';
import { simulateLlm } from './llm';
import { simulatePlugins } from './plugins';
import { simulateProjects } from './projects';
import { sampleFiles } from './sample';
import { simulateSettings } from './settings';
import { State, fail, type Folder, type RunScript } from './state';
import { simulateTags } from './tags';
import { simulateWindow } from './window';

/** What the user, the system and other applications do, that a test decides. The paths are those of the open project. */
export interface Controls {
  /** The user chooses this folder, with these files, in the next dialog of `projects.open`. By default: the sample project. */
  chooseFolder(name: string, files: Record<string, Content>): void;
  /** The user gives up in the next native dialog. By default, the user accepts. */
  cancelNextDialog(): void;
  readFile(path: string): Uint8Array | undefined;
  /** Another application writes a file. */
  writeFile(path: string, content: Content): void;
  /** Another application removes a file or a folder. */
  removeEntry(path: string): void;
  /** The user closes the window. */
  requestClose(): void;
  isWindowClosed(): boolean;
  /** The next command fails. */
  failNext(error: CommandError): void;
  /** What the next run of an LLM does. */
  scriptNextRun(script: RunScript): void;
  /** The next check of a key waits until the function given back is called. */
  holdNextCheck(): () => void;
  /** The system has no keychain. */
  removeKeychain(): void;
  /** The next synchronisation ends with these documents in conflict. By default, both sides changed them. `theirs`: the other
   * version of each, when a test needs one of its own. */
  conflictNextSync(paths: string[], kind?: ConflictKind, theirs?: Record<string, Content>): void;
  /** The next synchronisation or clone stops after its first step, until the function given back is called. */
  holdNextSync(): () => void;
  /** The next synchronisation that ends without a conflict brings these files. */
  receiveNextSync(files: Record<string, Content>): void;
  /** The plugins that the application found when it started. Their files are not there: none can run. */
  setPlugins(plugins: Plugin[]): void;
  /** What the catalogue has. By default, nothing is published yet. */
  setCatalogue(plugins: AvailablePlugin[]): void;
}

export interface Simulation extends Backend {
  readonly controls: Controls;
}

/**
 * A backend in memory, with a sample project that was open last. For `npm start` and the tests, never in the desktop application.
 * `pace`: the time between two pieces of the answer of an LLM, in milliseconds.
 */
export const createSimulation = ({ pace = 60 } = {}): Simulation => {
  const state = new State(pace);
  const sample = state.addFolder('Le dernier train', sampleFiles);
  state.recent = [sample];
  state.last = sample;

  const setPlugins = (plugins: Plugin[]) => {
    state.plugins = plugins;
    setPluginTypes(plugins);
  };
  setPlugins([]);

  const opened = (): Folder => state.opened ?? fail({ code: 'projectNotOpen' });

  return {
    projects: simulateProjects(state),
    documents: simulateDocuments(state),
    tags: simulateTags(state),
    llm: simulateLlm(state),
    git: simulateGit(state),
    settings: simulateSettings(state),
    plugins: simulatePlugins(state),
    window: simulateWindow(state),
    controls: {
      chooseFolder: (name, files) => void (state.nextFolder = state.addFolder(name, files)),
      cancelNextDialog: () => void (state.nextDialogCancelled = true),
      readFile: path => opened().disk.read(path),
      writeFile: (path, content) => {
        opened().disk.write(path, content);
        state.changed([path]);
      },
      removeEntry: path => {
        opened().disk.remove(path);
        state.changed([path]);
      },
      requestClose: () => {
        state.window.closing = true;
        state.window.listeners.forEach(listener => listener());
      },
      isWindowClosed: () => state.window.closed,
      failNext: error => void (state.nextError = error),
      scriptNextRun: script => void (state.nextRun = script),
      conflictNextSync: (paths, kind = 'bothChanged', theirs = {}) => {
        state.nextConflicts = paths.map(path => ({ path, kind }));
        state.nextTheirs = new Map(Object.entries(theirs));
      },
      holdNextCheck: () => {
        let release = () => {};
        state.nextCheck = new Promise(resolve => (release = resolve));
        return release;
      },
      removeKeychain: () => void (state.hasKeychain = false),
      holdNextSync: () => {
        let release = () => {};
        state.nextHold = new Promise(resolve => (release = resolve));
        return release;
      },
      receiveNextSync: files => void (state.nextFiles = files),
      setPlugins,
      setCatalogue: plugins => void (state.catalogue = plugins),
    },
  };
};
