import { h, render } from '@stencil/vitest';
import { describe, expect, it, vi } from 'vitest';
import { BackendError, errorText } from '../../src/backend/errors';
import { createSimulation } from '../../src/backend/simulation/simulation';
import { pluginApi } from '../../test/plugins/api';
import { fr as texts } from './fr';
import './github-clone';

const mount = async () => {
  const backend = createSimulation();
  const { api } = await pluginApi(backend, ['git']);
  const opened = vi.fn();
  const closed = vi.fn();
  const { root, waitForChanges } = await render(<github-clone api={api} onGithubProject={(event: CustomEvent) => opened(event.detail)} onGithubClose={closed}></github-clone>);
  const settle = async () => {
    for (let turn = 0; turn < 3; turn++) {
      await new Promise(resolve => setTimeout(resolve));
      await waitForChanges();
    }
  };
  const find = (selector: string) => root.querySelector<HTMLElement>(selector)!;
  const submit = async (value: string) => {
    const input = find('input') as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
    find('[data-answer="confirm"]').click();
    await settle();
  };
  return { root, backend, opened, closed, find, settle, submit };
};

describe('github-clone', () => {
  it('gets the repository that is typed or pasted, and opens the project', async () => {
    const { backend, opened, submit } = await mount();
    const clone = vi.spyOn(backend.git, 'clone');
    await submit('nimporte');
    expect(clone).not.toHaveBeenCalled();
    await submit('https://github.com/moi/roman.git');
    expect(clone).toHaveBeenCalledExactlyOnceWith('moi/roman', expect.any(Function));
    expect(opened).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'roman' }));
  });

  it('stays when the user gives up in the choice of the folder, and closes with its button', async () => {
    const { backend, opened, closed, find, submit, settle } = await mount();
    backend.controls.cancelNextDialog();
    await submit('moi/roman');
    expect(opened).not.toHaveBeenCalled();
    expect(find('.sc-dialog__error').textContent).toBe('');
    find('[data-answer="cancel"]').click();
    await settle();
    expect(closed).toHaveBeenCalledOnce();
  });

  it('shows the progress, and cannot be closed while it runs', async () => {
    const { backend, closed, opened, find, submit, settle, root } = await mount();
    const release = backend.controls.holdNextSync();
    await submit('moi/roman');
    expect(root.textContent).toContain(texts.percent(texts.steps.clone, 40));
    find('[data-answer="cancel"]').click();
    await settle();
    expect(closed).not.toHaveBeenCalled();
    release();
    await settle();
    expect(opened).toHaveBeenCalledOnce();
  });

  it('says why it failed, with the way out', async () => {
    const { backend, find, submit, root } = await mount();
    const clone = vi.spyOn(backend.git, 'clone').mockRejectedValueOnce(new BackendError({ code: 'gitSignedOut' }));
    await submit('moi/roman');
    expect(find('.sc-dialog__error').textContent).toBe(errorText({ code: 'gitSignedOut' }));
    expect(root.textContent).toContain('gh auth login');
    clone.mockRejectedValueOnce(new BackendError({ code: 'alreadyExists', path: 'roman' }));
    await submit('moi/roman');
    expect(find('.sc-dialog__error').textContent).toBe(texts.cloneExists('roman'));
  });
});
