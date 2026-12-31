import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { BackendError } from '../../backend/errors';
import type { Simulation } from '../../backend/simulation/simulation';
import { fr as texts } from '../../i18n/fr';

type StencilElement = HTMLElement & { componentOnReady: () => Promise<unknown> };

const first = 'Chapitres/01 - Le départ.md';

const query = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T & HTMLElement>(selector);
const find = (selector: string) => {
  const element = query(selector);
  if (!element) throw new Error(`No element matches ${selector}`);
  return element;
};
const visible = (selector: string) => query(selector)?.checkVisibility() ?? false;
const hasFocus = (selector: string) => expect.poll(() => document.activeElement === query(selector) && !!query(selector)).toBe(true);
const content = 'sc-document:not([hidden]) .km-editor__content';
const search = '.sc-projects__search';
const node = (path: string) => `.ds-tree__item[data-key="${path}"]`;
const tabs = () => [...document.querySelectorAll('[role="tab"]')].map(tab => tab.getAttribute('title'));
const name = () => query('h1')?.textContent;
const active = () => query('.sc-projects__option[aria-selected="true"] .sc-projects__name')?.textContent;
const options = () => [...document.querySelectorAll('.sc-projects__name')].map(option => option.textContent);
const shortcut = (key: string) => userEvent.keyboard(`{Control>}{Shift>}${key}{/Shift}{/Control}`);

let backend: Simulation;
let sample: string;

/** The chooser, open from where the keyboard is, with its list read. */
const open = async () => {
  await shortcut('O');
  await hasFocus(search);
  await expect.poll(() => visible('#sc-projects-open') && options().length).toBeGreaterThan(3);
};

/** Goes to a project with the keyboard alone. */
const goTo = async (typed: string, project: string) => {
  await open();
  await userEvent.keyboard(typed);
  await expect.poll(active).toBe(project);
  await userEvent.keyboard('{Enter}');
  await expect.poll(name).toBe(project);
};

/** The sample project, open with a document, and two others among the recent ones: one with a document, one without any. */
beforeEach(async () => {
  await page.viewport(1280, 800);
  const app = document.createElement('sc-app');
  document.body.replaceChildren(app);
  await customElements.whenDefined('sc-app');
  await (app as unknown as StencilElement).componentOnReady();
  backend = app.backend as Simulation;
  [{ id: sample }] = await backend.projects.recent();
  for (const [folder, files] of [
    ['Été à Nice', { 'Plage.md': '# Plage\n' }],
    ['Vide', {}],
  ] as const) {
    backend.controls.chooseFolder(folder, files);
    await backend.projects.open();
  }
  await backend.projects.reopen(sample);
  await expect.poll(() => visible(node('Chapitres'))).toBe(true);
  await userEvent.click(find(`${node('Chapitres')} .ds-tree__label`));
  await expect.poll(() => visible(node(first))).toBe(true);
  await userEvent.click(find(`${node(first)} .ds-tree__label`));
  await hasFocus(content);
});

afterEach(() => document.body.replaceChildren());

describe('sc-projects', () => {
  it('goes to another project and back with the keyboard alone, which finds its text, its tabs and its open folders', async () => {
    await goTo('ete', 'Été à Nice');
    expect(tabs()).toEqual([]);
    // Without a document, the keyboard is in the tree.
    await hasFocus(node('Plage.md'));
    await userEvent.keyboard('{Enter}');
    await hasFocus(content);

    await goTo('dernier', 'Le dernier train');
    await hasFocus(content);
    expect(tabs()).toEqual([first]);
    expect(visible(node(first))).toBe(true);
    expect(query(node('Plage.md'))).toBeNull();

    await goTo('nice', 'Été à Nice');
    await hasFocus(content);
    expect(tabs()).toEqual(['Plage.md']);
    expect(visible('.sc-app__notice')).toBe(false);
  });

  it('has the keyboard in the tree, then in the text, with less motion too', async () => {
    await commands.reduceMotion('reduce');
    await goTo('ete', 'Été à Nice');
    await hasFocus(node('Plage.md'));
    await goTo('dernier', 'Le dernier train');
    await hasFocus(content);
  });

  it('keeps what was typed in each project', async () => {
    await userEvent.keyboard('{Control>}{End}{/Control} Un.');
    await goTo('ete', 'Été à Nice');
    backend.controls.cancelNextDialog();
    await goTo('dernier', 'Le dernier train');
    await hasFocus(content);
    await expect.poll(() => find(content).textContent).toContain('Un.');
    expect(new TextDecoder().decode(backend.controls.readFile(first))).toContain('Un.');
  });

  it('is a combobox: the arrows choose among the options while the keyboard stays in its field', async () => {
    await open();
    const field = find(search);
    expect(field.getAttribute('role')).toBe('combobox');
    expect(document.getElementById(field.getAttribute('aria-controls')!)?.getAttribute('role')).toBe('listbox');
    expect(options()).toEqual(['Vide', 'Été à Nice', texts.openFolder, texts.projects.create, texts.closeProject]);
    await userEvent.keyboard('{ArrowUp}');
    await expect.poll(active).toBe(texts.closeProject);
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    await expect.poll(active).toBe('Été à Nice');
    expect(field.getAttribute('aria-activedescendant')).toBe(find('.sc-projects__option[aria-selected="true"]').id);
    await userEvent.keyboard('{Tab}');
    expect(document.activeElement).toBe(field);

    // Nothing has this name: Enter does nothing.
    await userEvent.keyboard('zzz');
    await expect.poll(() => find('.sc-projects__none').textContent).toBe(texts.projects.none);
    await userEvent.keyboard('{Enter}');
    expect([visible(search), name()]).toEqual([true, 'Le dernier train']);
  });

  it('closes with Escape, and gives the keyboard back to what had it', async () => {
    await open();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => query('sc-projects')).toBeNull();
    await hasFocus(content);

    find(node(first)).focus();
    await open();
    await userEvent.keyboard('{Escape}');
    await hasFocus(node(first));

    find('.sc-app__switcher').focus();
    await userEvent.keyboard('{Enter}');
    await hasFocus(search);
    await userEvent.keyboard('{Escape}');
    await hasFocus('.sc-app__switcher');
  });

  it('opens under the name above the tree, and at the top of the window when the tree is not there', async () => {
    const box = () => find('sc-projects dialog').getBoundingClientRect();
    await userEvent.click(find('.sc-app__switcher'));
    await hasFocus(search);
    const above = find('.sc-app__switcher').getBoundingClientRect();
    expect([box().left - above.left, box().top - above.bottom].map(Math.round)).toEqual([0, 4]);
    await userEvent.keyboard('{Escape}');
    await hasFocus(content);

    await shortcut('D');
    await open();
    expect(Math.abs(box().left - (window.innerWidth - box().right))).toBeLessThanOrEqual(1);
  });

  it('stays in the focus mode, and brings the keyboard to the text there', async () => {
    await shortcut('F');
    await open();
    await userEvent.keyboard('ete{Enter}');
    await hasFocus('.sc-editor__empty');
    expect([visible('header'), visible('.sc-app__side.--left')]).toEqual([false, false]);
    await open();
    await userEvent.keyboard('{Escape}');
    // Escape was for the chooser: the focus mode stays.
    expect(visible('header')).toBe(false);
  });

  it('works over the panel of a narrow window', async () => {
    await page.viewport(720, 480);
    await goTo('ete', 'Été à Nice');
    await hasFocus('.sc-editor__empty');
    expect(visible('.sc-app__side.--left')).toBe(false);
  });

  it('creates a project from its name', async () => {
    await open();
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{Enter}');
    await hasFocus('.sc-projects__create input');
    await userEvent.keyboard('Nouvelles{Enter}');
    await expect.poll(name).toBe('Nouvelles');
    await expect.poll(() => query('sc-projects')).toBeNull();
    await hasFocus('.sc-documents__first');
  });

  it('keeps the project, its tabs and the keyboard when the folder of the other one is gone', async () => {
    await open();
    backend.controls.failNext({ code: 'projectMissing' });
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => visible('.sc-app__notice')).toBe(true);
    expect(find('.sc-app__notice').textContent).toContain(texts.reopenFailed('Vide'));
    expect([name(), tabs()]).toEqual(['Le dernier train', [first]]);
    await hasFocus(content);
  });

  it('keeps the project when a text cannot be saved, which its page says', async () => {
    vi.spyOn(backend.documents, 'write').mockRejectedValue(new BackendError({ code: 'accessDenied', path: first }));
    await userEvent.keyboard('{Control>}{End}{/Control} Un.');
    await open();
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => query('sc-projects')).toBeNull();
    expect(name()).toBe('Le dernier train');
    await hasFocus(content);
    await expect.poll(() => query('sc-document:not([hidden]) .sc-document__messages')?.textContent).toContain(first.split('/')[1]);
  });

  it('shows nothing of a project in another: filter, tags, synchronisation, review', async () => {
    await backend.git.link(sample as Parameters<Simulation['git']['link']>[0], 'moi/roman');
    await backend.settings.write({ ...(await backend.settings.read()).preferences, provider: 'claude' });
    await userEvent.click(find('[data-action="view"]'));
    await userEvent.click(find('.sc-menu__item[role="menuitemcheckbox"]'));
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => visible('.sc-documents__filter')).toBe(true);
    find(content).focus();
    backend.controls.scriptNextRun({ endless: true });
    await shortcut('K');
    await expect.poll(() => visible('[data-action="clean"]')).toBe(true);
    await userEvent.click(find('[data-action="clean"]'));
    await expect.poll(() => visible('sc-review .sc-review__line')).toBe(true);

    await goTo('ete', 'Été à Nice');
    await hasFocus(node('Plage.md'));
    expect(query('.sc-documents__filter')).toBeNull();
    // This project has no tag to filter by.
    expect(query('[data-action="view"]')?.getAttribute('aria-label')).not.toBe(texts.viewMenu);
    expect(query('.sc-github__sync')).toBeNull();
    expect(query('sc-review .sc-review__line')).toBeNull();
    // The run of the project that was left is stopped: the next one can start.
    await userEvent.keyboard('{Enter}');
    await hasFocus(content);
    await shortcut('K');
    await expect.poll(() => visible('[data-action="clean"]')).toBe(true);
    await userEvent.click(find('[data-action="clean"]'));
    await expect.poll(() => visible('sc-review .sc-review__buttons')).toBe(true);
    expect(visible('.sc-app__notice')).toBe(false);
  });
});
