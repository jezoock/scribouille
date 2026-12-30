// What the welcome screen and the chooser of the projects share: the list, how a project is opened, and the name of a new one.
import { FunctionalComponent, h } from '@stencil/core';
import type { Backend } from '../backend/backend';
import type { Project } from '../backend/generated';
import { fr as texts } from '../i18n/fr';
import type { ErrorDetail } from '../zones';

/** A way to a project that the user takes. */
export type ProjectChoice = { kind: 'open' } | { kind: 'create'; name: string } | { kind: 'reopen'; project: Project };

/** The project that the choice opens: null when the user gives up in the dialog of the system. */
export const enterProject = ({ projects }: Backend, choice: ProjectChoice): Promise<Project | null> =>
  choice.kind === 'open' ? projects.open() : choice.kind === 'create' ? projects.create(choice.name) : projects.reopen(choice.project.id);

/** What is said before the error when it fails. */
export const failedContext = (choice: ProjectChoice) => (choice.kind === 'reopen' ? texts.reopenFailed(choice.project.name) : undefined);

/** The recent projects, the last one first; none when they cannot be read. */
export const recentProjects = (backend: Backend, failed: (detail: ErrorDetail) => void): Promise<Project[]> =>
  backend.projects.recent().catch(reason => {
    failed({ reason, context: texts.recentUnread });
    return [];
  });

/** The name of a new project, then its button. The children go before the button. */
export const NewProject: FunctionalComponent<{ class: string; onCreate: (name: string) => void }> = ({ class: className, onCreate }, children) => {
  const submit = (event: Event) => {
    event.preventDefault();
    const input = (event.currentTarget as Element).closest('form')!.querySelector('input')!;
    const name = input.value.trim();
    if (name) return onCreate(name);
    input.setCustomValidity?.(texts.projectNameMissing);
    input.reportValidity?.();
  };
  return (
    <form class={className} onSubmit={submit} noValidate>
      <ds-field label={texts.newProject} hint={texts.newProjectHint}>
        <input type="text" name="name" autocomplete="off" spellcheck="false" onInput={(event: Event) => (event.target as HTMLInputElement).setCustomValidity?.('')} />
      </ds-field>
      {children}
      <ds-trigger type="button" mods="stl-2" onClick={submit}>
        {texts.createProject}
      </ds-trigger>
    </form>
  );
};
