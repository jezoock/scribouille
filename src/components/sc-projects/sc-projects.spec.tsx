import { h, render } from '@stencil/vitest';
import { describe, expect, it, vi } from 'vitest';
import { createSimulation } from '../../backend/simulation/simulation';
import { fr as texts } from '../../i18n/fr';
import { matching } from './matching';
import './sc-projects';

const mount = async (choose = vi.fn(async () => {})) => {
  const backend = createSimulation();
  const [sample] = await backend.projects.recent();
  for (const name of ['Été à Nice', 'Essai']) {
    backend.controls.chooseFolder(name, {});
    await backend.projects.open();
  }
  await backend.projects.reopen(sample.id);
  const { root, waitForChanges } = await render(<sc-projects backend={backend} current={sample.id} choose={choose}></sc-projects>);
  const settle = async () => {
    await new Promise(resolve => setTimeout(resolve));
    await waitForChanges();
  };
  await settle();
  const search = () => root.querySelector<HTMLInputElement>('.sc-projects__search')!;
  const options = () => Array.from(root.querySelectorAll('[role="option"]')).map(option => option.querySelector('.sc-projects__name')!.textContent);
  const active = () => root.querySelector('[aria-selected="true"] .sc-projects__name')?.textContent;
  const type = async (value: string) => {
    search().value = value;
    search().dispatchEvent(new Event('input'));
    await settle();
  };
  return { root, search, options, active, type, choose, settle };
};

const actions = [texts.openFolder, texts.projects.create, texts.closeProject];

describe('sc-projects', () => {
  it('lists the recent projects without the open one, the last one first, then what else can be done', async () => {
    const { options, active, search, root } = await mount();
    expect(options()).toEqual(['Essai', 'Été à Nice', ...actions]);
    expect(active()).toBe('Essai');
    expect(search().getAttribute('aria-activedescendant')).toBe(root.querySelector('[aria-selected="true"]')!.id);
  });

  it('filters by name without case nor accents, and says when nothing has it', async () => {
    const { options, active, type, root } = await mount();
    await type('ete A');
    expect(options()).toEqual(['Été à Nice', ...actions]);
    expect(active()).toBe('Été à Nice');
    await type('zzz');
    expect(options()).toEqual(actions);
    expect(root.querySelector('.sc-projects__none')!.textContent).toBe(texts.projects.none);
    // Enter would do nothing that was not asked for.
    expect(active()).toBeUndefined();
  });

  it('asks for the name of a new project, and goes back to the list', async () => {
    const { root, choose, settle } = await mount();
    const click = async (selector: string) => {
      root.querySelector<HTMLElement>(selector)!.click();
      await settle();
    };
    await click('#sc-projects-create');
    const create = 'ds-trigger:not([data-answer])';
    await click(create);
    expect(choose).not.toHaveBeenCalled();
    root.querySelector<HTMLInputElement>('input[name="name"]')!.value = ' Nouvelles ';
    await click(create);
    expect(choose).toHaveBeenCalledExactlyOnceWith({ kind: 'create', name: 'Nouvelles' });
    await click('[data-answer="cancel"]');
    expect(root.querySelector('.sc-projects__search')).not.toBeNull();
  });

  it('takes one choice at a time', async () => {
    const choose = vi.fn(() => new Promise<void>(() => {}));
    const { root, settle } = await mount(choose);
    root.querySelector<HTMLElement>('#sc-projects-open')!.click();
    root.querySelector<HTMLElement>('#sc-projects-open')!.click();
    await settle();
    expect(choose).toHaveBeenCalledExactlyOnceWith({ kind: 'open' });
  });
});

describe('matching', () => {
  const projects = ['Œuvres', 'Été'].map(name => ({ id: name, name, location: '' }));

  it('finds a name whether it is composed or not', () => {
    expect(matching(projects, 'e\u0301te\u0301')).toEqual([projects[1]]);
    expect(matching(projects, '  ')).toEqual(projects);
  });
});
