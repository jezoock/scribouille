// Every command the page can call: the contract with the interface, described in docs/contracts.md.
//
// `domain::function as command_name(argument: Type; events: Type) -> Result;` is a command that runs `domain::function`, and
// sends its `events`, if any, while it runs. `src/ipc.rs` makes the commands, `build.rs` their permissions, and `cargo test` their
// types in TypeScript (`src/backend/generated.ts`). A new command also needs its permission in `capabilities/default.json`.
//
// Names of arguments are single words: they are the same in TypeScript.
commands! {
    /// Asks the user for a folder and opens it. Null when the user gives up. Writes nothing in the folder.
    projects::open as project_open() -> Option<Project>;
    /// Asks the user where to create a folder of this name (a path of one segment), creates it and opens it. Null when the user
    /// gives up.
    projects::create as project_create(name: EntryPath) -> Option<Project>;
    /// The projects opened before, the last one first.
    projects::recent as project_recent() -> Vec<Project>;
    /// Opens one of the recent projects.
    projects::reopen as project_reopen(project: ProjectId) -> Project;
    /// Closes the project, which is then no longer the last one of the settings.
    projects::close as project_close(project: ProjectId) -> ();

    /// The folders and files of the project, in the order of the project (ORD-1). A document and the folder of the same name are one
    /// entry (PAR-1).
    documents::tree as tree_read(project: ProjectId) -> Vec<Entry>;
    /// Creates an empty folder. Its parent exists, or is the folder of a document, which is then created too.
    documents::create_folder as folder_create(project: ProjectId, path: EntryPath) -> ();
    /// Renames or moves a document or a folder, with the other part of a pair, and never replaces another one. The tags follow: see
    /// `ProjectTags`. `beside` also gives its place in the order; with the same path twice, it changes nothing else.
    documents::rename as entry_move(project: ProjectId, from: EntryPath, to: EntryPath, beside: Option<Beside>) -> ();
    /// Sends a document or a folder, with the other part of a pair, to the trash of the system. Never deletes it for good.
    documents::trash as entry_trash(project: ProjectId, path: EntryPath) -> ();
    /// Reads a document.
    documents::read as document_read(project: ProjectId, path: EntryPath) -> DocumentContent;
    /// Writes a document that has not changed on the disk since the revision `base`: else, it is a `conflict` and nothing is
    /// written. Gives the new revision.
    documents::write as document_write(project: ProjectId, path: EntryPath, text: String, base: Revision) -> Revision;
    /// Creates a document, and never replaces another one. Its parent exists, or is the folder of a document, which is then created
    /// too. With the name of a folder, it becomes its text.
    documents::create as document_create(project: ProjectId, path: EntryPath, text: String) -> Revision;

    /// The tags of the project and the entries that have them.
    tags::list as tag_list(project: ProjectId) -> ProjectTags;
    /// Defines a tag, whose name no other tag has.
    tags::create as tag_create(project: ProjectId, name: String, color: TagColor) -> Tag;
    /// Changes the name and the color of a tag.
    tags::update as tag_update(project: ProjectId, tag: Tag) -> ();
    /// Deletes a tag, and takes it off every entry.
    tags::delete as tag_delete(project: ProjectId, tag: TagId) -> ();
    /// Replaces the tags of a document or of a folder.
    tags::assign as tag_assign(project: ProjectId, path: EntryPath, tags: Vec<TagId>) -> ();

    /// Every LLM the application knows, and whether it can run.
    llm::providers as llm_providers() -> Vec<Provider>;
    /// Starts a run, one at a time. The events may start before the command returns; the last one is not `output`.
    llm::run as llm_run(request: RunRequest; events: RunEvent) -> RunId;
    /// Stops a run, which ends with `cancelled`. Nothing happens when it has already ended.
    llm::cancel as llm_cancel(run: RunId) -> ();
    /// The LLM to use, and the custom command.
    llm::choice as llm_choice() -> Choice;
    /// Changes the LLM to use.
    llm::choose as llm_choose(provider: ProviderId) -> ();
    /// Asks the user for a program, then shows it with these arguments for a native confirmation, and makes it the custom
    /// command and the LLM to use. Null when the user gives up, or when another call is asking.
    llm::choose_command as llm_choose_command(arguments: Vec<String>) -> Option<CustomCommand>;
    /// Keeps the key of an online service in the keychain of the system, after a native confirmation and once the service has given the
    /// models that it can use. False when the user refuses, or when another call is asking. No command gives a key back.
    llm::save_key as llm_save_key(provider: ProviderId, key: String) -> bool;
    /// Removes the key of a service, and what was chosen with it.
    llm::remove_key as llm_remove_key(provider: ProviderId) -> ();
    /// Asks the service for its models again. The one that was chosen stays when it is still there.
    llm::read_models as llm_read_models(provider: ProviderId) -> ();
    /// Chooses a model of the list, and its service as the LLM to use.
    llm::choose_model as llm_choose_model(provider: ProviderId, model: String) -> ();

    /// The state of the repository of the project, without a network request.
    git::status as git_status(project: ProjectId) -> GitStatus;
    /// Links the project to a repository of GitHub, after a native confirmation. False when the user refuses.
    git::link as git_link(project: ProjectId, repository: Repository) -> bool;
    /// Asks the user for a folder, clones a repository of GitHub in it and opens the project. Null when the user gives up.
    git::clone as git_clone(repository: Repository; events: SyncProgress) -> Option<Project>;
    /// Commits, pulls and pushes. Gives the state it ends with, conflicts included.
    git::sync as git_sync(project: ProjectId; events: SyncProgress) -> GitStatus;
    /// Ends the conflict of a document by keeping one of its two versions.
    git::resolve as git_resolve(project: ProjectId, path: EntryPath, keep: ConflictSide) -> GitStatus;
    /// The version of the other side of a document in conflict, to show it before the user chooses.
    git::other_version as git_other_version(project: ProjectId, path: EntryPath) -> OtherVersion;

    /// The settings of the application.
    settings::read as settings_read() -> Settings;
    /// Replaces the settings the page may change.
    settings::write as settings_write(preferences: Preferences) -> ();

    /// The plugins that are installed, by id, those that are off or refused included.
    plugins::list as plugin_list() -> Vec<Plugin>;
    /// Asks GitHub for the plugins that can be installed. None when nothing is published yet, or when the application has no key to
    /// check them with: it then asks nothing.
    plugins::catalogue as plugin_catalogue() -> Vec<AvailablePlugin>;
    /// Downloads a plugin of the catalogue that was read last, checks it, and puts it in the place of its older version. A new one is
    /// on. Gives the new list, as the commands below: the page then has to load again.
    plugins::install as plugin_install(id: String, version: String) -> Vec<Plugin>;
    /// Turns a plugin on or off.
    plugins::switch as plugin_switch(id: String, on: bool) -> Vec<Plugin>;
    /// Removes a plugin. No document is touched, and what it kept in the page stays.
    plugins::remove as plugin_remove(id: String) -> Vec<Plugin>;

    /// Answers `close-requested`, once the texts are saved: the window closes, or asks the user when one could not be. Nothing
    /// happens when the user is not closing the window.
    closing::answer as window_close(saved: bool) -> ();
}
