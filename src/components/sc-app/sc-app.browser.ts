import { describe, expect, it } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { rightSideLoader, withRightSide } from '../../../test/plugins/right-side';
import type { Backend } from '../../backend/backend';
import type { Theme } from '../../backend/generated';
import { createSimulation, type Simulation } from '../../backend/simulation/simulation';
import { fr as texts } from '../../i18n/fr';

type StencilElement = HTMLElement & { componentOnReady: () => Promise<unknown> };

const find = <T extends Element = HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`No element matches ${selector}`);
  return element;
};

const button = (label: string) => find(`button[aria-label="${label}"]`);
const content = () => find('.km-editor__content');
const panel = (side: 'left' | 'right') => find(`.sc-app__side.--${side}`);
const separator = (side: 'left' | 'right') => find(`sc-splitter.--${side}`);
const visible = (selector: string) => document.querySelector<HTMLElement>(selector)?.checkVisibility() ?? false;
const width = (element: Element) => Math.round(element.getBoundingClientRect().width);
const hasFocus = (element: () => Element) => expect.poll(() => document.activeElement === element()).toBe(true);

/** The application on a new element, with this backend; by default, the simulation of the page. */
const append = async (backend?: Backend) => {
  const app = document.createElement('sc-app');
  app.backend = backend;
  app.pluginLoader = rightSideLoader();
  document.body.replaceChildren(app);
  await customElements.whenDefined('sc-app');
  await (app as unknown as StencilElement).componentOnReady();
  return app;
};

const first = 'Chapitres/01 - Le départ.md';

/** The application once the last project is open with its first document, the keyboard in its text. */
const mount = async (backend: Backend = createSimulation()) => {
  const [project] = await backend.projects.recent();
  localStorage.setItem(`sc-tabs:${project.id}`, JSON.stringify({ paths: [first], front: first }));
  const app = await append(backend);
  await expect.poll(() => document.querySelector('.km-editor__content h1')?.textContent).toBe('Le départ');
  await hasFocus(content);
  return app;
};

const shortcut = (key: string) => userEvent.keyboard(`{Control>}{Shift>}${key}{/Shift}{/Control}`);

/** Closes the project from the chooser. */
const closeProject = async () => {
  await userEvent.keyboard('{Control>}{Shift>}O{/Shift}{/Control}');
  await userEvent.click(page.getByRole('option', { name: texts.closeProject }));
};

const style = (selector: string, property: 'backgroundColor' | 'color') => getComputedStyle(find(selector))[property];

/** The colors of the page, of the panels and of the components of k-meleon. */
const colors = () => ({
  page: style('body', 'backgroundColor'),
  text: style('body', 'color'),
  panel: style('.sc-app__side.--left', 'backgroundColor'),
  editor: style('km-editor', 'backgroundColor'),
  editorText: style('km-editor', 'color'),
  toolbar: style('km-toolbar', 'backgroundColor'),
});

const light = {
  page: 'rgb(251, 248, 241)',
  text: 'rgb(43, 39, 33)',
  panel: 'rgb(244, 239, 228)',
  editor: 'rgb(251, 248, 241)',
  editorText: 'rgb(43, 39, 33)',
  toolbar: 'rgb(251, 248, 241)',
};

const dark = {
  page: 'rgb(29, 27, 24)',
  text: 'rgb(228, 221, 207)',
  panel: 'rgb(37, 35, 32)',
  editor: 'rgb(29, 27, 24)',
  editorText: 'rgb(228, 221, 207)',
  toolbar: 'rgb(29, 27, 24)',
};

const radio = (value: Theme) => find<HTMLInputElement>(`[name="sc-settings-theme"][value="${value}"]`);
const openSettings = async () => {
  await userEvent.click(button(texts.settings.title));
  await hasFocus(() => find('sc-settings [role="tab"][aria-selected="true"]'));
};

/** The longest line of the longest paragraph of the text, in characters. */
const measure = () => {
  const paragraph = content().querySelector('p')!;
  paragraph.textContent = 'Il pleuvait sur la gare comme il pleut dans les romans, et le contrôleur avait l’air très fatigué. '.repeat(8);
  const range = document.createRange();
  const node = paragraph.firstChild!;
  const lines = new Map<number, number>();
  for (let index = 0; index < node.textContent!.length; index++) {
    range.setStart(node, index);
    range.setEnd(node, index + 1);
    const top = Math.round(range.getClientRects()[0].top);
    lines.set(top, (lines.get(top) ?? 0) + 1);
  }
  return Math.max(...lines.values());
};

const noHorizontalScroll = () => [document.documentElement, find('.sc-app__page'), find('sc-app')].every(element => element.scrollWidth <= element.clientWidth);

describe('sc-app', () => {
  describe('at start', () => {
    it.each([false, true])('opens the last project, with the documents beside a centred column of 65 to 75 characters, a panel at the right: %s', async hasRight => {
      await mount(hasRight ? withRightSide() : undefined);
      expect(visible('.sc-app__side.--right')).toBe(false);
      await shortcut('M');
      await expect.poll(() => visible('.sc-app__side.--right')).toBe(hasRight);
      expect(find('h1').textContent).toBe('Le dernier train');
      expect([visible('.sc-app__side.--left'), visible('km-toolbar')]).toEqual([true, true]);
      const page = find('.sc-app__page').getBoundingClientRect();
      const column = content().querySelector('p')!.getBoundingClientRect();
      expect(column.left - page.left).toBeGreaterThan(8);
      expect(Math.abs(column.left - page.left - (page.right - column.right))).toBeLessThanOrEqual(1);
      const toolbar = find('km-toolbar').getBoundingClientRect();
      expect([toolbar.left, toolbar.right]).toEqual([page.left, page.right]);
      // The application takes the window, and only the zones scroll.
      expect(find('sc-app').getBoundingClientRect().height).toBe(window.innerHeight);
      if (hasRight) await commands.drag('sc-splitter.--right', 800);
      expect(measure()).toBeGreaterThanOrEqual(65);
      expect(measure()).toBeLessThanOrEqual(76);
    });

    it('falls back to the welcome screen with a message when the last project is missing', async () => {
      const { backend } = await mount();
      backend!.projects.reopen = () => Promise.reject({ code: 'projectMissing' });
      await append(backend);
      await expect.poll(() => visible('sc-welcome .sc-welcome__project')).toBe(true);
      expect(find('ds-alert').textContent).toContain(texts.reopenFailed('Le dernier train'));
      expect(visible('ds-alert')).toBe(true);
      expect(visible('.sc-app__side.--left')).toBe(false);
      // The message takes no focus; its button closes it.
      expect(document.activeElement).toBe(document.body);
      await userEvent.click(button(texts.dismiss));
      await expect.poll(() => visible('ds-alert')).toBe(false);
    });
  });

  describe('the welcome screen', () => {
    it('closes the project and opens one again, with the keyboard only', async () => {
      await mount();
      find('.sc-app__switcher').focus();
      await userEvent.keyboard('{Enter}');
      await hasFocus(() => find('.sc-projects__search'));
      // The last option.
      await userEvent.keyboard('{ArrowUp}{Enter}');
      await hasFocus(() => find('sc-welcome ds-trigger'));
      expect(find('h1').textContent).toBe(texts.appName);
      expect(find('ds-field label').textContent).toContain(texts.newProject);

      // Past the project of GitHub, the name of a new one.
      await userEvent.keyboard('{Tab}{Tab}');
      await userEvent.keyboard('Nouvelles{Enter}');
      await expect.poll(() => find('h1').textContent).toBe('Nouvelles');
      await hasFocus(() => find('.sc-editor__empty'));
    });

    it('asks for the name of a new project', async () => {
      await mount();
      await closeProject();
      await hasFocus(() => find('sc-welcome ds-trigger'));
      await userEvent.click(find('sc-welcome .sc-welcome__create ds-trigger'));
      await expect.poll(() => find('ds-field').textContent).toContain(texts.projectNameMissing);
    });

    it('takes up a recent project', async () => {
      await mount();
      await closeProject();
      await userEvent.click(find('.sc-welcome__project'));
      await expect.poll(() => find('h1').textContent).toBe('Le dernier train');
      await hasFocus(content);
    });
  });

  describe('the panels', () => {
    it('fold and unfold with the pointer, and leave the keyboard in the text', async () => {
      await mount();
      await userEvent.click(button(texts.documents));
      expect(visible('.sc-app__side.--left')).toBe(false);
      await hasFocus(content);
      await userEvent.click(button(texts.documents));
      expect(visible('.sc-app__side.--left')).toBe(true);
    });

    it('fold and unfold with the shortcuts, from the text, without losing the keyboard', async () => {
      await mount(withRightSide());
      await shortcut('M');
      await shortcut('D');
      await shortcut('M');
      await expect.poll(() => [visible('.sc-app__side.--left'), visible('.sc-app__side.--right')]).toEqual([false, false]);
      await hasFocus(content);
      await shortcut('M');
      await expect.poll(() => visible('.sc-app__side.--right')).toBe(true);

      // From inside the panel that folds, the keyboard goes to its button.
      panel('right').focus();
      await shortcut('M');
      await hasFocus(() => button('Notes'));
    });

    it('are resized with the pointer, within their bounds', async () => {
      await mount(withRightSide());
      const start = width(panel('left'));
      await commands.drag('sc-splitter.--left', 60);
      await expect.poll(() => width(panel('left'))).toBe(start + 60);
      await commands.drag('sc-splitter.--left', 900);
      await expect.poll(() => width(panel('left'))).toBe(Number(separator('left').getAttribute('aria-valuemax')));
      await commands.drag('sc-splitter.--left', -900);
      await expect.poll(() => width(panel('left'))).toBe(200);

      await shortcut('M');
      await expect.poll(() => visible('.sc-app__side.--right')).toBe(true);
      const right = width(panel('right'));
      await commands.drag('sc-splitter.--right', -40);
      await expect.poll(() => width(panel('right'))).toBe(right + 40);
    });

    it('are resized and folded with the keyboard, on their separator', async () => {
      await mount();
      const start = width(panel('left'));
      separator('left').focus();
      await userEvent.keyboard('{ArrowRight}{ArrowRight}');
      await expect.poll(() => width(panel('left'))).toBe(start + 32);
      await userEvent.keyboard('{Home}');
      await expect.poll(() => width(panel('left'))).toBe(200);
      expect(separator('left').getAttribute('aria-valuenow')).toBe('200');
      await userEvent.keyboard('{Enter}');
      await expect.poll(() => visible('.sc-app__side.--left')).toBe(false);
      expect(separator('left').getAttribute('aria-valuenow')).toBe('0');
      await hasFocus(() => separator('left'));
      await userEvent.keyboard('{Enter}');
      await expect.poll(() => width(panel('left'))).toBe(200);
      await userEvent.keyboard('{End}');
      await expect.poll(() => width(panel('left'))).toBe(420);
    });

    it('can be pulled back with the pointer once folded', async () => {
      await mount();
      await userEvent.click(button(texts.documents));
      await commands.drag('sc-splitter.--left', 260);
      await expect.poll(() => width(panel('left'))).toBeGreaterThanOrEqual(250);
    });

    it('are found again as they were left at the next start', async () => {
      const { backend } = await mount(withRightSide());
      await commands.drag('sc-splitter.--left', 50);
      await shortcut('M');
      const left = width(panel('left'));
      await mount(backend);
      expect(width(panel('left'))).toBe(left);
      expect(visible('.sc-app__side.--right')).toBe(true);
    });
  });

  describe('the focus mode', () => {
    it('leaves only the text and the way out, and keeps the keyboard in the text', async () => {
      await mount(withRightSide());
      await userEvent.click(button(texts.focusMode));
      await expect.poll(() => [visible('header'), visible('.sc-app__side.--left'), visible('km-toolbar'), visible('sc-splitter')]).toEqual([false, false, false, false]);
      expect(visible(`button[aria-label="${texts.leaveFocusMode}"]`)).toBe(true);
      await hasFocus(content);
      await userEvent.keyboard('{End} encore');
      expect(content().querySelector('h1')!.textContent).toBe('Le départ encore');

      // Escape in the text is the editor's.
      await userEvent.keyboard('{Escape}');
      expect(visible('header')).toBe(false);

      await userEvent.click(button(texts.leaveFocusMode));
      await expect.poll(() => [visible('header'), visible('.sc-app__side.--left'), visible('.sc-app__side.--right'), visible('km-toolbar')]).toEqual([true, true, false, true]);
      await hasFocus(content);
    });

    it('is entered and left with the keyboard: its shortcut, its button, Escape outside the text', async () => {
      await mount();
      await shortcut('F');
      await expect.poll(() => visible('header')).toBe(false);
      await hasFocus(content);
      await shortcut('F');
      await expect.poll(() => visible('header')).toBe(true);
      await hasFocus(content);

      button(texts.focusMode).focus();
      await userEvent.keyboard('{Enter}');
      await expect.poll(() => visible('header')).toBe(false);
      await hasFocus(content);

      button(texts.leaveFocusMode).focus();
      // The first Escape closes the tooltip of the button, the next one leaves the mode.
      await userEvent.keyboard('{Escape}{Escape}');
      await expect.poll(() => visible('header')).toBe(true);
      await hasFocus(content);
    });

    it('takes the keyboard out of the toolbar it hides', async () => {
      await mount();
      await expect.poll(() => document.querySelector('km-toolbar button')).not.toBeNull();
      find('km-toolbar button').focus();
      await shortcut('F');
      await hasFocus(content);
    });
  });

  it('never moves nor remakes the zones: what plays keeps playing, the keyboard stays', async () => {
    await mount(withRightSide());
    await shortcut('M');
    await expect.poll(() => visible('#test-note')).toBe(true);
    const removed: Node[] = [];
    const observer = new MutationObserver(records => records.forEach(record => removed.push(...record.removedNodes)));
    for (const parent of ['sc-app', '.sc-app__workspace']) observer.observe(find(parent), { childList: true });
    const note = find('#test-note');
    await shortcut('M');
    await shortcut('F');
    await shortcut('F');
    await page.viewport(720, 480);
    await page.viewport(1280, 800);
    await closeProject();
    await userEvent.click(find('.sc-welcome__project'));
    await expect.poll(() => visible('.sc-app__workspace')).toBe(true);
    observer.disconnect();
    expect(removed.filter(node => node.contains(note))).toEqual([]);
    expect(find('#test-note')).toBe(note);
  });

  describe('the theme', () => {
    it('follows the system, unless the user chose light or dark', async () => {
      await mount();
      await openSettings();
      expect(radio('system').checked).toBe(true);
      expect(colors()).toEqual(light);
      await commands.emulateColorScheme('dark');
      await expect.poll(colors).toEqual(dark);

      await userEvent.click(radio('light'));
      await expect.poll(colors).toEqual(light);
      await userEvent.click(radio('dark'));
      await commands.emulateColorScheme('light');
      await expect.poll(colors).toEqual(dark);

      // With the keyboard: the arrows of a group of radios.
      radio('dark').focus();
      await userEvent.keyboard('{ArrowRight}');
      await expect.poll(() => radio('system').checked).toBe(true);
      await expect.poll(colors).toEqual(light);
    });

    it('is kept, and applies to the welcome screen too', async () => {
      const { backend } = await mount();
      await openSettings();
      await userEvent.click(radio('dark'));
      await expect.poll(async () => (await backend!.settings.read()).preferences.theme).toBe('dark');
      await userEvent.keyboard('{Escape}');
      await closeProject();
      await append(backend);
      await expect.poll(() => visible('sc-welcome ds-trigger')).toBe(true);
      await openSettings();
      expect(radio('dark').checked).toBe(true);
      expect(style('body', 'backgroundColor')).toBe(dark.page);
    });
  });

  describe('a narrow window', () => {
    it.each([
      [720, 480],
      // The same window at 200 % of zoom.
      [360, 240],
    ])('of %i by %i pixels gives the text its whole width', async (w, h) => {
      await page.viewport(w, h);
      await mount();
      expect([visible('.sc-app__side.--left'), visible('.sc-app__side.--right'), visible('sc-splitter')]).toEqual([false, false, false]);
      expect(width(find('.sc-app__page'))).toBe(w);
      expect(noHorizontalScroll()).toBe(true);
      // Every button of the bar is inside the window, also with a wider font or a longer name.
      for (const spacing of ['normal', '1em']) {
        find('.sc-app__project').style.letterSpacing = spacing;
        expect(noHorizontalScroll()).toBe(true);
        for (const element of document.querySelectorAll('header button')) {
          const { left, right } = element.getBoundingClientRect();
          expect([left >= 0, right <= w]).toEqual([true, true]);
        }
      }
      await shortcut('F');
      await expect.poll(() => visible('header')).toBe(false);
      expect(noHorizontalScroll()).toBe(true);
      const exit = button(texts.leaveFocusMode).getBoundingClientRect();
      expect(content().querySelector('p')!.getBoundingClientRect().right).toBeLessThanOrEqual(exit.left);
    });

    it('opens one panel at a time over the text, and gives the keyboard back', async () => {
      await page.viewport(720, 480);
      await mount(withRightSide());
      const text = width(find('.sc-app__page'));
      await shortcut('D');
      await expect.poll(() => visible('.sc-app__side.--left')).toBe(true);
      await hasFocus(() => panel('left'));
      expect(width(find('.sc-app__page'))).toBe(text);
      await userEvent.keyboard('{Escape}');
      await expect.poll(() => visible('.sc-app__side.--left')).toBe(false);
      await hasFocus(content);

      await userEvent.click(button(texts.documents));
      await userEvent.click(button('Notes'));
      expect([visible('.sc-app__side.--left'), visible('.sc-app__side.--right')]).toEqual([false, true]);
      await userEvent.click(find('.sc-app__scrim'), { position: { x: 40, y: 200 } });
      await expect.poll(() => visible('.sc-app__side.--right')).toBe(false);
    });

    it('closes the panel when the keyboard goes to the text', async () => {
      await page.viewport(720, 480);
      await mount();
      await shortcut('D');
      await hasFocus(() => panel('left'));
      content().focus();
      await expect.poll(() => visible('.sc-app__side.--left')).toBe(false);
    });

    it('finds the panels of the wide window again', async () => {
      await mount(withRightSide());
      await shortcut('M');
      await page.viewport(720, 480);
      await expect.poll(() => visible('.sc-app__side.--left')).toBe(false);
      await page.viewport(1280, 800);
      await expect.poll(() => [visible('.sc-app__side.--left'), visible('.sc-app__side.--right')]).toEqual([true, true]);
    });

    it('keeps the welcome screen whole', async () => {
      await page.viewport(360, 240);
      await mount();
      await closeProject();
      await hasFocus(() => find('sc-welcome ds-trigger'));
      expect(noHorizontalScroll()).toBe(true);
      expect(find('.sc-app__welcome').scrollWidth).toBeLessThanOrEqual(360);
    });
  });

  describe('without a panel at the right', () => {
    /** What the window has there, and an empty space that it would leave. */
    const rightSide = () => [
      document.querySelectorAll('.--right, [data-panel="right"]').length,
      window.innerWidth - Math.round(find('.sc-app__page').getBoundingClientRect().right),
    ];
    /** Every stop of Tab, from the first one to the end of the window. */
    const stops = async () => {
      find('header button').focus();
      const seen: Element[] = [];
      while (document.activeElement !== document.body && seen.length < 60) {
        seen.push(document.activeElement!);
        // In the text, Tab is for the editor.
        if (document.activeElement === content()) await userEvent.keyboard('{Escape}');
        await userEvent.keyboard('{Tab}');
      }
      return seen;
    };

    it.each([
      [1280, 800],
      [720, 480],
      [360, 240],
    ])('the text goes to the edge of a window of %i by %i pixels, and its shortcut does nothing', async (w, h) => {
      await page.viewport(w, h);
      await mount();
      expect(rightSide()).toEqual([0, 0]);
      const before = localStorage.getItem('sc-layout');
      await shortcut('M');
      await hasFocus(content);
      expect([rightSide(), visible('.sc-app__scrim'), localStorage.getItem('sc-layout')]).toEqual([[0, 0], false, before]);
      expect(noHorizontalScroll()).toBe(true);

      await shortcut('F');
      await expect.poll(() => visible('header')).toBe(false);
      await shortcut('M');
      await hasFocus(content);
      expect(rightSide()).toEqual([0, 0]);
      await shortcut('F');
      await expect.poll(() => visible('header')).toBe(true);
      await hasFocus(content);
    });

    it.each(['no-preference', 'reduce'] as const)('Tab goes through all the window up to the text, the motion being %s', async motion => {
      await commands.reduceMotion(motion);
      await mount();
      const seen = await stops();
      expect(seen.every(element => element.checkVisibility())).toBe(true);
      expect(seen).toEqual(expect.arrayContaining([button(texts.focusMode), find('.sc-app__switcher'), separator('left')]));
      expect(seen.at(-1)).toBe(content());
    });
  });

  describe('the tree and the text', () => {
    const node = (path: string) => document.querySelector<HTMLElement>(`.ds-tree__item[data-key="${path}"]`);
    const row = (path: string) => node(path)!.querySelector<HTMLElement>('.ds-tree__label')!;
    const tabs = () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].map(tab => tab.title);
    const choose = async (label: string) => {
      const choice = () => [...document.querySelectorAll<HTMLElement>('.sc-document__choice')].find(({ textContent }) => textContent === label);
      await expect.poll(choice).toBeTruthy();
      await userEvent.click(choice()!);
    };
    const start = async () => {
      // The simulation of the page, whose errors are those that its components know.
      const { backend } = await append();
      await expect.poll(() => node('Chapitres')).not.toBeNull();
      await userEvent.click(row('Chapitres'));
      await expect.poll(() => node(first)).not.toBeNull();
      await userEvent.click(row(first));
      await expect.poll(() => document.activeElement?.closest('sc-document')).toBeTruthy();
      return (backend as Simulation).controls;
    };

    it('open a new document, and follow its name and its trash', async () => {
      const { readFile } = await start();
      await userEvent.click(find('.sc-documents__header [data-action="new"]'));
      await userEvent.click(find('.sc-menu__item[data-id="new:markdown"]'));
      await expect.poll(() => document.activeElement?.matches('.ds-tree__input')).toBe(true);
      await userEvent.keyboard('Épilogue{Enter}');
      const [created, renamed] = ['Chapitres/Épilogue.md', 'Chapitres/Fin.md'];
      await expect.poll(tabs).toEqual([first, created]);
      await expect.poll(() => document.activeElement?.closest('sc-document:not([hidden])')).toBeTruthy();
      await userEvent.keyboard('Le quai est vide.');
      node(created)!.focus();
      await userEvent.keyboard('{F2}');
      await expect.poll(() => document.activeElement?.matches('.ds-tree__input')).toBe(true);
      await userEvent.keyboard('Fin{Enter}');
      await expect.poll(tabs).toEqual([first, renamed]);
      // What was not saved yet went with it.
      expect(new TextDecoder().decode(readFile(renamed)!)).toBe('Le quai est vide.\n');
      await hasFocus(() => node(renamed)!);
      await userEvent.keyboard('{Delete}');
      await expect.poll(() => document.querySelector('dialog [data-answer="confirm"]')).not.toBeNull();
      await userEvent.click(find('dialog [data-answer="confirm"]'));
      await expect.poll(tabs).toEqual([first]);
      await expect.poll(() => node(renamed)).toBeNull();
    });

    it('show the copy of a conflict, and a document created again', async () => {
      const { writeFile, removeEntry } = await start();
      await userEvent.keyboard('Moi. ');
      writeFile(first, '# Eux\n');
      await choose(texts.keepBoth);
      const copy = `${first.slice(0, -3)} (${texts.copyName(1)}).md`;
      await expect.poll(() => node(copy)?.getAttribute('aria-selected')).toBe('true');
      expect(row(copy).textContent).toBe(`01 - Le départ (${texts.copyName(1)})`);

      removeEntry(copy);
      await expect.poll(() => node(copy)).toBeNull();
      await choose(texts.recreate);
      await expect.poll(() => node(copy)?.getAttribute('aria-selected')).toBe('true');
    });
  });

  it('keeps a message clear of the way out of the focus mode', async () => {
    await mount();
    find('sc-editor').dispatchEvent(new CustomEvent('scError', { detail: { reason: { code: 'diskFailed', detail: 'plus de place' } } }));
    await expect.poll(() => visible('ds-alert')).toBe(true);
    await shortcut('F');
    await expect.poll(() => visible('header')).toBe(false);
    const exit = button(texts.leaveFocusMode).getBoundingClientRect();
    expect(button(texts.dismiss).getBoundingClientRect().right).toBeLessThanOrEqual(exit.left);
  });

  it('has the landmarks of a page', async () => {
    await mount(withRightSide());
    expect(find('header').querySelector('h1')).not.toBeNull();
    expect(panel('left').matches(`aside[aria-label="${texts.documents}"]`)).toBe(true);
    expect(panel('right').matches(`aside[aria-label="Notes"]`)).toBe(true);
    expect([...document.querySelectorAll('main')].filter(main => main.checkVisibility())).toHaveLength(1);
    // Every control has a name.
    const unnamed = [...document.querySelectorAll<HTMLElement>('sc-app button, sc-app input, [role="separator"][tabindex]')].filter(
      control => !control.closest('[aria-hidden="true"]') && !control.getAttribute('aria-label') && !control.textContent?.trim(),
    );
    expect(unnamed).toEqual([]);
  });

  it('loads the Markdown type of the editor, with its toolbar in French', async () => {
    await mount();
    expect(find('.km-editor__content strong').textContent).toBe('six heures');
    expect(find('km-toolbar').getAttribute('aria-label') ?? find('km-toolbar [role="toolbar"]').getAttribute('aria-label')).toBe('Mise en forme du texte');
  });

  it('loads everything from its own origin', async () => {
    await mount();
    const origins = performance.getEntriesByType('resource').map(({ name }) => new URL(name).origin);
    expect([...new Set(origins)]).toEqual([location.origin]);
  });
});
