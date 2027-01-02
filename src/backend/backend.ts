import type {
  AvailablePlugin,
  Beside,
  ConflictSide,
  CustomCommand,
  DocumentContent,
  Entry,
  EntryPath,
  GitStatus,
  LlmChoice,
  OtherVersion,
  Plugin,
  Preferences,
  Project,
  ProjectChange,
  ProjectId,
  ProjectTags,
  Provider,
  ProviderId,
  Repository,
  Revision,
  RunEvent,
  RunId,
  RunRequest,
  Settings,
  SyncProgress,
  Tag,
  TagColor,
  TagId,
} from './generated';

/**
 * What the interface asks to the rest of the application. docs/contracts.md has the rules that every implementation follows, and
 * `Commands` (generated.ts) says what each method does: they have the same names. A method that fails rejects with a `BackendError`.
 */
export interface Backend {
  readonly projects: Projects;
  readonly documents: Documents;
  readonly tags: Tags;
  readonly llm: Llm;
  readonly git: Git;
  readonly settings: AppSettings;
  readonly plugins: Plugins;
  readonly window: AppWindow;
}

export interface Projects {
  open(): Promise<Project | null>;
  create(name: EntryPath): Promise<Project | null>;
  recent(): Promise<Project[]>;
  reopen(project: ProjectId): Promise<Project>;
  close(project: ProjectId): Promise<void>;
  /** Calls the listener when something changes in the open project by another hand. Gives the function that stops it. */
  onChange(listener: (change: ProjectChange) => void): Promise<() => void>;
}

export interface Documents {
  tree(project: ProjectId): Promise<Entry[]>;
  createFolder(project: ProjectId, path: EntryPath): Promise<void>;
  move(project: ProjectId, from: EntryPath, to: EntryPath, beside?: Beside): Promise<void>;
  trash(project: ProjectId, path: EntryPath): Promise<void>;
  read(project: ProjectId, path: EntryPath): Promise<DocumentContent>;
  write(project: ProjectId, path: EntryPath, text: string, base: Revision): Promise<Revision>;
  create(project: ProjectId, path: EntryPath, text: string): Promise<Revision>;
}

export interface Tags {
  list(project: ProjectId): Promise<ProjectTags>;
  create(project: ProjectId, name: string, color: TagColor): Promise<Tag>;
  update(project: ProjectId, tag: Tag): Promise<void>;
  delete(project: ProjectId, tag: TagId): Promise<void>;
  assign(project: ProjectId, path: EntryPath, tags: TagId[]): Promise<void>;
}

export interface Llm {
  providers(): Promise<Provider[]>;
  run(request: RunRequest, onEvent: (event: RunEvent) => void): Promise<RunId>;
  cancel(run: RunId): Promise<void>;
  choice(): Promise<LlmChoice>;
  choose(provider: ProviderId): Promise<void>;
  chooseCommand(arguments_: string[]): Promise<CustomCommand | null>;
  saveKey(service: ProviderId, key: string): Promise<boolean>;
  removeKey(service: ProviderId): Promise<void>;
  readModels(service: ProviderId): Promise<void>;
  chooseModel(service: ProviderId, model: string): Promise<void>;
}

export interface Git {
  status(project: ProjectId): Promise<GitStatus>;
  link(project: ProjectId, repository: Repository): Promise<boolean>;
  clone(repository: Repository, onProgress: (progress: SyncProgress) => void): Promise<Project | null>;
  sync(project: ProjectId, onProgress: (progress: SyncProgress) => void): Promise<GitStatus>;
  resolve(project: ProjectId, path: EntryPath, keep: ConflictSide): Promise<GitStatus>;
  otherVersion(project: ProjectId, path: EntryPath): Promise<OtherVersion>;
}

export interface AppSettings {
  read(): Promise<Settings>;
  write(preferences: Preferences): Promise<void>;
}

/** The page loads again after a change: a module that it has loaded stays there. */
export interface Plugins {
  list(): Promise<Plugin[]>;
  catalogue(): Promise<AvailablePlugin[]>;
  install(id: string, version: string): Promise<Plugin[]>;
  switch(id: string, on: boolean): Promise<Plugin[]>;
  remove(id: string): Promise<Plugin[]>;
}

export interface AppWindow {
  /** Calls the listener when the user closes the window: it saves everything, then calls `close`. Gives the function that stops it. */
  onCloseRequest(listener: () => void): Promise<() => void>;
  /** Answers a request to close: whether everything is saved. Else, the user chooses. */
  close(saved: boolean): Promise<void>;
}
