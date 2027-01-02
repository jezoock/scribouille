import { BackendError } from '../errors';
import type { AvailablePlugin, CommandError, Conflict, LlmChoice, Plugin, Preferences, Project, ProjectChange, ProviderId, ServiceState } from '../generated';
import { Disk, type Content } from './disk';
import { isEntryPath } from './paths';
import { defaultPreferences } from '../../preferences';

/** A folder of the simulated computer. */
export interface Folder {
  readonly project: Project;
  readonly disk: Disk;
  /** The repository it is linked to, with the files as of the last synchronisation. `merging`: one is not finished. */
  git?: { remote: string; synced: Map<string, Uint8Array>; conflicts: Conflict[]; theirs: Map<string, Content>; merging?: boolean };
}

/** What the next run of an LLM does. By default, it answers. */
export interface RunScript {
  /** Fails with this error after the first piece of the answer. */
  error?: CommandError;
  /** Never ends by itself, after the first piece of the answer: to test the wait and `cancel`. */
  endless?: boolean;
  /** Waits for this after the first piece of the answer. */
  until?: Promise<void>;
  /** The answer, when a test needs one of its own. */
  answer?: string;
}

export const fail = (details: CommandError): never => {
  throw new BackendError(details);
};

/** What the domains of the simulation share. */
export class State {
  readonly listeners = new Set<(change: ProjectChange) => void>();
  readonly folders: Folder[] = [];
  /** The last one first. */
  recent: Folder[] = [];
  opened?: Folder;
  /** The one to open again: null in the settings when the user closed it. */
  last?: Folder;
  preferences: Preferences = defaultPreferences;
  choice: LlmChoice = { provider: null, customCommand: null };
  /** The online services that have a key. */
  services: Partial<Record<ProviderId, ServiceState>> = {};
  /** Whether the system can keep a key. */
  hasKeychain = true;
  plugins: Plugin[] = [];
  /** What the catalogue has, and what the page got of it. */
  catalogue: AvailablePlugin[] = [];
  /** A run of an LLM, a synchronisation: a change of the plugins would end them. */
  busy: { llm?: boolean; git?: boolean } = {};

  /** `closing`: the user closes it, and the page has not answered yet. */
  readonly window = { listeners: new Set<() => void>(), closing: false, closed: false };

  nextFolder?: Folder;
  nextDialogCancelled = false;
  nextError?: CommandError;
  nextRun: RunScript = {};
  /** What the next check of a key waits for. */
  nextCheck?: Promise<void>;
  nextConflicts: Conflict[] = [];
  /** The versions of the other side of these conflicts, when a test gives some. */
  nextTheirs = new Map<string, Content>();
  /** What the next synchronisation or clone waits for, after its first step. */
  nextHold?: Promise<void>;
  /** What the next synchronisation brings. */
  nextFiles: Record<string, Content> = {};

  constructor(readonly pace: number) {}

  /** What every command does first: it answers later, as the real ones, and fails when a test asked for it. */
  async start() {
    await Promise.resolve();
    const error = this.nextError;
    this.nextError = undefined;
    if (error) fail(error);
  }

  /** The start of a command on the open project, with the paths it gets. */
  async startIn(project: string, ...paths: string[]): Promise<Folder> {
    await this.start();
    const refused = paths.find(path => !isEntryPath(path));
    if (refused !== undefined) fail({ code: 'invalidPath', path: refused });
    return this.opened?.project.id === project ? this.opened : fail({ code: 'projectNotOpen' });
  }

  /** Whether the user accepts the next native dialog. */
  acceptsDialog() {
    const cancelled = this.nextDialogCancelled;
    this.nextDialogCancelled = false;
    return !cancelled;
  }

  addFolder(name: string, files: Record<string, Content>): Folder {
    const folder = { project: { id: `project-${this.folders.length + 1}`, name, location: `~/Documents/${name}` }, disk: new Disk(files) };
    this.folders.push(folder);
    return folder;
  }

  open(folder: Folder): Project {
    this.opened = this.last = folder;
    this.recent = [folder, ...this.recent.filter(other => other !== folder)];
    return folder.project;
  }

  changed(paths: string[]) {
    if (!this.opened) return;
    const change = { project: this.opened.project.id, paths: paths.filter(isEntryPath), tags: paths.includes(projectFile) };
    this.listeners.forEach(listener => listener(change));
  }
}

export const projectFile = '.scribouille/project.json';
