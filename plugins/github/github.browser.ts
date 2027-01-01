import { beforeEach, describe, expect, it, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { BackendError } from '../../src/backend/errors';
import type { ConflictKind, PluginManifest } from '../../src/backend/generated';
import { createSimulation } from '../../src/backend/simulation/simulation';
import { fr } from '../../src/i18n/fr';
import { problems } from '../../test/accessibility';
import { officialLoader, officialPlugins } from '../../test/plugins/official';
import { fr as texts } from './fr';

const chapter = 'Chapitres/01 - Le départ.md';
const slow = { timeout: 10_000 };

const find = <T extends Element = HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`No element matches ${selector}`);
  return element;
};
const visible = (selector: string) => document.querySelector<HTMLElement>(selector)?.checkVisibility() ?? false;
const textOf = (selector: string) => document.querySelector(selector)?.textContent ?? '';
const button = (label: string) => find(`button[aria-label="${label}"]`);
const content = () => find('sc-document:not([hidden]) .km-editor__content');
const node = (path: string) => document.querySelector<HTMLElement>(`.ds-tree__item[data-key="${path}"]`);
const hasFocus = (selector: string) => expect.poll(() => document.activeElement?.matches(selector)).toBe(true);
const dialog = () => textOf('github-strip dialog, github-clone dialog');
const press = async (selector: string) => {
  await expect.poll(() => visible(selector)).toBe(true);
  find(selector).focus();
  await userEvent.keyboard('{Enter}');
};
const state = () => textOf('.github__state');

/** Another plugin, with a view and a panel next to the documents. */
const others: PluginManifest = {
  ...{ id: 'others', version: '1.0.0', api: 1, app: '0.1.0', name: 'Autre', description: '', main: 'main.js', files: {}, styles: [], needs: [] },
  views: [{ id: 'cards', label: 'Cartes', icon: 'tag', shortcut: 'Mod-Shift-l' }],
  panels: [{ id: 'plan', label: 'Plan', icon: 'list', side: 'left', under: false, shortcuts: [] }],
  ...{ textTypes: [], bar: [], settings: [], welcome: [], shortcuts: [], editorPanels: [] },
};
const filling = (id: string) => ({
  mount: (element: HTMLElement) => void element.append(Object.assign(document.createElement('button'), { id: `test-${id}`, textContent: id })),
  focus: () => find(`#test-${id}`).focus(),
});
const loader: typeof officialLoader = {
  ...officialLoader,
  importModule: async address =>
    address.startsWith('/plugins/others/')
      ? {
          activate: api => {
            api.registerView('cards', filling('cards'));
            api.registerPanel('plan', filling('plan'));
          },
        }
      : officialLoader.importModule!(address),
};

/** The application with the plugin, as `npm run build` made it. */
const start = async (...beside: PluginManifest[]) => {
  const backend = createSimulation();
  backend.controls.setPlugins([
    ...(await officialPlugins('github')),
    ...beside.map(manifest => ({ id: manifest.id, version: manifest.version, name: manifest.name, state: { kind: 'ready' as const, manifest } })),
  ]);
  const app = Object.assign(document.createElement('sc-app'), { backend, pluginLoader: loader });
  document.body.replaceChildren(app);
  await customElements.whenDefined('sc-app');
  await expect.poll(() => node('Chapitres')).not.toBeNull();
  // The window gives the keyboard to its text once it is there: a key pressed before would be lost.
  await hasFocus('.sc-editor__empty');
  const [{ id }] = await backend.projects.recent();
  const onDisk = (path: string) => {
    const bytes = backend.controls.readFile(path);
    return bytes && new TextDecoder().decode(bytes);
  };
  return { backend, id, onDisk };
};

/** The first chapter in front of the editor, the keyboard in its text. */
const openChapter = async () => {
  await userEvent.click(node('Chapitres')!.querySelector('.ds-tree__toggle, .ds-tree__label')!);
  await expect.poll(() => node(chapter)).not.toBeNull();
  await userEvent.click(node(chapter)!.querySelector('.ds-tree__label')!);
  await expect.poll(() => document.querySelector('sc-document:not([hidden]) .km-editor__content h1')?.textContent).toBe('Le départ');
  // The text takes the keyboard once it is there.
  await hasFocus('sc-document:not([hidden]) .km-editor__content');
};

const linked = async (...beside: PluginManifest[]) => {
  const app = await start(...beside);
  await app.backend.git.link(app.id, 'moi/roman');
  await app.backend.git.sync(app.id, () => {});
  // The link was made behind the page: a change makes it read the state.
  app.backend.controls.writeFile('Notes/Lien.md', 'x');
  await app.backend.git.sync(app.id, () => {});
  await expect.poll(() => document.querySelector('.github__sync'), slow).not.toBeNull();
  // A narrow window has the documents over the text.
  if (!visible('.sc-app__side.--left')) await userEvent.click(find('[data-panel="left"]'));
  await expect.poll(() => visible('.github__sync')).toBe(true);
  return app;
};

/** A synchronisation that ends with the first chapter to choose, the document open. */
const inConflict = async (kind: ConflictKind = 'bothChanged', path = chapter) => {
  const app = await linked();
  await openChapter();
  app.backend.controls.conflictNextSync([path], kind, { [path]: '# Le départ\n\nLe train partait à sept heures.\n' });
  await press('.github__sync');
  await expect.poll(() => visible('.github__choice')).toBe(true);
  return app;
};

const choose = async () => {
  await press('.github__choice');
  await expect.poll(() => visible('github-choice [data-choice]')).toBe(true);
};

beforeEach(async () => {
  localStorage.clear();
  await page.viewport(1280, 800);
});

/** Closes the project from the chooser. */
const closeProject = async () => {
  await userEvent.keyboard('{Control>}{Shift>}O{/Shift}{/Control}');
  await userEvent.click(page.getByRole('option', { name: fr.closeProject }));
};

describe('GitHub', () => {
  it('links the project with the keyboard, after saying what will be sent, then synchronises on demand', async () => {
    const { backend } = await start();
    await expect.poll(() => textOf('.github__offer')).toBe(texts.offer);
    await press('.github__offer');
    await hasFocus('input[name="repository"]');
    expect(dialog()).toContain(texts.publicRepository);
    await userEvent.keyboard('https://exemple.org/roman{Enter}');
    expect(find<HTMLInputElement>('input[name="repository"]').validationMessage).toBe(texts.fieldInvalid);
    await userEvent.keyboard('{Control>}a{/Control}https://github.com/moi/roman.git{Enter}');
    await expect.poll(dialog).toContain(texts.linked('moi/roman'));
    await hasFocus('github-link [data-answer="confirm"]');
    let synced = false;
    const sync = backend.git.sync;
    backend.git.sync = (...args) => ((synced = true), sync(...args));
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('github-strip dialog')).toBeNull();
    await hasFocus('.github__sync');
    expect(synced).toBe(false);
    await userEvent.keyboard('{Enter}');
    await expect.poll(state).toBe(texts.upToDate);
    await hasFocus('.github__sync');
    expect(document.querySelectorAll('github-strip [style], github-link [style]')).toHaveLength(0);
  });

  it('keeps the keyboard on the main button when the state that changes it is read late', async () => {
    const { backend } = await start();
    await press('.github__offer');
    await hasFocus('input[name="repository"]');
    await userEvent.keyboard('moi/roman{Enter}');
    await expect.poll(dialog).toContain(texts.linked('moi/roman'));
    const status = backend.git.status.bind(backend.git);
    let answer = () => {};
    backend.git.status = project => new Promise(resolve => (answer = () => void status(project).then(resolve)));
    await userEvent.keyboard('{Escape}');
    await hasFocus('.github__offer');
    answer();
    await hasFocus('.github__sync');
  });

  it('lets the user write while it synchronises', async () => {
    const { backend, onDisk } = await linked();
    await openChapter();
    const release = backend.controls.holdNextSync();
    await userEvent.click(find('.github__sync'));
    await expect.poll(state).toBe(texts.percent(texts.steps.pull, 40));
    content().focus();
    await userEvent.keyboard('{Control>}{End}{/Control} Et puis la nuit.');
    await expect.poll(() => onDisk(chapter), slow).toContain('Et puis la nuit.');
    release();
    await expect.poll(() => find('.github__sync').getAttribute('aria-disabled')).toBeNull();
    expect(document.activeElement).toBe(content());
    await userEvent.keyboard(' Encore.');
    await expect.poll(state, slow).toBe(texts.toSend);
  });

  it('says a failure where it happened, and tries again', async () => {
    const { backend } = await linked();
    const sync = backend.git.sync;
    backend.git.sync = () => {
      backend.git.sync = sync;
      const error = { code: 'gitSignedOut' } as const;
      // The application of the page has its own class of errors: it knows this one by its code.
      return Promise.reject(Object.assign(new BackendError(error), error));
    };
    await press('.github__sync');
    await expect.poll(() => textOf('.github__failure')).toContain(fr.errors.gitSignedOut({ code: 'gitSignedOut' }));
    expect(visible('ds-alert')).toBe(false);
    await press('.github__help-button');
    await expect.poll(dialog).toContain('gh auth login');
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('github-strip dialog')).toBeNull();
    await hasFocus('.github__help-button');
    await press('.github__sync');
    await expect.poll(state).toBe(texts.upToDate);
    expect(visible('.github__failure')).toBe(false);
  });

  it('keeps my version of the open document, what was just typed included', async () => {
    const { onDisk } = await inConflict();
    await hasFocus('.github__sync');
    content().focus();
    await userEvent.keyboard('{Control>}{End}{/Control} Tapé à l’instant.');
    await choose();
    expect(dialog()).toContain('sept heures');
    expect(dialog()).toContain('Tapé à l’instant.');
    await userEvent.click(find('[data-choice="mine"]'));
    await expect.poll(state).toBe(texts.upToDate);
    expect(onDisk(chapter)).toContain('Tapé à l’instant.');
    expect(onDisk(chapter)).not.toContain('sept heures');
    expect(visible('.github__choice')).toBe(false);
    await hasFocus('.github__sync');
  });

  it('takes the version of GitHub, which the open document then shows', async () => {
    const { onDisk } = await inConflict();
    await choose();
    await userEvent.click(find('[data-choice="theirs"]'));
    await expect.poll(() => content().textContent).toContain('Le train partait à sept heures.');
    await expect.poll(state).toBe(texts.upToDate);
    expect(onDisk(chapter)).toContain('sept heures');
  });

  it('keeps both, the open document stays mine and the other version is in the tree', async () => {
    const { onDisk } = await inConflict();
    const before = onDisk(chapter);
    await choose();
    await userEvent.click(find('[data-choice="both"]'));
    const copy = 'Chapitres/01 - Le départ (autre version).md';
    await expect.poll(() => node(copy)).not.toBeNull();
    await expect.poll(state).toBe(texts.upToDate);
    expect(onDisk(copy)).toContain('sept heures');
    expect(onDisk(chapter)).toBe(before);
    expect(textOf('github-strip')).toContain(texts.choice.copyMade('01 - Le départ (autre version)'));
    await hasFocus('.github__sync');
  });

  it('removes the open document only after a second click, and never writes it again', async () => {
    const { onDisk } = await inConflict('removedThere');
    await choose();
    await userEvent.click(find('[data-choice="theirs"]'));
    await expect.poll(dialog).toContain(texts.choice.confirmRemoveHere('01 - Le départ'));
    await hasFocus('github-choice [data-answer="cancel"]');
    expect(onDisk(chapter)).toBeDefined();
    await userEvent.click(find('[data-choice="remove"]'));
    await expect.poll(state).toBe(texts.upToDate);
    expect(onDisk(chapter)).toBeUndefined();
    // Longer than the pause before an autosave.
    await new Promise(resolve => setTimeout(resolve, 1500));
    expect(onDisk(chapter)).toBeUndefined();
  });

  it('brings back a document removed here, and closes a choice without making it', async () => {
    const { backend, onDisk } = await inConflict('removedHere', 'Notes/Ailleurs.md');
    await choose();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('github-strip dialog')).toBeNull();
    await hasFocus('.github__choice');
    // Still there after the project is opened again.
    await closeProject();
    await userEvent.click(find('.sc-welcome__project'));
    await expect.poll(() => visible('.github__choice')).toBe(true);
    await choose();
    await userEvent.click(find('[data-choice="theirs"]'));
    await expect.poll(() => node('Notes')).not.toBeNull();
    await expect.poll(state).toBe(texts.upToDate);
    expect(onDisk('Notes/Ailleurs.md')).toContain('sept heures');
    expect(backend).toBeDefined();
  });

  it('gets a project from GitHub on the welcome screen, and opens it', async () => {
    await start();
    await closeProject();
    await press('[data-welcome="github--clone"]');
    await hasFocus('github-clone input');
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('github-clone')).toBeNull();
    await hasFocus('[data-welcome="github--clone"]');
    await userEvent.keyboard('{Enter}');
    await hasFocus('github-clone input');
    await userEvent.keyboard('git@github.com:moi/suite.git{Enter}');
    await expect.poll(() => textOf('h1')).toBe('suite');
    await expect.poll(() => document.querySelector('github-clone')).toBeNull();
    await expect.poll(() => visible('.github__sync')).toBe(true);
    await expect.poll(() => !!document.activeElement?.closest('.sc-app__page')).toBe(true);
  });

  it('says nothing when the project is closed during a synchronisation', async () => {
    const { backend } = await linked();
    const release = backend.controls.holdNextSync();
    await press('.github__sync');
    await expect.poll(state).toBe(texts.percent(texts.steps.pull, 40));
    await closeProject();
    release();
    await expect.poll(() => visible('sc-welcome .sc-welcome__project')).toBe(true);
    await userEvent.click(find('.sc-welcome__project'));
    await expect.poll(state).not.toBe('');
    expect(visible('ds-alert')).toBe(false);
    expect(visible('.github__failure')).toBe(false);
  });

  it('closes the window during a synchronisation', async () => {
    const { backend } = await linked();
    backend.controls.holdNextSync();
    await press('.github__sync');
    await expect.poll(state).toBe(texts.percent(texts.steps.pull, 40));
    backend.controls.requestClose();
    await expect.poll(() => backend.controls.isWindowClosed()).toBe(true);
  });

  it('keeps the keyboard in the text of the focus mode, and marks the way out when a choice waits', async () => {
    const { backend } = await linked();
    await openChapter();
    backend.controls.conflictNextSync([chapter]);
    const release = backend.controls.holdNextSync();
    await press('.github__sync');
    await userEvent.keyboard('{Control>}{Shift>}F{/Shift}{/Control}');
    await hasFocus('sc-document:not([hidden]) .km-editor__content');
    release();
    await expect.poll(() => button(fr.leaveFocusMode).dataset.waiting).toBe('true');
    expect(document.activeElement).toBe(content());
    await userEvent.click(button(fr.leaveFocusMode));
    await expect.poll(() => visible('.github__choice')).toBe(true);
  });

  it('fits a panel of 200 pixels, under a tree that scrolls', async () => {
    await inConflict();
    find('sc-splitter.--left').focus();
    await userEvent.keyboard('{Home}');
    const panel = find('.sc-app__side.--left');
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(200);
    const strip = find('.sc-app__under');
    expect(strip.scrollWidth).toBeLessThanOrEqual(strip.clientWidth);
    await page.viewport(1280, 360);
    await expect.poll(() => Math.round(strip.getBoundingClientRect().bottom)).toBe(Math.round(panel.getBoundingClientRect().bottom));
    const tree = find('sc-documents');
    expect(tree.scrollHeight).toBeGreaterThan(tree.clientHeight);
  });

  it('has something to send once a tag is put or an empty document is made, which the backend does not tell', async () => {
    const { backend, id } = await linked();
    await press('.github__sync');
    await expect.poll(state).toBe(texts.upToDate);
    const [tag] = (await backend.tags.list(id)).tags;
    await userEvent.click(node('Notes')!.querySelector('.ds-tree__label')!);
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    await press('sc-menu [data-id="tags"]');
    await press(`sc-menu [data-id="tag:${tag.id}"]`);
    await expect.poll(state).toBe(texts.toSend);

    await userEvent.keyboard('{Escape}{Escape}');
    await press('.github__sync');
    await expect.poll(state).toBe(texts.upToDate);
    await userEvent.click(button(fr.newDocument));
    await press('sc-menu [data-id="new:markdown"]');
    await hasFocus('.ds-tree__input');
    await userEvent.keyboard('Page blanche{Enter}');
    await expect.poll(state).toBe(texts.toSend);
  });

  it('opens its dialogs over a narrow window, and keeps them when the window becomes narrow', async () => {
    await inConflict();
    await choose();
    await page.viewport(720, 480);
    await expect.poll(() => visible('github-choice dialog')).toBe(true);
    const box = find('github-choice dialog').getBoundingClientRect();
    expect([box.left >= 0, box.right <= 720, box.bottom <= 480]).toEqual([true, true, true]);
    await userEvent.click(find('github-choice [data-answer="cancel"]'));
    await expect.poll(() => document.querySelector('github-strip dialog')).toBeNull();
  });

  it('is under the panel of another plugin, and stays in front of a view', async () => {
    await linked(others);
    const plan = find('#sc-app-tab-others--plan');
    await userEvent.click(plan);
    await expect.poll(() => visible('#test-plan')).toBe(true);
    expect([visible('sc-documents'), visible('.github__sync')]).toEqual([false, true]);
    await press('.github__sync');
    await expect.poll(state).toBe(texts.upToDate);
    await hasFocus('.github__sync');
    // The side is over a view, which has the place of the text.
    await userEvent.keyboard('{Control>}{Shift>}L{/Shift}{/Control}');
    await hasFocus('#test-cards');
    await userEvent.keyboard('{Control>}{Shift>}D{/Shift}{/Control}');
    await expect.poll(() => visible('.github__sync')).toBe(true);
    await press('.github__change');
    await hasFocus('input[name="repository"]');
    await userEvent.keyboard('{Escape}');
    await hasFocus('.github__sync');
  });

  it('marks the button of the documents when a choice waits at the start, the panel folded', async () => {
    const { backend } = await inConflict();
    await userEvent.click(button(fr.documents));
    await expect.poll(() => button(fr.documents).dataset.waiting).toBe('true');
    const app = Object.assign(document.createElement('sc-app'), { backend, pluginLoader: officialLoader });
    document.body.replaceChildren(app);
    await expect.poll(() => document.querySelector<HTMLElement>('[data-panel="left"]')?.dataset.waiting, slow).toBe('true');
    expect(visible('github-strip')).toBe(false);
    expect(button(fr.documents).getAttribute('aria-description')).toBe(texts.waiting(1));
    await userEvent.click(button(fr.documents));
    await expect.poll(() => visible('.github__choice')).toBe(true);
    expect(button(fr.documents).hasAttribute('data-waiting')).toBe(false);
  });

  it('links the project from the settings, and the left panel shows it at once', async () => {
    await start();
    await userEvent.click(find('[data-settings]'));
    await press('#sc-settings-tab-github--github');
    await press('github-settings [data-action="link"] *, github-settings [data-action="link"]');
    await hasFocus('github-link input');
    await userEvent.keyboard('moi/roman{Enter}');
    await expect.poll(() => document.querySelector('github-link')).toBeNull();
    await hasFocus('[data-action="link"], [data-action="link"] *');
    await expect.poll(() => textOf('github-settings dd')).toBe('moi/roman');
    await expect.poll(() => textOf('github-strip')).toContain(texts.sync);
    expect(textOf('github-strip')).not.toContain(texts.offer);

    // Escape closes the form, and not the settings under it.
    await userEvent.keyboard('{Enter}');
    await hasFocus('github-link input');
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('github-link')).toBeNull();
    expect(visible('sc-settings dialog')).toBe(true);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => visible('sc-settings dialog')).toBe(false);
  });

  it('shows nothing of a project in another one', async () => {
    const { backend } = await inConflict();
    await userEvent.click(button(fr.documents));
    await expect.poll(() => button(fr.documents).dataset.waiting).toBe('true');
    backend.controls.chooseFolder('Roman', { 'Notes.md': 'Il pleut.\n' });
    await userEvent.keyboard('{Control>}{Shift>}O{/Shift}{/Control}');
    await userEvent.click(page.getByRole('option', { name: fr.openFolder }));
    await expect.poll(() => textOf('h1')).toBe('Roman');
    await expect.poll(() => button(fr.documents).hasAttribute('data-waiting')).toBe(false);
    await userEvent.click(button(fr.documents));
    await expect.poll(() => visible('.github__offer')).toBe(true);
    expect(visible('.github__choice, .github__sync')).toBe(false);
  });

  it('has no problem of accessibility, in every state, in the light and in the dark', async () => {
    const check = async () => {
      await commands.restMouse();
      for (const scheme of ['light', 'dark'] as const) expect(await problems(scheme)).toEqual([]);
    };
    for (const width of [1280, 720]) {
      await page.viewport(width, 800);
      const { backend } = await linked();
      await check();
      await press('.github__sync');
      await expect.poll(state).toBe(texts.upToDate);
      await check();
      backend.controls.failNext({ code: 'gitSignedOut' });
      await press('.github__sync');
      await expect.poll(() => visible('.github__failure')).toBe(true);
      await check();
      await press('.github__change');
      await check();
      await userEvent.keyboard('{Escape}');
      backend.controls.conflictNextSync([chapter], 'bothChanged', { [chapter]: '# Le départ\n\nLe train partait à sept heures.\n' });
      await press('.github__sync');
      await choose();
      await check();
      await userEvent.keyboard('{Escape}');
      await userEvent.click(find('[data-settings]'));
      await press('#sc-settings-tab-github--github');
      await expect.poll(() => visible('github-settings dd')).toBe(true);
      await check();
      await userEvent.keyboard('{Escape}');
      await closeProject();
      await press('[data-welcome="github--clone"]');
      await hasFocus('github-clone input');
      await check();
    }
  }, 60_000);
});

describe('without the plugin', () => {
  it('has nothing of GitHub, and opens and writes a linked project as any other', async () => {
    const backend = createSimulation();
    const [{ id }] = await backend.projects.recent();
    await backend.projects.reopen(id);
    await backend.git.link(id, 'moi/roman');
    await backend.git.sync(id, () => {});
    await backend.projects.close(id);
    const status = vi.spyOn(backend.git, 'status');
    document.body.replaceChildren(Object.assign(document.createElement('sc-app'), { backend, pluginLoader: officialLoader }));
    await expect.poll(() => visible('.sc-welcome__project')).toBe(true);
    const offers = [...document.querySelectorAll('.sc-welcome__body > ds-trigger')].map(element => element.textContent);
    expect(offers).toEqual([fr.openFolder]);
    await userEvent.click(find('.sc-welcome__project'));
    await expect.poll(() => node('Chapitres')).not.toBeNull();
    await openChapter();
    await userEvent.keyboard('{Control>}{End}{/Control} Encore.');
    await expect.poll(() => new TextDecoder().decode(backend.controls.readFile(chapter)), slow).toContain('Encore.');
    expect(document.querySelectorAll('.sc-app__side.--left > :not(button, sc-documents)')).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/github|synchronis/i);
    await userEvent.click(find('[data-settings]'));
    await expect.poll(() => visible('#sc-settings-panel-appearance')).toBe(true);
    expect([...document.querySelectorAll('sc-settings [role="tab"]')].map(tab => tab.textContent)).toEqual(['Apparence', 'IA', 'Plugins', 'Raccourcis']);
    expect(status).not.toHaveBeenCalled();
  });
});
