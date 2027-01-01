import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import type { PanelPoint, Plugin, PluginManifest } from '../../backend/generated';
import { createSimulation } from '../../backend/simulation/simulation';
import { fr as texts } from '../../i18n/fr';
import type { Activate, EditorPanel, EditorPlace, PanelPlace, PluginApi, SettingsDialog, View, WelcomeScreen } from '../../plugins/api';

// The window with plugins of the test: their modules are functions, and nothing of them is on a disk.

const first = 'Chapitres/01 - Le départ.md';

const find = <T extends Element = HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`No element matches ${selector}`);
  return element;
};
const visible = (selector: string) => document.querySelector<HTMLElement>(selector)?.checkVisibility() ?? false;
const appears = (selector: string) => expect.poll(() => visible(selector)).toBe(true);
const disappears = (selector: string) => expect.poll(() => visible(selector)).toBe(false);
const hasFocus = (selector: string) => expect.poll(() => document.activeElement === document.querySelector(selector)).toBe(true);
const text = 'sc-document:not([hidden]) .km-editor__content';
const written = () => find(text).textContent;
const notice = () => (visible('.sc-app__notice') ? find('.sc-app__notice p').textContent : undefined);

const shortcut = (key: string) => userEvent.keyboard(`{Control>}{Shift>}${key}{/Shift}{/Control}`);

const manifest = (id: string, changes: Partial<PluginManifest>): PluginManifest => ({
  id,
  version: '1.0.0',
  api: 1,
  app: '0.1.0',
  name: `Plugin ${id}`,
  description: '',
  main: 'main.js',
  styles: [],
  needs: [],
  textTypes: [],
  views: [],
  panels: [],
  bar: [],
  settings: [],
  welcome: [],
  shortcuts: [],
  editorPanels: [],
  files: {},
  ...changes,
});

const panel = (id: string, label: string, side: PanelPoint['side'], under = false): PanelPoint => ({ id, label, icon: 'list', side, under, shortcuts: [] });

/** Fills an element with a button, that says how many times it was filled and emptied. */
const button = (name: string, steps: string[] = [], view: Partial<View> = {}) => ({
  mount: (element: HTMLElement) => {
    steps.push(`fill ${name}`);
    element.innerHTML = `<button type="button" id="test-${name}">${name}</button>`;
    Object.assign(find(`#test-${name}`).style, { color: 'inherit', background: 'none' });
    return () => {
      steps.push(`empty ${name}`);
      element.replaceChildren();
    };
  },
  focus: () => find(`#test-${name}`).focus(),
  ...view,
});

const cards = (view: Partial<View> = {}, steps?: string[]): [PluginManifest, Activate] => [
  manifest('cards', { views: [{ id: 'cards', label: 'Cartes', icon: 'tag', shortcut: 'Mod-Shift-l' }] }),
  api => api.registerView('cards', button('cards', steps, view)),
];

const view = '#sc-app-view-cards--cards';

/** With a panel at the right. */
const notes = (steps?: string[]): [PluginManifest, Activate] => [
  manifest('notes', { panels: [panel('list', 'Notes', 'right')] }),
  api => api.registerPanel('list', button('list', steps)),
];

/** The application with these plugins, once its project is open with its first document, or in its view. */
const mount = async (plugins: [PluginManifest, Activate | undefined][], { backend = createSimulation(), patience = 10_000, ready = text } = {}) => {
  const installed: Plugin[] = plugins.map(([manifest]) => ({ id: manifest.id, version: manifest.version, name: manifest.name, state: { kind: 'ready', manifest } }));
  const [project] = await backend.projects.recent();
  if (!localStorage.getItem(`sc-tabs:${project.id}`)) localStorage.setItem(`sc-tabs:${project.id}`, JSON.stringify({ paths: [first], front: first }));
  const app = document.createElement('sc-app');
  backend.controls.setPlugins(installed);
  app.backend = backend;
  const imports: string[] = [];
  app.pluginLoader = {
    importModule: async address => {
      imports.push(address);
      return { activate: plugins.find(([{ id }]) => address.startsWith(`/plugins/${id}/`))![1] };
    },
    addStyle: async () => () => {},
    patience,
  };
  document.body.replaceChildren(app);
  await customElements.whenDefined('sc-app');
  await app.componentOnReady();
  await appears(ready);
  return { app, backend, imports, project };
};

const writes = async () => {
  await appears(text);
  await userEvent.click(find(text));
  await userEvent.keyboard('{Control>}{End}{/Control} Encore.');
  await expect.poll(written).toMatch(/Encore\.$/);
};

const violations = async () => {
  const { violations } = await axe.run(document.body, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] });
  return violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ html }) => html).join(' ')}`).filter(problem => !problem.startsWith('label-content-name-mismatch'));
};

describe('a view', () => {
  it('takes the place of the tree and of the text with its shortcut, which goes back to what was there', async () => {
    const steps: string[] = [];
    const { imports } = await mount([cards({}, steps)]);
    await hasFocus(text);
    const kept = [find('sc-documents'), find('sc-document')];
    expect(visible('.sc-app__views')).toBe(true);
    expect(find('[data-view=""]').getAttribute('aria-pressed')).toBe('true');
    expect(imports).toEqual([]);

    await userEvent.keyboard('Avant. ');
    await shortcut('L');
    await hasFocus('#test-cards');
    expect([visible(view), visible('.sc-app__side.--left'), visible('sc-editor'), visible('sc-splitter.--left')]).toEqual([true, false, false, false]);
    expect(find('[data-view="cards--cards"]').getAttribute('aria-pressed')).toBe('true');
    expect(find('h1').checkVisibility()).toBe(true);

    // The keys of the tabs do nothing to a text that is not seen.
    await userEvent.keyboard('{Control>}w{/Control}');
    await shortcut('L');
    await hasFocus(text);
    expect(visible('.sc-app__side.--left')).toBe(true);
    await userEvent.keyboard('Après. ');
    await expect.poll(written).toContain('Avant. Après. ');
    await userEvent.keyboard('{Control>}z{/Control}');
    await expect.poll(written).not.toContain('Après. ');
    await userEvent.keyboard('{Control>}z{/Control}');
    await expect.poll(written).not.toContain('Avant. ');
    expect([find('sc-documents'), find('sc-document')]).toEqual(kept);

    await shortcut('L');
    await hasFocus('#test-cards');
    expect(steps).toEqual(['fill cards']);
  });

  it('has an icon in the bar, even when it asks for one that is not drawn', async () => {
    const image = (icon: string) => getComputedStyle(find(`[data-view="${icon}--view"] ds-icon`), '::before').maskImage;
    const named = (icon: string): [PluginManifest, undefined] => [manifest(icon, { views: [{ id: 'view', label: icon, icon, shortcut: null }] }), undefined];
    await mount([named('list-bullet'), named('no-such-icon')]);
    await expect.poll(() => image('no-such-icon')).toMatch(/^url/);
    expect(image('list-bullet')).toMatch(/^url/);
    expect(image('list-bullet')).not.toBe(image('no-such-icon'));
  });

  it('is chosen in the bar, with the mouse or the keyboard', async () => {
    await mount([cards()]);
    await userEvent.click(find('[data-view="cards--cards"]'));
    await hasFocus('#test-cards');
    find('[data-view=""]').focus();
    await userEvent.keyboard('{Enter}');
    await hasFocus(text);
  });

  it('is found again at the next start of its project', async () => {
    const { backend } = await mount([cards()]);
    await shortcut('L');
    await hasFocus('#test-cards');
    await mount([cards()], { backend, ready: '#test-cards' });
    await hasFocus('#test-cards');
    expect(visible('sc-editor')).toBe(false);
    await shortcut('L');
    await writes();
  });

  it('goes with its project, and another one has its own', async () => {
    const steps: string[] = [];
    const { backend, project } = await mount([cards({}, steps)]);
    await shortcut('L');
    await hasFocus('#test-cards');
    backend.controls.chooseFolder('Roman', { 'Notes.md': 'Il pleut.\n' });
    await userEvent.keyboard('{Control>}{Shift>}O{/Shift}{/Control}');
    await userEvent.click(page.getByRole('option', { name: texts.openFolder }));
    await expect.poll(() => find('h1').textContent).toBe('Roman');
    await disappears(view);
    expect(steps).toEqual(['fill cards', 'empty cards']);

    await userEvent.keyboard('{Control>}{Shift>}O{/Shift}{/Control}');
    await appears(`#sc-projects-${project.id}`);
    await userEvent.click(find(`#sc-projects-${project.id}`));
    await hasFocus('#test-cards');
    expect(steps).toEqual(['fill cards', 'empty cards', 'fill cards']);
  });

  it('stays when it could not be saved, also for the project and the window', async () => {
    let saved = false;
    const save = vi.fn(async () => saved);
    const { backend } = await mount([cards({ save })]);
    await shortcut('L');
    await hasFocus('#test-cards');
    await shortcut('L');
    await expect.poll(() => save.mock.calls.length).toBe(1);
    await userEvent.keyboard('{Control>}{Shift>}O{/Shift}{/Control}');
    await userEvent.click(page.getByRole('option', { name: texts.closeProject }));
    await expect.poll(() => save.mock.calls.length).toBe(2);
    await disappears('sc-projects');
    await hasFocus('#test-cards');
    backend.controls.cancelNextDialog();
    backend.controls.requestClose();
    await expect.poll(() => save.mock.calls.length).toBe(3);
    expect([visible(view), backend.controls.isWindowClosed()]).toEqual([true, false]);

    saved = true;
    await shortcut('L');
    await hasFocus(text);
  });

  it('gives its place back to a document that cannot be saved', async () => {
    const { app, backend } = await mount([cards()]);
    await writes();
    vi.spyOn(app.backend!.documents, 'write').mockRejectedValue({ code: 'diskFailed', detail: 'plein' });
    await userEvent.keyboard(' Plus.');
    await shortcut('L');
    await hasFocus('#test-cards');
    backend.controls.cancelNextDialog();
    backend.controls.requestClose();
    await appears('sc-document:not([hidden]) .sc-document__choice');
    expect([visible(view), visible(text)]).toEqual([false, true]);
    await hasFocus(text);
  });

  it.each(['no-preference', 'reduce'] as const)('has the keyboard when the application starts again in it, the motion being %s', async motion => {
    await commands.reduceMotion(motion);
    const { backend } = await mount([cards()]);
    await shortcut('L');
    await hasFocus('#test-cards');
    await mount([cards()], { backend, ready: view });
    await hasFocus('#test-cards');
    // A plugin that never takes it: it is on the view, and not lost.
    await mount([cards({ focus: undefined })], { backend, ready: view });
    await new Promise(done => setTimeout(done, 300));
    expect(document.activeElement).toBe(find(view));
  });

  it('gives its place back to a document that it released, and that has no other place', async () => {
    const { app } = await mount([cards()]);
    await shortcut('L');
    await hasFocus('#test-cards');
    const card = await find<HTMLScEditorElement>('sc-editor').store.use('Notes/Idées.txt');
    vi.spyOn(app.backend!.documents, 'write').mockRejectedValue({ code: 'diskFailed', detail: 'plein' });
    card.edit('Une carte.');
    card.release();
    await hasFocus(text);
    expect(visible(view)).toBe(false);
    expect(written()).toBe('Une carte.');
    expect(find('.sc-tab__name[aria-selected="true"]').title).toBe('Notes/Idées.txt');
  });

  it('lets the focus mode, Escape and the right panel work around it', async () => {
    await mount([cards(), notes()]);
    await shortcut('L');
    await hasFocus('#test-cards');
    await shortcut('F');
    await disappears('.sc-app__bar');
    await hasFocus('#test-cards');
    expect(visible(view)).toBe(true);
    await userEvent.keyboard('{Escape}');
    await appears('.sc-app__bar');
    await hasFocus('#test-cards');
    await shortcut('M');
    await appears('.sc-app__side.--right');
    expect(visible(view)).toBe(true);
    // The documents are with the text.
    await shortcut('D');
    await appears('.sc-app__side.--left');
    await hasFocus(text);
  });

  it('keeps the width of the documents while they are hidden', async () => {
    await mount([cards(), notes()]);
    const width = () => Math.round(find('.sc-app__side.--left').getBoundingClientRect().width);
    const before = width();
    await shortcut('L');
    await shortcut('M');
    await appears('.sc-app__side.--right');
    find('sc-splitter.--right').focus();
    await userEvent.keyboard('{End}');
    await expect.poll(() => Math.round(find('.sc-app__side.--right').getBoundingClientRect().width)).toBe(480);
    await shortcut('M');
    await shortcut('L');
    await hasFocus(text);
    expect(width()).toBe(before);
  });

  it('works in a narrow window', async () => {
    await page.viewport(700, 700);
    await mount([cards(), notes()]);
    await shortcut('L');
    await hasFocus('#test-cards');
    await shortcut('M');
    await hasFocus('#test-list');
    await userEvent.keyboard('{Escape}');
    await hasFocus('#test-cards');
    await shortcut('D');
    await hasFocus('.sc-app__side.--left');
    expect(visible(text)).toBe(true);
    await userEvent.keyboard('{Escape}');
    await disappears('.sc-app__side.--left');
    await expect.poll(() => document.activeElement !== document.body).toBe(true);
  });
});

describe('the panels', () => {
  const panels = (steps: string[] = []): [PluginManifest, Activate] => [
    manifest('notes', {
      panels: [panel('list', 'Notes', 'right'), panel('more', 'Fiches', 'right'), panel('plan', 'Plan', 'left'), panel('goal', 'Objectif', 'left', true)],
    }),
    api => {
      for (const id of ['list', 'more', 'plan', 'goal']) api.registerPanel(id, button(id, steps));
    },
  ];
  const tabs = (side: 'left' | 'right') => [...document.querySelectorAll(`.sc-app__side.--${side} [role="tab"]`)].map(({ textContent }) => textContent);
  const right = 'button[data-panel="right"]';

  it('share a side, one at a time, with the arrows', async () => {
    const steps: string[] = [];
    await mount([panels(steps)]);
    await shortcut('M');
    await appears('#test-list');
    expect([tabs('left'), tabs('right')]).toEqual([
      ['Documents', 'Plan'],
      ['Notes', 'Fiches'],
    ]);
    expect(find('.sc-app__side.--right').getAttribute('aria-label')).toBe(texts.rightPanel);
    // Under the documents, without a tab.
    await appears('#test-goal');
    expect(steps.sort()).toEqual(['fill goal', 'fill list']);

    find('#sc-app-tab-notes--list').focus();
    await userEvent.keyboard('{ArrowRight}');
    await hasFocus('#sc-app-tab-notes--more');
    await appears('#test-more');
    expect([visible('#test-list'), find(right).getAttribute('aria-label')]).toEqual([false, 'Fiches']);
    await userEvent.keyboard('{Tab}');
    await hasFocus('#test-more');
    const [list, more] = [find('#test-list'), find('#test-more')];
    // Its shortcut folds the side, whatever is seen there.
    await shortcut('M');
    await disappears('#test-more');
    await hasFocus(right);
    await shortcut('M');
    await appears('#test-more');
    find('#sc-app-tab-notes--more').focus();
    await userEvent.keyboard('{ArrowRight}');
    await appears('#test-list');
    expect([find('#test-list'), find('#test-more')]).toEqual([list, more]);
    expect(steps.sort()).toEqual(['fill goal', 'fill list', 'fill more']);
  });

  it.each(['fails', 'goes away'])('leaves no mark on the button of its side when one that waited %s', async reason => {
    let place!: PanelPlace;
    const mark = () => find('button[data-panel="left"]').dataset.waiting;
    await mount([
      [
        manifest('notes', { panels: [panel('goal', 'Objectif', 'left', true)] }),
        api =>
          api.registerPanel('goal', {
            mount: (_, given) => {
              place = given;
              place.setWaiting('Un objectif attend.');
              if (reason === 'fails') throw new Error('no');
            },
          }),
      ],
    ]);
    await expect.poll(() => !!place).toBe(true);
    await shortcut('D');
    await disappears('.sc-app__side.--left');
    if (reason === 'fails') await expect.poll(notice).toContain(texts.pluginFailed('Plugin notes'));
    else {
      await expect.poll(mark).toBe('true');
      find('.sc-app__under').remove();
    }
    await expect.poll(mark).toBeUndefined();
    // What it still says changes nothing.
    place.setWaiting('Encore un.');
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(mark()).toBeUndefined();
  });

  it('are found again at the next start', async () => {
    const { backend } = await mount([panels()]);
    await shortcut('M');
    await userEvent.click(find('#sc-app-tab-notes--more'));
    await userEvent.click(find('#sc-app-tab-notes--plan'));
    await appears('#test-plan');
    await mount([panels()], { backend });
    await appears('#test-more');
    await appears('#test-plan');
    expect([visible('sc-documents'), visible('#test-list'), visible('#test-goal')]).toEqual([false, false, true]);
    // Without its plugin, the panel of the application is there, and nothing at the right.
    await mount([], { backend });
    expect([visible('sc-documents'), document.querySelector('.--right')]).toEqual([true, null]);
    await mount([panels()], { backend });
    await appears('#test-more');
  });

  it('keep what they show while the project changes, also over the text of a narrow window', async () => {
    await page.viewport(700, 700);
    const steps: string[] = [];
    const { backend, project } = await mount([notes(steps), cards()]);
    backend.controls.chooseFolder('Roman', { 'Notes.md': 'Il pleut.\n' });
    let list: Element | undefined;
    for (const choose of [
      () => userEvent.click(page.getByRole('option', { name: texts.openFolder })),
      async () => {
        await appears(`#sc-projects-${project.id}`);
        await userEvent.click(find(`#sc-projects-${project.id}`));
      },
    ]) {
      const before = find('h1').textContent;
      await shortcut('M');
      await hasFocus('#test-list');
      list ??= find('#test-list');
      await shortcut('O');
      await choose();
      await expect.poll(() => find('h1').textContent).not.toBe(before);
      await disappears('.sc-app__side.--right');
    }
    expect([find('#test-list'), steps]).toEqual([list, ['fill list']]);
  });

  it('are alone at the right without a tab: the side has the name of the panel', async () => {
    await mount([notes()]);
    await userEvent.click(find(right));
    await appears('#test-list');
    expect(tabs('right')).toEqual([]);
    expect(find('.sc-app__side.--right').getAttribute('aria-label')).toBe('Notes');
    expect(find('.sc-app__side.--right [id^="sc-app-panel"]').getAttribute('role')).toBeNull();
    expect(await violations()).toEqual([]);
  });

  it('get the keyboard when they cover the text', async () => {
    await page.viewport(700, 700);
    await mount([panels()]);
    await shortcut('M');
    await hasFocus('#test-list');
    await userEvent.click(find('#sc-app-tab-notes--more'));
    await shortcut('M');
    await disappears('.sc-app__side.--right');
    await shortcut('M');
    await hasFocus('#test-more');
  });
});

describe('without a panel at the right', () => {
  /** What the window has there. */
  const rightSide = () => [...document.querySelectorAll('.--right, [data-panel="right"]')];

  it.each([1280, 700])('a view has the whole window, of %i pixels, and the keyboard stays in it', async width => {
    await page.viewport(width, 700);
    await mount([cards()]);
    await shortcut('L');
    await hasFocus('#test-cards');
    expect(rightSide()).toEqual([]);
    expect(find(view).getBoundingClientRect().width).toBe(width);
    await shortcut('M');
    await hasFocus('#test-cards');
    await shortcut('F');
    await disappears('.sc-app__bar');
    await shortcut('M');
    await hasFocus('#test-cards');
    expect([rightSide(), find(view).getBoundingClientRect().width]).toEqual([[], width]);
    await shortcut('F');
    await shortcut('L');
    await hasFocus(text);
  });

  it('the settings do not list its shortcut', async () => {
    const listed = async () => {
      await userEvent.click(find('[data-settings]'));
      await userEvent.click(find('#sc-settings-tab-shortcuts'));
      const all = [...document.querySelectorAll('.sc-settings__shortcuts dt')].map(({ firstChild }) => firstChild!.textContent);
      await userEvent.keyboard('{Escape}');
      return all.includes(texts.settings.shortcuts.window.rightPanel);
    };
    await mount([cards()]);
    expect(await listed()).toBe(false);
    await mount([notes()]);
    expect(await listed()).toBe(true);
  });
});

describe('a line of the bar', () => {
  it('starts its plugin after the first display, and its panel with it', async () => {
    const started: unknown[] = [];
    await mount([
      [
        manifest('radio', { bar: [{ id: 'line', label: 'Radio' }], panels: [panel('radio', 'Radio', 'right')] }),
        api => {
          started.push(find('sc-app').classList.contains('hydrated'));
          api.registerBar('line', button('line'));
          api.registerPanel('radio', button('radio'));
        },
      ],
    ]);
    await appears('.sc-app__bar #test-line');
    expect(started).toEqual([true]);
    await expect.poll(() => !!document.querySelector('#test-radio')).toBe(true);
    expect(visible('#test-radio')).toBe(false);
    const radio = find('#test-radio');
    await shortcut('F');
    await disappears('#test-line');
    await shortcut('F');
    await appears('#test-line');
    expect(find('#test-radio')).toBe(radio);
  });
});

describe('the settings', () => {
  it('have the sections of the plugins after those of the application', async () => {
    const steps: string[] = [];
    await mount([[manifest('cards', { settings: [{ id: 'cards', label: 'Cartes' }] }), api => api.registerSettings('cards', button('section', steps))]]);
    await userEvent.click(find('[data-settings]'));
    await hasFocus('#sc-settings-tab-appearance');
    expect(steps).toEqual([]);
    await userEvent.keyboard('{End}');
    await hasFocus('#sc-settings-tab-cards--cards');
    await appears('#test-section');
    await userEvent.keyboard('{Tab}{Tab}');
    await hasFocus('#test-section');
    await userEvent.keyboard('{Escape}');
    await hasFocus(text);
    expect(steps).toEqual(['fill section', 'empty section']);
    await userEvent.click(find('[data-settings]'));
    await hasFocus('#sc-settings-tab-cards--cards');
  });

  it('stay while a section has native dialogs open', async () => {
    let section!: SettingsDialog;
    await mount([
      [
        manifest('cards', { settings: [{ id: 'cards', label: 'Cartes' }] }),
        api => api.registerSettings('cards', { mount: (element, settings) => (section = settings) && button('section').mount(element) }),
      ],
    ]);
    await userEvent.click(find('[data-settings]'));
    await userEvent.click(find('#sc-settings-tab-cards--cards'));
    await appears('#test-section');
    section.setBusy(true);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(find('.sc-settings__close'));
    expect(visible('#test-section')).toBe(true);
    section.setBusy(false);
    await expect.poll(async () => (await userEvent.keyboard('{Escape}'), visible('sc-settings'))).toBe(false);
  });

  it.each(['fails', 'goes away'])('can be closed when the section that is busy %s', async reason => {
    await mount([
      [
        manifest('cards', { settings: [{ id: 'cards', label: 'Cartes' }] }),
        api =>
          api.registerSettings('cards', {
            mount: (_, settings) => {
              settings.setBusy(true);
              if (reason === 'fails') throw new Error('no');
            },
          }),
      ],
    ]);
    await userEvent.click(find('[data-settings]'));
    await userEvent.click(find('#sc-settings-tab-cards--cards'));
    if (reason === 'fails') await appears('#sc-settings-panel-cards--cards .sc-plugin-zone__failed');
    else {
      await userEvent.keyboard('{Escape}');
      expect(visible('sc-settings')).toBe(true);
      find('#sc-settings-panel-cards--cards sc-plugin-zone').remove();
    }
    await expect.poll(async () => (await userEvent.keyboard('{Escape}'), visible('sc-settings'))).toBe(false);
  });
});

describe('a panel in the text', () => {
  const key = '[data-panel="stats--words"]';
  const second = 'Chapitres/02 - La traversée.md';

  /** One that takes the place of the text, and gives it back. `change`: what it does in another way. */
  const stats = (change: (place: EditorPlace) => Partial<EditorPanel> = () => ({}), given: (place: EditorPlace) => void = () => {}): [PluginManifest, Activate] => [
    manifest('stats', { editorPanels: [{ id: 'words', label: 'Statistiques', icon: 'list', shortcut: 'Mod-Shift-u' }] }),
    api => {
      let panel: Partial<EditorPanel>;
      api.registerEditorPanel('words', {
        mount: (element, place) => {
          given(place);
          let isOpen = false;
          panel = {
            focus: () => find('#test-words').focus(),
            toggle: async () => {
              isOpen = !isOpen;
              place.setOpen(isOpen);
              place.cover(isOpen ? place.document : undefined);
              await place.focusText();
            },
            ...change(place),
          };
          return button('words').mount(element);
        },
        toggle: () => panel.toggle!(),
        focus: () => panel.focus!(),
      });
    },
  ];

  /** With two documents, the first one in front. */
  const open = async (plugin: [PluginManifest, Activate], options = {}) => {
    const backend = createSimulation();
    const [{ id }] = await backend.projects.recent();
    localStorage.setItem(`sc-tabs:${id}`, JSON.stringify({ paths: [first, second], front: first }));
    const mounted = await mount([plugin], { backend, ...options });
    await hasFocus(text);
    return mounted;
  };

  it('takes the place of the text of its document with its button or its shortcut, and gives it back', async () => {
    let place!: EditorPlace;
    const { imports } = await open(stats(undefined, given => (place = given)));
    expect([imports, find(key).getAttribute('aria-expanded'), document.querySelector('#test-words')]).toEqual([[], 'false', null]);
    await userEvent.keyboard('Avant. ');
    await userEvent.click(find(key));
    await hasFocus('#test-words');
    expect([visible(text), find(key).getAttribute('aria-expanded')]).toEqual([false, 'true']);
    // All the height that the text had.
    expect(find('.sc-editor__panel').getBoundingClientRect().height).toBeGreaterThan(400);
    expect(place.button.contains(find(key))).toBe(true);

    // The text of another document is there, and its own goes on.
    await userEvent.click(find(`[role="tab"][title="${second}"]`));
    await hasFocus(text);
    expect(find('[role="tab"][aria-selected="true"]').title).toBe(second);
    await userEvent.click(find(`[role="tab"][title="${first}"]`));
    await hasFocus('#test-words');

    await shortcut('U');
    await hasFocus(text);
    expect(find(key).getAttribute('aria-expanded')).toBe('false');
    await userEvent.keyboard('Après. ');
    await expect.poll(written).toContain('Avant. Après. ');
  });

  it('reads the document, and replaces what it read in one step to undo', async () => {
    let place!: EditorPlace;
    await open(stats(undefined, given => (place = given)));
    await shortcut('U');
    await hasFocus('#test-words');
    await shortcut('U');
    await hasFocus(text);
    const page = place.document!;
    expect([page.path, page.name, place.documents.includes(page)]).toEqual([first, '01 - Le départ', true]);
    const read = (await page.read())!;
    expect(read).toMatchObject({ type: 'markdown', asIs: false, readonly: false, inCode: false, selected: { empty: true } });
    await userEvent.keyboard('Un ');
    expect(await page.replace('# Rien', { expected: read.text })).toBe(false);
    expect(await page.replace('# Tout', { expected: (await page.read())!.text })).toBe(true);
    await expect.poll(written).toBe('Tout');
    await userEvent.keyboard('{Control>}z{/Control}');
    await expect.poll(written).toContain('Un Le départ');

    const words = find(`${text} h1`).firstChild!;
    getSelection()!.setBaseAndExtent(words, 0, words, 2);
    await expect.poll(async () => (await page.read())!.selected.value).toBe('Un');
    const { selected } = (await page.read())!;
    expect(await page.replace('Deux', { selection: selected })).toBe(true);
    await expect.poll(written).toContain('Deux Le départ');
    expect(await page.replace('Trois', { selection: selected })).toBe(false);
    // What the editor would write, and what it cannot keep.
    expect(await place.rewrite('* un\u0007\n* deux', read)).toEqual({ text: '- un\n- deux' });
    expect(await place.rewrite('* un\n* deux', { type: 'markdown', asIs: true })).toEqual({ text: '* un\n* deux' });
  });

  it('knows the documents, and what changes them', async () => {
    let place!: EditorPlace;
    const heard = vi.fn();
    const { backend, project } = await open(stats(undefined, given => void (place = given).onChange(heard)));
    await shortcut('U');
    await hasFocus('#test-words');
    await shortcut('U');
    await hasFocus(text);
    const page = place.document!;
    await userEvent.click(find(`[role="tab"][title="${second}"]`));
    await expect.poll(() => place.document?.path).toBe(second);
    await expect.poll(() => place.documents.map(({ path }) => path)).toEqual([first, second]);
    await expect.poll(() => heard.mock.calls.length).toBeGreaterThan(0);

    heard.mockClear();
    backend.controls.writeFile(first, '# Ailleurs\n');
    await expect.poll(() => heard.mock.calls.length).toBeGreaterThan(0);
    await expect.poll(async () => (await page.read())?.text).toBe('# Ailleurs');
    await backend.documents.move(project.id, first, 'Chapitres/03.md');
    await find<HTMLScEditorElement>('sc-editor').entryMoved(first, 'Chapitres/03.md');
    expect([page.path, page.name]).toEqual(['Chapitres/03.md', '03']);
    await page.show();
    await hasFocus(text);
    expect(place.document).toBe(page);
    await userEvent.keyboard('{Control>}w{/Control}');
    await expect.poll(() => place.documents.length).toBe(1);
    expect([await page.read(), await page.replace('Rien', { expected: '# Ailleurs' })]).toEqual([undefined, false]);
  });

  const broken = () => {
    throw new Error('no');
  };
  it.each<[string, (place: EditorPlace) => Partial<EditorPanel>]>([
    ['is filled', broken],
    ['opens', place => ({ toggle: () => (place.cover(place.document), broken()) })],
    ['opens, later', place => ({ toggle: async () => (place.setOpen(true), place.cover(place.document), await place.focusText(), broken()) })],
    ['never ends to open', place => ({ toggle: () => (place.cover(place.document), new Promise(() => {})) })],
    ['gets the keyboard', () => ({ focus: broken })],
    ['hears of a change', place => ({ toggle: () => (place.cover(place.document), void place.onChange(broken), find<HTMLScEditorElement>('sc-editor').openDocument(first)) })],
  ])('that fails when it %s leaves the text, where one can write, and can be tried again', async (_, change) => {
    let fails = true;
    let late!: EditorPlace;
    await open(
      stats(
        place => (fails ? change(place) : {}),
        place => (late ??= place),
      ),
      { patience: 300 },
    );
    await shortcut('U');
    await expect.poll(notice).toContain(texts.pluginFailed('Plugin stats'));
    await hasFocus(text);
    expect([find(key).getAttribute('aria-expanded'), document.querySelector('#test-words')]).toEqual(['false', null]);
    // What it still does changes nothing.
    late.cover(late.document);
    late.setOpen(true);
    await userEvent.keyboard('Encore. ');
    await expect.poll(written).toContain('Encore. ');
    expect(find(key).getAttribute('aria-expanded')).toBe('false');

    fails = false;
    await shortcut('U');
    await hasFocus('#test-words');
    await shortcut('U');
    await hasFocus(text);
  });

  it('that is slow to start does not take the keyboard from where the user went', async () => {
    let start!: () => void;
    const [declared, activate] = stats();
    await open([declared, api => new Promise<void>(resolve => (start = () => resolve(activate(api) as void)))]);
    await shortcut('U');
    await expect.poll(() => !!start).toBe(true);
    await userEvent.keyboard('Pendant. ');
    await expect.poll(written).toContain('Pendant. ');
    find('.ds-tree__item').focus();
    start();
    await expect.poll(() => document.querySelector('#test-words')).not.toBeNull();
    await new Promise(resolve => setTimeout(resolve, 100));
    expect([document.activeElement === find('.ds-tree__item'), visible(text)]).toEqual([true, true]);
  });

  it('waits for a text that is read here, and its shortcut for the text to be seen', async () => {
    const toggle = vi.fn();
    const backend = createSimulation();
    const [{ id }] = await backend.projects.recent();
    const scene = 'Scénario/La gare.fountain';
    localStorage.setItem(`sc-tabs:${id}`, JSON.stringify({ paths: [first, scene], front: scene }));
    await mount([stats(() => ({ toggle })), cards()], { backend, ready: '.sc-editor__missing' });
    expect(find<HTMLButtonElement>(key).disabled).toBe(true);
    expect(find(key).getAttribute('aria-description')).toBe(texts.panelNeedsText);
    await userEvent.click(find(`[role="tab"][title="${first}"]`));
    await hasFocus(text);
    expect([find<HTMLButtonElement>(key).disabled, find(key).getAttribute('aria-description')]).toEqual([false, null]);
    await shortcut('U');
    await expect.poll(() => toggle.mock.calls.length).toBe(1);

    await shortcut('L');
    await appears(view);
    await shortcut('U');
    await shortcut('L');
    await hasFocus(text);
    await userEvent.keyboard('{Control>},{/Control}');
    await appears('sc-settings');
    await shortcut('U');
    await userEvent.click(find('#sc-settings-tab-shortcuts'));
    await expect.poll(() => find('#sc-settings-panel-shortcuts').textContent).toContain('Statistiques');
    await userEvent.keyboard('{Escape}');
    await hasFocus(text);
    expect(toggle.mock.calls.length).toBe(1);
  });

  it('leaves nothing beside the tabs without its plugin', async () => {
    await mount([cards()]);
    await hasFocus(text);
    expect([...find('.sc-editor__tabs').children].map(({ className }) => className)).toEqual(['sc-editor__list', 'sc-editor__words']);
    await shortcut('U');
    await userEvent.keyboard('Encore. ');
    await expect.poll(written).toContain('Encore. ');
  });
});

describe('the welcome screen', () => {
  const offers = (activate: Activate): [PluginManifest, Activate] => [manifest('samples', { welcome: [{ id: 'model', label: 'Partir d’un modèle…' }] }), activate];
  const leave = async () => {
    await shortcut('O');
    await userEvent.click(page.getByRole('option', { name: texts.closeProject }));
    await appears('[data-welcome="samples--model"]');
  };

  it('starts a plugin when its button is pressed, and opens the project that it gives', async () => {
    let screen!: WelcomeScreen;
    const steps: string[] = [];
    const { backend, imports, project } = await mount([
      offers(api => api.registerWelcome('model', { mount: (element, given) => ((screen = given), button('model', steps).mount(element)) })),
    ]);
    await leave();
    expect(imports).toEqual([]);
    await userEvent.click(find('[data-welcome="samples--model"]'));
    await appears('#test-model');
    screen.close();
    await disappears('#test-model');
    await hasFocus('[data-welcome="samples--model"]');
    await userEvent.keyboard('{Enter}');
    await appears('#test-model');
    screen.openProject(await backend.projects.reopen(project.id));
    await appears(text);
    expect(steps).toEqual(['fill model', 'empty model', 'fill model', 'empty model']);
  });

  it('opens a project as usual while a plugin is slow, or when it fails', async () => {
    await mount([offers(() => new Promise<never>(() => {}))], { patience: 500 });
    await leave();
    await userEvent.click(find('[data-welcome="samples--model"]'));
    await appears('ds-alert p');
    await hasFocus('[data-welcome="samples--model"]');
    await userEvent.keyboard('{Enter}');
    await userEvent.click(find('.sc-welcome__project'));
    await appears(text);
    await writes();
  });
});

describe('the shortcuts', () => {
  it('of a panel are listed with it, on one line for what does the same thing, and nothing else gets their keys', async () => {
    const key = (id: string, label: string, keys: string) => ({ id, label, keys });
    const listening = { ...panel('list', 'Écoute', 'right'), shortcuts: [key('one', 'Lire', 'Space'), key('two', 'Lire', 'c'), key('three', 'Plus fort', 'Alt-p')] };
    await mount([
      [manifest('notes', { panels: [listening] }), api => api.registerPanel('list', button('list'))],
      [manifest('other', { shortcuts: [key('up', 'Monter', 'Alt-p')] }), api => api.registerShortcut('up', () => {})],
    ]);
    await userEvent.click(find('[data-settings]'));
    await userEvent.click(find('#sc-settings-tab-shortcuts'));
    const { inPanel, refused } = texts.settings.shortcuts.plugins;
    const groups = [...document.querySelectorAll('.sc-settings__section:has(.sc-settings__shortcuts)')].slice(-2).map(group => ({
      title: group.querySelector('h3')!.textContent,
      note: group.querySelector(':scope > p')?.textContent,
      rows: [...group.querySelectorAll('dl > div')].map(row => [...row.querySelectorAll('dt, kbd')].map(({ textContent }) => textContent)),
    }));
    expect(groups).toEqual([
      { title: 'Plugin other', note: undefined, rows: [[`Monter${refused('Plus fort')}`, 'Alt+P']] },
      {
        title: 'Écoute',
        note: inPanel,
        rows: [
          ['Lire', 'Espace', 'C'],
          ['Plus fort', 'Alt+P'],
        ],
      },
    ]);
  });

  it('run, except those that something has already, which the settings tell', async () => {
    const pressed: string[] = [];
    const declared = (id: string, ...keys: string[]): [PluginManifest, Activate] => [
      manifest(id, { shortcuts: keys.map((keys, index) => ({ id: `s${index}`, label: `Geste ${id} ${index}`, keys })) }),
      api => keys.forEach((_, index) => api.registerShortcut(`s${index}`, () => void pressed.push(`${id} ${index}`))),
    ];
    await mount([declared('one', 'Mod-Shift-g', 'Shift-Mod-f', 'Mod-b'), declared('two', 'Ctrl-Shift-g')]);
    await shortcut('G');
    await expect.poll(() => pressed).toEqual(['one 0']);
    await userEvent.keyboard('{Control>}b{/Control}');
    await shortcut('F');
    await disappears('.sc-app__bar');
    await shortcut('F');

    await userEvent.click(find('[data-settings]'));
    await hasFocus('#sc-settings-tab-appearance');
    await shortcut('G');
    await userEvent.click(find('#sc-settings-tab-shortcuts'));
    const refused = [...document.querySelectorAll('.sc-settings__shortcuts dt:has(p)')].map(element => [element.firstChild!.textContent, element.lastChild!.textContent]);
    const { refused: because } = texts.settings.shortcuts.plugins;
    expect(refused).toEqual([
      ['Geste one 1', because(texts.settings.shortcuts.window.focusMode)],
      ['Geste one 2', because('Gras')],
      ['Geste two 0', because('Geste one 0')],
    ]);
    expect(pressed).toEqual(['one 0']);
  });
});

describe('a question', () => {
  /** With what the plugin of the view is given. */
  const mountAsking = async () => {
    let api!: PluginApi;
    await mount([
      [
        cards()[0],
        given => {
          api = given;
          cards()[1](given);
        },
      ],
    ]);
    await shortcut('L');
    await hasFocus('#test-cards');
    return api;
  };

  it('is asked with the look of the application, one after the other, and gives the keyboard back', async () => {
    const api = await mountAsking();
    const answers = [api.confirm({ title: 'Vider\u00a0?', text: 'Tout partira.', action: 'Vider' }), api.confirm({ title: 'Encore\u00a0?', action: 'Oui', dismiss: 'Non' })];
    await expect.poll(() => document.activeElement?.textContent?.trim()).toBe(texts.cancel);
    expect(await violations()).toEqual([]);
    // Nothing of the window runs behind it.
    await shortcut('L');
    await userEvent.keyboard('{Tab}{Enter}');
    expect(await answers[0]).toBe(true);
    await expect.poll(() => document.activeElement?.textContent?.trim()).toBe('Non');
    await userEvent.keyboard('{Escape}');
    expect(await answers[1]).toBe(false);
    await hasFocus('#test-cards');
  });

  it('takes one answer: what comes before it is out of the page is not for the next one', async () => {
    const api = await mountAsking();
    /** Two answers before the page is made again. */
    const answerTwice = () => {
      const dialog = find<HTMLDialogElement>('sc-question dialog');
      find('sc-question [data-answer="confirm"]').click();
      // The next key goes to what is under it.
      expect(dialog.open).toBe(false);
      expect(document.activeElement?.id).toBe('test-cards');
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    };
    const isAsked = (title: string) => expect.poll(() => document.querySelector('sc-question dialog[open] h2')?.textContent).toBe(title);

    const answers = ['Vider', 'Supprimer'].map(title => api.confirm({ title, action: 'Oui' }));
    await isAsked('Vider');
    answerTwice();
    expect(await answers[0]).toBe(true);
    await isAsked('Supprimer');
    answerTwice();
    expect(await answers[1]).toBe(true);
    await disappears('sc-question');
    await hasFocus('#test-cards');
  });
});

describe('a plugin that fails', () => {
  const failed = texts.pluginFailed('Plugin cards');

  it('leaves a window where one can write, and can be tried again', async () => {
    let fails = true;
    const { backend } = await mount([
      cards({
        mount: element => {
          element.append('half');
          if (fails) throw new Error('boom');
          element.innerHTML = '<button id="test-cards">cards</button>';
        },
      }),
    ]);
    await shortcut('L');
    await expect.poll(notice).toContain(failed);
    await disappears(view);
    await hasFocus(text);
    await writes();
    fails = false;
    await shortcut('L');
    await hasFocus('#test-cards');
    fails = true;
    await mount(
      [
        cards({
          mount: () => {
            throw new Error('boom');
          },
        }),
      ],
      { backend },
    );
    await expect.poll(notice).toContain(failed);
    await writes();
  });

  it('does not keep the user in its view when it cannot get the keyboard nor save', async () => {
    const boom = () => {
      throw new Error('boom');
    };
    await mount([cards({ focus: boom, save: async () => boom() })]);
    await shortcut('L');
    await hasFocus(view);
    await expect.poll(notice).toContain(failed);
    await userEvent.click(find(`button[aria-label="${texts.dismiss}"]`));
    await shortcut('L');
    await hasFocus(text);
  });

  it('that never starts, or never saves, is not waited for', async () => {
    const forever = () => new Promise<never>(() => {});
    await mount([cards({ save: forever }), [manifest('slow', { views: [{ id: 'slow', label: 'Lente', icon: 'list', shortcut: 'Mod-Shift-u' }] }), forever]], { patience: 500 });
    await shortcut('U');
    await hasFocus('#sc-app-view-slow--slow');
    // Nothing to save yet: left at once.
    await shortcut('U');
    await hasFocus(text);
    await expect.poll(notice).toContain(texts.pluginFailed('Plugin slow'));
    await userEvent.click(find(`button[aria-label="${texts.dismiss}"]`));
    await shortcut('L');
    await hasFocus('#test-cards');
    await shortcut('L');
    await hasFocus(text);
  });

  it('tells it in its panel and in its section, which the others go on without', async () => {
    const [broken] = [manifest('broken', { settings: [{ id: 'main', label: 'Panne' }], panels: [panel('side', 'Panne', 'right')] })];
    await mount([[broken, undefined], cards()]);
    await shortcut('M');
    await expect.poll(() => find('#sc-app-panel-broken--side').textContent).toBe(texts.pluginFailed('Plugin broken'));
    await userEvent.click(find('[data-settings]'));
    await userEvent.click(find('#sc-settings-tab-broken--main'));
    await expect.poll(() => find('#sc-settings-panel-broken--main').textContent).toBe(texts.pluginFailed('Plugin broken'));
    await userEvent.keyboard('{Escape}');
    await shortcut('L');
    await hasFocus('#test-cards');
  });

  it('during a start that never ended is left out of the next one, not of the one after', async () => {
    const { backend } = await mount([cards()]);
    await shortcut('L');
    await hasFocus('#test-cards');
    const left = localStorage.getItem('sc-start');
    expect(left).not.toBeNull();
    document.body.replaceChildren();
    // As when a plugin stopped the page, and the user ended the application.
    localStorage.setItem('sc-start', left!);
    const safe = await mount([cards()], { backend });
    expect(notice()).toBe(texts.startedWithoutPlugins);
    expect([safe.imports, visible('.sc-app__views')]).toEqual([[], false]);
    await writes();
    const { app } = await mount([cards()], { backend, ready: '#test-cards' });
    // Closed as usual, the start is over.
    app.backend!.window.close = async () => {};
    backend.controls.requestClose();
    await expect.poll(() => localStorage.getItem('sc-start')).toBeNull();
    await mount([cards()], { backend, ready: '#test-cards' });
  });
});

describe('a change of the plugins', () => {
  const plugins = texts.settings.plugins;

  it('saves the view and the documents, then loads again on the settings, without what the plugin added', async () => {
    const steps: string[] = [];
    const [added, activate] = cards({ save: async () => steps.push('save') > 0 });
    const withSection: [PluginManifest, Activate] = [
      { ...added, settings: [{ id: 'main', label: 'Cartes' }] },
      async api => {
        await activate(api);
        api.registerSettings('main', button('main'));
      },
    ];
    const { app, backend } = await mount([withSection]);
    const { write } = backend.documents;
    backend.documents.write = (...args) => {
      steps.push('write');
      return write(...args);
    };
    app.reload = () => {
      window.dispatchEvent(new Event('pagehide'));
      steps.push(`reload ${localStorage.getItem('sc-start') ?? 'as usual'}`);
    };
    await shortcut('L');
    await hasFocus('#test-cards');
    (await find<HTMLScEditorElement>('sc-editor').store.use(first)).edit('Du haut de la carte.');
    await userEvent.click(find('[data-settings]'));
    await userEvent.click(find('#sc-settings-tab-cards--main'));
    await appears('#test-main');
    await userEvent.click(find('#sc-settings-tab-plugins'));
    await appears('[data-plugin="cards"] [data-action="remove"]');
    await userEvent.click(find('[data-plugin="cards"] [data-action="remove"]'));
    await appears('sc-settings-plugins [data-answer="confirm"]');
    await userEvent.click(find('sc-settings-plugins [data-answer="confirm"]'));
    await expect.poll(() => steps).toEqual(['save', 'write', 'reload as usual']);
    expect(await backend.plugins.list()).toEqual([]);

    await mount([], { backend, ready: 'sc-settings-plugins' });
    await expect.poll(() => find('.sc-settings-plugins__news').textContent).toBe(plugins.wasRemoved('Plugin cards'));
    expect(find('.sc-settings__tabs [aria-selected="true"]').id).toBe('sc-settings-tab-plugins');
    expect([...document.querySelectorAll('.sc-settings__tabs [role="tab"]')].map(tab => tab.textContent)).toEqual(Object.values(texts.settings.tabs));
    await userEvent.keyboard('{Escape}');
    await appears(text);
    expect(written()).toBe('Du haut de la carte.');
  });

  it('is refused while the view cannot be saved', async () => {
    const { app, backend } = await mount([cards({ save: async () => false })]);
    app.reload = vi.fn();
    await shortcut('L');
    await hasFocus('#test-cards');
    await userEvent.click(find('[data-settings]'));
    await userEvent.click(find('#sc-settings-tab-plugins'));
    await appears('[data-plugin="cards"] [role="switch"]');
    await userEvent.click(find('[data-plugin="cards"] [role="switch"]'));
    await expect.poll(() => find('[data-failure="installed-cards"]').textContent).toContain(plugins.unsaved);
    expect(app.reload).not.toHaveBeenCalled();
    expect((await backend.plugins.list())[0].state.kind).toBe('ready');
  });

  it('is possible after a start without them, which says where', async () => {
    localStorage.setItem('sc-start', 'never ended');
    const { app, backend, imports } = await mount([cards()]);
    app.reload = vi.fn();
    expect(notice()).toContain(`«\u00a0${texts.settings.tabs.plugins}\u00a0»`);
    await userEvent.click(find('[data-settings]'));
    await userEvent.click(find('#sc-settings-tab-plugins'));
    await appears('[data-plugin="cards"] [role="switch"]');
    expect(visible('[data-plugin="cards"] [data-action="remove"]')).toBe(true);
    await userEvent.click(find('[data-plugin="cards"] [role="switch"]'));
    await expect.poll(() => vi.mocked(app.reload!).mock.calls.length).toBe(1);
    expect((await backend.plugins.list())[0].state.kind).toBe('off');
    expect(imports).toEqual([]);
  });
});

describe('the window with a plugin', () => {
  const all: [PluginManifest, Activate] = [
    manifest('all', {
      views: [{ id: 'view', label: 'Cartes', icon: 'tag', shortcut: 'Mod-Shift-l' }],
      panels: [panel('right', 'Notes', 'right'), panel('left', 'Plan', 'left'), panel('under', 'Objectif', 'left', true)],
      bar: [{ id: 'line', label: 'Radio' }],
    }),
    api => {
      api.registerView('view', button('view'));
      for (const id of ['right', 'left', 'under']) api.registerPanel(id, button(id));
      api.registerBar('line', button('line'));
    },
  ];

  it.each(['light', 'dark'] as const)('keeps the rules of accessibility, in the %s mode', async mode => {
    await commands.emulateColorScheme(mode);
    await mount([all]);
    await shortcut('M');
    await appears('#test-right');
    await appears('#test-line');
    expect(await violations()).toEqual([]);
    await shortcut('L');
    await hasFocus('#test-view');
    expect(await violations()).toEqual([]);
    expect([...document.querySelectorAll('main')].filter(main => main.checkVisibility()).length).toBe(1);
  });

  it('fits in the smallest window', async () => {
    await page.viewport(320, 256);
    await mount([all]);
    await appears('#test-line');
    const bar = find('.sc-app__bar').getBoundingClientRect();
    expect(document.documentElement.scrollWidth).toBe(320);
    for (const element of document.querySelectorAll<HTMLElement>('.sc-app__bar button')) {
      if (!element.checkVisibility()) continue;
      const box = element.getBoundingClientRect();
      expect([box.left >= bar.left, box.right <= bar.right, box.bottom <= bar.bottom], element.outerHTML).toEqual([true, true, true]);
    }
  });
});

it('adds nothing to the window, nor to what it loads, without a plugin that is ready', async () => {
  const before = performance.getEntriesByType('resource').length;
  const { app } = await mount([]);
  await new Promise(done => setTimeout(done, 200));
  const loaded = performance.getEntriesByType('resource').slice(before);
  expect(loaded.filter(({ name }) => /plugin/.test(name))).toEqual([]);
  expect(app.querySelector('.sc-app__views, .sc-app__tabs, sc-plugin-zone, .sc-app__view')).toBeNull();
  expect(localStorage.getItem('sc-start')).toBeNull();
});
