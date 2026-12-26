import { h, render } from '@stencil/vitest';
import { describe, expect, it, vi } from 'vitest';
import { BackendError, errorText } from '../../backend/errors';
import type { CommandError, GitStatus } from '../../backend/generated';
import { createSimulation, type Simulation } from '../../backend/simulation/simulation';
import { fr } from '../../i18n/fr';
import '../sc-github-link/sc-github-link';
import './sc-settings-data';

const texts = fr.settings.data;

const mount = async (prepare: (backend: Simulation, id: string) => unknown = () => {}, isOpen = true) => {
  const backend = createSimulation();
  const [recent] = await backend.projects.recent();
  const project = await backend.projects.reopen(recent.id);
  await prepare(backend, project.id);
  const linked = vi.fn();
  const { root, setProps, waitForChanges } = await render(
    <sc-settings-data backend={backend} project={isOpen ? project : undefined} shown={true} onScLinked={linked}></sc-settings-data>,
  );
  const settle = async () => {
    for (let turn = 0; turn < 5; turn++) {
      await new Promise(resolve => setTimeout(resolve));
      await waitForChanges();
    }
  };
  await settle();
  const click = async (selector: string) => {
    root.querySelector<HTMLElement>(selector)!.click();
    await settle();
  };
  const show = async (shown: boolean) => {
    await setProps({ shown });
    await settle();
  };
  return { backend, project, root, click, show, settle, linked, state: () => Array.from(root.querySelectorAll('dd')).map(element => element.textContent) };
};

const answers = (status: GitStatus) => (backend: Simulation) => void vi.spyOn(backend.git, 'status').mockResolvedValue(status);

describe('sc-settings-data', () => {
  it('without a project, says so, and still helps to connect', async () => {
    const { root } = await mount(undefined, false);
    for (const text of [texts.whereTheyAre, texts.noProject, fr.github.help.signedOutIntro]) expect(root.textContent).toContain(text);
    expect(root.querySelector('[data-action="link"]')).toBeNull();
  });

  it('links the project with the form of the left panel, and never synchronises', async () => {
    const { backend, root, click, linked, state, settle } = await mount();
    expect(root.textContent).toContain(texts.notLinked('Le dernier train'));
    const sync = vi.spyOn(backend.git, 'sync');
    await click('[data-action="link"]');
    const field = root.querySelector<HTMLInputElement>('sc-github-link input')!;
    field.value = 'moi/roman';
    field.dispatchEvent(new Event('input'));
    await settle();
    root.querySelector('sc-github-link form')!.dispatchEvent(new Event('submit'));
    await settle();
    expect(root.querySelector('sc-github-link')).toBeNull();
    expect(state()[0]).toBe('moi/roman');
    expect(root.querySelector('[role="status"]')!.textContent).toBe(fr.github.linked('moi/roman'));
    expect([linked.mock.calls.length, sync.mock.calls.length]).toEqual([1, 0]);
    expect(root.textContent).toContain(texts.whereToSync);
    expect(root.querySelector('[data-action="link"]')!.textContent).toBe(texts.changeRepository);
  });

  it('says nothing new when the user gives up', async () => {
    const { root, click, linked } = await mount();
    await click('[data-action="link"]');
    await click('sc-github-link [data-answer="cancel"]');
    expect([root.querySelector('sc-github-link'), linked.mock.calls.length, root.querySelector('[role="status"]')!.textContent]).toEqual([null, 0, '']);
  });

  it('reads the state again each time it is shown', async () => {
    const { backend, project, show, state } = await mount();
    expect(state()).toEqual([]);
    await show(false);
    await backend.git.link(project.id, 'moi/roman');
    await show(true);
    expect(state()[0]).toBe('moi/roman');
  });

  it.each<[string, GitStatus, CommandError]>([
    ['is missing', { kind: 'unavailable', outdated: null }, { code: 'gitUnavailable' }],
    ['is too old', { kind: 'unavailable', outdated: '2.10.0' }, { code: 'gitTooOld', version: '2.10.0' }],
  ])('says that git %s, and how to install it', async (_name, status, error) => {
    const { root } = await mount(answers(status));
    expect(root.textContent).toContain(errorText(error));
    expect(root.querySelector('[data-action="link"]')).toBeNull();
    expect(root.textContent).not.toContain(fr.github.help.signedOutIntro);
  });

  it('says why the state cannot be read', async () => {
    const reason = new BackendError({ code: 'diskFailed', detail: 'full' });
    const { root } = await mount(backend => void vi.spyOn(backend.git, 'status').mockRejectedValue(reason));
    expect(root.textContent).toContain(errorText(reason));
  });
});
