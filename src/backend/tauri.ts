import { Channel, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { Backend } from './backend';
import { toBackendError } from './errors';
import type { Commands, Events } from './generated';

/** The commands with their arguments as Tauri takes them: the events of a command go through a channel, in the argument `events`. */
type Arguments<Name extends keyof Commands> = Commands[Name]['arguments'] & ([Commands[Name]['events']] extends [never] ? unknown : { events: Channel<Commands[Name]['events']> });

const call = async <Name extends keyof Commands>(command: Name, args: Arguments<Name>): Promise<Commands[Name]['result']> => {
  try {
    return await invoke<Commands[Name]['result']>(command, args);
  } catch (reason) {
    throw toBackendError(reason);
  }
};

/** A command without a result. */
const run = async <Name extends keyof Commands>(command: Name, args: Arguments<Name>): Promise<void> => {
  await call(command, args);
};

const on = <Name extends keyof Events>(name: Name, listener: (payload: Events[Name]) => void) => listen<Events[Name]>(name, ({ payload }) => listener(payload));

/** The backend of the desktop application: the commands of src-tauri/src/commands.rs. */
export const createTauriBackend = (): Backend => ({
  projects: {
    open: () => call('project_open', {}),
    create: name => call('project_create', { name }),
    recent: () => call('project_recent', {}),
    reopen: project => call('project_reopen', { project }),
    close: project => run('project_close', { project }),
    onChange: listener => on('project-changed', listener),
  },
  documents: {
    tree: project => call('tree_read', { project }),
    createFolder: (project, path) => run('folder_create', { project, path }),
    move: (project, from, to, beside) => run('entry_move', { project, from, to, beside: beside ?? null }),
    trash: (project, path) => run('entry_trash', { project, path }),
    read: (project, path) => call('document_read', { project, path }),
    write: (project, path, text, base) => call('document_write', { project, path, text, base }),
    create: (project, path, text) => call('document_create', { project, path, text }),
  },
  tags: {
    list: project => call('tag_list', { project }),
    create: (project, name, color) => call('tag_create', { project, name, color }),
    update: (project, tag) => run('tag_update', { project, tag }),
    delete: (project, tag) => run('tag_delete', { project, tag }),
    assign: (project, path, tags) => run('tag_assign', { project, path, tags }),
  },
  llm: {
    providers: () => call('llm_providers', {}),
    run: (request, onEvent) => call('llm_run', { request, events: new Channel(onEvent) }),
    cancel: id => run('llm_cancel', { run: id }),
    choice: () => call('llm_choice', {}),
    choose: provider => run('llm_choose', { provider }),
    chooseCommand: args => call('llm_choose_command', { arguments: args }),
    saveKey: (provider, key) => call('llm_save_key', { provider, key }),
    removeKey: provider => run('llm_remove_key', { provider }),
    readModels: provider => run('llm_read_models', { provider }),
    chooseModel: (provider, model) => run('llm_choose_model', { provider, model }),
  },
  git: {
    status: project => call('git_status', { project }),
    link: (project, repository) => call('git_link', { project, repository }),
    clone: (repository, onProgress) => call('git_clone', { repository, events: new Channel(onProgress) }),
    sync: (project, onProgress) => call('git_sync', { project, events: new Channel(onProgress) }),
    resolve: (project, path, keep) => call('git_resolve', { project, path, keep }),
    otherVersion: (project, path) => call('git_other_version', { project, path }),
  },
  settings: {
    read: () => call('settings_read', {}),
    write: preferences => run('settings_write', { preferences }),
  },
  plugins: {
    list: () => call('plugin_list', {}),
    catalogue: () => call('plugin_catalogue', {}),
    install: (id, version) => call('plugin_install', { id, version }),
    switch: (id, on) => call('plugin_switch', { id, on }),
    remove: id => call('plugin_remove', { id }),
  },
  window: {
    onCloseRequest: listener => on('close-requested', () => listener()),
    close: saved => run('window_close', { saved }),
  },
});
