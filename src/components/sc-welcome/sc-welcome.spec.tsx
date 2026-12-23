import { h, render } from '@stencil/vitest';
import { describe, expect, it, vi } from 'vitest';
import { createSimulation, type Simulation } from '../../backend/simulation/simulation';
import { fr as texts } from '../../i18n/fr';
import './sc-welcome';

const mount = async (backend: Simulation = createSimulation()) => {
  const opened = vi.fn();
  const failed = vi.fn();
  const { root, waitForChanges } = await render(
    <sc-welcome backend={backend} onScProjectOpen={(event: CustomEvent) => opened(event.detail)} onScError={(event: CustomEvent) => failed(event.detail)}></sc-welcome>,
  );
  const open = root.querySelector<HTMLElement>('.sc-welcome__body > ds-trigger')!;
  const create = root.querySelector<HTMLElement>('.sc-welcome__create ds-trigger')!;
  const input = root.querySelector('input')!;
  const type = (value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  const settle = async () => {
    await new Promise(resolve => setTimeout(resolve));
    await waitForChanges();
  };
  const click = async (element: HTMLElement) => {
    element.click();
    await settle();
  };
  return { root, backend, open, create, type, click, settle, opened, failed };
};

describe('sc-welcome', () => {
  it('lists the recent projects, and opens the one the user takes', async () => {
    const { root, click, opened } = await mount();
    const projects = Array.from(root.querySelectorAll<HTMLElement>('.sc-welcome__project'));
    expect(projects.map(project => project.textContent)).toEqual(['Le dernier train~/Documents/Le dernier train']);
    await click(projects[0]);
    expect(opened).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Le dernier train' }));
  });

  it('opens the folder the user chooses, and does nothing when the user gives up', async () => {
    const { backend, open, click, opened, failed } = await mount();
    backend.controls.cancelNextDialog();
    await click(open);
    expect(opened).not.toHaveBeenCalled();
    backend.controls.chooseFolder('Roman', {});
    await click(open);
    expect(opened).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Roman' }));
    expect(failed).not.toHaveBeenCalled();
  });

  it('offers to get a project from GitHub, in a dialog that gives the keyboard back', async () => {
    const { root, click } = await mount();
    const offer = root.querySelector<HTMLElement>('[data-action="clone"]')!;
    expect(offer.textContent).toBe(texts.github.cloneOffer);
    expect(root.querySelector('sc-github-clone')).toBeNull();
    await click(offer);
    const dialog = root.querySelector('sc-github-clone')!;
    dialog.dispatchEvent(new CustomEvent('scClose'));
    await click(root.querySelector<HTMLElement>('h1')!);
    expect(root.querySelector('sc-github-clone')).toBeNull();
  });

  it('creates a project with the name, without its spaces', async () => {
    const { create, type, click, opened } = await mount();
    type('  Nouvelles  ');
    await click(create);
    expect(opened).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Nouvelles' }));
  });

  it('creates nothing without a name', async () => {
    const { backend, create, type, click, opened } = await mount();
    const projectCreate = vi.spyOn(backend.projects, 'create');
    type('   ');
    await click(create);
    expect(projectCreate).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
  });

  it('says why a project cannot be created', async () => {
    const { create, type, click, opened, failed } = await mount();
    type('Le dernier train');
    await click(create);
    expect(opened).not.toHaveBeenCalled();
    expect(failed).toHaveBeenCalledExactlyOnceWith({ reason: expect.objectContaining({ details: { code: 'alreadyExists', path: 'Le dernier train' } }), context: undefined });
  });

  it('says which recent project could not be opened', async () => {
    const backend = createSimulation();
    const { root, click, failed } = await mount(backend);
    backend.controls.failNext({ code: 'projectMissing' });
    await click(root.querySelector<HTMLElement>('.sc-welcome__project')!);
    expect(failed).toHaveBeenCalledExactlyOnceWith({ reason: expect.objectContaining({ details: { code: 'projectMissing' } }), context: texts.reopenFailed('Le dernier train') });
  });

  it('asks once while a dialog is open', async () => {
    const { backend, open, settle } = await mount();
    let answer: (value: null) => void = () => undefined;
    const projectOpen = vi.spyOn(backend.projects, 'open').mockReturnValue(new Promise(resolve => (answer = resolve)));
    open.click();
    open.click();
    await settle();
    expect(projectOpen).toHaveBeenCalledOnce();
    answer(null);
  });

  it('says that there is no recent project, and still works when the list cannot be read', async () => {
    const backend = createSimulation();
    backend.controls.failNext({ code: 'diskFailed', detail: 'boom' });
    const { root, failed } = await mount(backend);
    expect(root.textContent).toContain(texts.noRecentProject);
    expect(failed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ context: texts.recentUnread }));
  });
});
