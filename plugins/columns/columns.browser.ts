import { beforeEach, describe, expect, it } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import type { ProjectId } from '../../src/backend/generated';
import { createSimulation, type Simulation } from '../../src/backend/simulation/simulation';
import { problems } from '../../test/accessibility';
import { officialLoader, officialPlugins } from '../../test/plugins/official';
import { fr as texts } from './fr';

// A novel in the columns, in the whole window, with the plugin that `npm run build` made.

const part = 'Partie 1.md';
const chapter = 'Partie 1/Chapitre 1.md';
const long = 'Partie 1/Chapitre 1/Scène 1.md';
const second = 'Partie 1/Chapitre 1/Scène 2.md';
const other = 'Partie 2/Chapitre 3.md';
const film = 'Film.fountain';
const projectFile = '.scribouille/project.json';
const paragraph = 'Elle posa son sac, ouvrit les volets et regarda les bassins, où la lumière tombait à plat sans rien trouver à éclairer.';

const order = (entries: Record<string, { rank?: string; tags?: string[] }>) =>
  JSON.stringify({
    version: 1,
    tags: { done: { name: 'Fini', color: 'green' }, again: { name: 'À relire', color: 'orange' } },
    entries: { [part]: { rank: 'b', tags: ['done', 'again'] }, 'Partie 2': { rank: 'd' }, 'Notes': { rank: 'f' }, ...entries },
  });
const novel: Record<string, string | Uint8Array> = {
  [part]: '---\nétat: relu\n---\n\n# Le sel\n\nMaëlle arrive sur **l’île**.\n',
  [chapter]: '# La cabane\n\nLa clé, puis *la porte*.\n',
  [long]: `# La clé\n\n${Array.from({ length: 30 }, (_, index) => `${index + 1}. ${paragraph}`).join('\n\n')}\n`,
  [second]: 'Il n’y avait personne.\n',
  'Partie 1/Chapitre 2.md': '# Le sel gris\n\nAnselme arriva le mardi.\n',
  [other]: '# Grand vent\n\nLe bac ne vint pas.\n',
  'Notes/Lieux.txt': 'L’île\nLa saline\n',
  'Notes/Vieille lettre.txt': new Uint8Array([0xc0, 0x20, 0x62]),
  'Notes/Carte.png': new Uint8Array([0x89, 0x50]),
  'Notes/Vide.md': '',
  [film]: 'Title: La gare\n\nINT. GARE - NUIT\n\nJeanne attend.\n\nJEANNE\nIl est tard.\n',
  [projectFile]: order({}),
};

const find = <T extends Element = HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`No element matches ${selector}`);
  return element;
};
const visible = (selector: string) => document.querySelector<HTMLElement>(selector)?.checkVisibility() ?? false;
const appears = (selector: string) => expect.poll(() => visible(selector)).toBe(true);
const shortcut = (key: string) => userEvent.keyboard(`{Control>}{Shift>}${key}{/Shift}{/Control}`);
const press = (...keys: string[]) => userEvent.keyboard(keys.map(key => `{${key}}`).join(''));
const text = 'sc-editor sc-document:not([hidden]) .km-editor__content';
const view = '#sc-app-view-columns--columns';

const cards = () => [...document.querySelectorAll('columns-card')];
const card = (path: string) => cards().find(({ entry }) => entry.path === path);
/** The active card, which has the keyboard, and is the only one in the order of Tab. */
const isOn = (path: string) =>
  expect
    .poll(() => {
      const [active, ...others] = document.querySelectorAll<HTMLColumnsCardElement>('columns-card[tabindex="0"]');
      return !others.length && active === document.activeElement && active.ariaSelected === 'true' && active.entry.path;
    })
    .toBe(path);
const pageOf = (path: string) => card(path)?.querySelector<HTMLElement>('sc-document .km-editor__content');
/** What a card shows of its text, a line for each block. */
const shown = (path: string) => {
  const page = card(path)?.querySelector<HTMLElement>('.columns-card__page:not([hidden]) .km-editor__content');
  const blocks = page?.children ?? card(path)?.querySelectorAll('.columns-card__lines:not([hidden]) p, .columns-card__note') ?? [];
  return [...blocks].map(({ textContent }) => textContent).join('\n');
};
const shows = (path: string, part: string) => expect.poll(() => shown(path)).toContain(part);
const columns = () => [...document.querySelectorAll('.columns__column')].map(column => [...column.querySelectorAll('columns-card')].map(({ entry }) => entry.name));
/** Where the top of a card is in the window. */
const topOf = (path: string) => Math.round(card(path)!.getBoundingClientRect().top);

let backend: Simulation;
let project: ProjectId;

/** The window as it starts, with what the page kept. */
const start = async () => {
  const app = Object.assign(document.createElement('sc-app'), { backend, pluginLoader: officialLoader });
  document.body.replaceChildren(app);
  await customElements.whenDefined('sc-app');
  await app.componentOnReady();
};
const prepare = async (files: Record<string, string | Uint8Array> = novel, plugins = ['columns', 'screenplay']) => {
  backend = createSimulation();
  backend.controls.setPlugins(await officialPlugins(...plugins));
  backend.controls.chooseFolder('Les salines', files);
  project = (await backend.projects.open())!.id;
};
/** The window with this document in front, then the columns. */
const mount = async (front = chapter, files?: Record<string, string | Uint8Array>, plugins?: string[]) => {
  await prepare(files, plugins);
  localStorage.setItem(`sc-tabs:${project}`, JSON.stringify({ paths: [front], front }));
  await start();
  await expect.poll(() => document.activeElement?.matches(`${text}, .sc-editor__missing`)).toBe(true);
  await shortcut('L');
  await isOn(front);
};

beforeEach(() => localStorage.clear());

describe('the columns', () => {
  it('show the whole project, as the tree has it, from the document that is in front', async () => {
    await mount();
    expect(columns()).toEqual([
      ['Partie 1', 'Partie 2', 'Notes', 'Film'],
      ['Chapitre 1', 'Chapitre 2', 'Chapitre 3', 'Carte.png', 'Lieux', 'Vide', 'Vieille lettre'],
      ['Scène 1', 'Scène 2'],
    ]);
    // The active one unfolds, with its real formatting; the others have their first lines.
    await expect.poll(() => pageOf(chapter)?.querySelector('h1, em')?.textContent).toBe('La cabane');
    await shows(chapter, 'La cabane\nLa clé, puis la porte.');
    expect(pageOf(chapter)!.getAttribute('contenteditable')).toBe('false');
    expect(card(chapter)!.querySelector('km-toolbar')).toBeNull();
    await shows(part, 'Le sel\nMaëlle arrive sur l’île.');
    await shows('Notes/Lieux.txt', 'L’île\nLa saline');
    // The simulation of the test and the application each have their own class of errors: it is not known there.
    for (const [path, note] of [
      ['Partie 2', texts.noText],
      ['Notes/Carte.png', texts.notReadable],
      ['Notes/Vide.md', texts.emptyText],
      ['Notes/Vieille lettre.txt', 'notUtf8'],
    ])
      await shows(path, note);

    const lit = cards().filter(({ classList }) => classList.contains('--lit'));
    expect(lit.map(({ entry }) => entry.path)).toEqual([part, chapter, long, second]);
    // In front of each other.
    await expect.poll(() => [topOf(part), topOf(long)]).toEqual([topOf(chapter), topOf(chapter)]);
    expect(topOf(chapter)).toBeGreaterThan(100);
  });

  it('say where a card is, its name and its tags, and not its whole text', async () => {
    await mount(part);
    const attributes = (path: string) =>
      ['role', 'aria-level', 'aria-posinset', 'aria-setsize', 'aria-selected', 'aria-label', 'aria-description'].map(name => card(path)!.getAttribute(name));
    expect(attributes(part)).toEqual(['treeitem', '1', '1', '4', 'true', `Partie 1, ${texts.tags(['À relire', 'Fini'])}`, null]);
    expect(attributes('Partie 1/Chapitre 2.md')).toEqual(['treeitem', '2', '2', '2', 'false', 'Chapitre 2', null]);
    expect(attributes('Partie 2')).toEqual(['treeitem', '1', '2', '4', 'false', 'Partie 2', texts.noText]);
    expect(find('.columns__strip').getAttribute('role')).toBe('tree');
  });

  it('are accessible, in both modes and with a contrast theme', async () => {
    await mount();
    await expect.poll(() => card(chapter)!.querySelector('.columns-card__page')!.checkVisibility()).toBe(true);
    // As in the tree, a card has the name of its entry, and not of all it shows.
    const known = { 'label-content-name-mismatch': 'columns-card' };
    for (const scheme of ['light', 'dark'] as const) expect(await problems(scheme, known)).toEqual([]);
    await commands.forceColors('active');
    const border = (path: string) => getComputedStyle(card(path)!).borderInlineStart;
    expect(new Set([chapter, long, other].map(border)).size).toBe(3);
  });

  it('say that an empty project has no document, and show the first one', async () => {
    await prepare({});
    await start();
    await expect.poll(() => document.activeElement?.className).toBe('sc-editor__empty');
    await shortcut('L');
    await expect.poll(() => document.activeElement?.className).toBe('columns__empty');
    expect(document.activeElement!.textContent).toContain(texts.empty);
    expect(await problems('light')).toEqual([]);
    backend.controls.writeFile('Un.md', 'Le début.');
    await isOn('Un.md');
    backend.controls.removeEntry('Un.md');
    await expect.poll(() => document.activeElement?.className).toBe('columns__empty');
  });
});

describe('the keyboard', () => {
  it('goes through the cards, and comes back to the child it left', async () => {
    await mount(part);
    for (const [key, path] of [
      ['ArrowUp', part],
      ['ArrowRight', chapter],
      ['ArrowDown', 'Partie 1/Chapitre 2.md'],
      // To the next group, whose parent is then lit.
      ['ArrowDown', other],
      ['ArrowUp', 'Partie 1/Chapitre 2.md'],
      ['ArrowLeft', part],
      ['ArrowRight', 'Partie 1/Chapitre 2.md'],
      ['End', 'Notes/Vieille lettre.txt'],
      ['ArrowDown', 'Notes/Vieille lettre.txt'],
      ['ArrowRight', 'Notes/Vieille lettre.txt'],
      ['ArrowLeft', 'Notes'],
      ['ArrowLeft', 'Notes'],
      ['Home', part],
    ]) {
      await press(key);
      await isOn(path);
    }
  });

  it('leaves the other keys to who has them', async () => {
    await mount();
    const isTaken = (key: string, modifiers: KeyboardEventInit = {}) =>
      !document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers }));
    expect([isTaken('ArrowRight', { ctrlKey: true }), isTaken('ArrowDown', { altKey: true }), isTaken('F2'), isTaken('Delete'), isTaken('Tab')]).toEqual(Array(5).fill(false));
    await isOn(chapter);
    // At an end, the page has nothing to scroll either.
    await press('Home', 'ArrowLeft', 'Home');
    await isOn(part);
    expect([isTaken('ArrowUp'), isTaken('ArrowLeft')]).toEqual([true, true]);
  });

  it('opens a document in its tab, and finds the columns again on the one in front', async () => {
    await mount();
    await press('ArrowRight', 'ArrowDown');
    await isOn(second);
    await press('Enter');
    await expect.poll(() => document.activeElement === document.querySelector(text)).toBe(true);
    expect(visible(view)).toBe(false);
    await userEvent.keyboard('{Control>}{End}{/Control} Il y avait le vent.');
    await shortcut('L');
    await isOn(second);
    // Typed in its tab, and not yet on the disk.
    await shows(second, 'Il n’y avait personne. Il y avait le vent.');
    await press('ArrowUp');
    await shortcut('L');
    await expect.poll(() => visible(text)).toBe(true);
    await shortcut('L');
    await isOn(second);

    // What has no text has nothing to open.
    await press('ArrowLeft', 'ArrowLeft', 'ArrowDown', 'Enter');
    await isOn('Partie 2');
    await expect.poll(() => find('sc-app').textContent).toContain(texts.noText);
    expect(visible(view)).toBe(true);
  });

  it('reads a card that is longer than the window', async () => {
    await mount(long);
    await expect.poll(() => pageOf(long)?.checkVisibility()).toBe(true);
    const line = topOf(part);
    const bottom = () => card(long)!.getBoundingClientRect().bottom;
    expect(bottom()).toBeGreaterThan(800);
    await press('PageDown');
    await expect.poll(() => topOf(long)).toBeLessThan(line - 400);
    for (let times = 0; times < 6; times++) await press('PageDown');
    await expect.poll(bottom).toBeLessThan(800);
    // Only the card is read: the end of its text stays at the bottom, and its parents where they are.
    expect(bottom()).toBeGreaterThan(700);
    expect(topOf(part)).toBe(line);
    await isOn(long);
    for (let times = 0; times < 7; times++) await press('PageUp');
    await expect.poll(() => topOf(long)).toBe(line);
  });

  it('opens no page for the cards it only goes over', async () => {
    await mount(part);
    await expect.poll(() => document.querySelectorAll('columns-view sc-document')).toHaveLength(1);
    let opened = 0;
    const watch = new MutationObserver(changes => (opened += changes.flatMap(({ addedNodes }) => [...addedNodes]).filter(({ nodeName }) => nodeName === 'SC-DOCUMENT').length));
    watch.observe(find(view), { childList: true, subtree: true });
    const down = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    for (const key of ['ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown']) {
      down(key);
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }
    await isOn('Notes/Lieux.txt');
    await expect.poll(() => pageOf('Notes/Lieux.txt')?.checkVisibility()).toBe(true);
    expect(opened).toBe(1);
    watch.disconnect();
  });
});

describe('the mouse', () => {
  it('makes a card active, and opens it with a double click', async () => {
    await mount();
    await expect.poll(() => topOf(part)).toBe(topOf(chapter));
    const line = topOf(part);
    await userEvent.click(card(other)!);
    await isOn(other);
    expect(card('Partie 2')!.classList.contains('--lit')).toBe(true);
    await expect.poll(() => [topOf('Partie 2'), topOf(other)]).toEqual([line, line]);
    // The text of the active card can be selected: the keys go on from there.
    await userEvent.click(pageOf(other)!);
    await press('ArrowUp');
    await isOn('Partie 1/Chapitre 2.md');
    await userEvent.dblClick(card(chapter)!);
    await expect.poll(() => document.activeElement === document.querySelector(text)).toBe(true);
    expect(find('.sc-tab.--front').textContent).toContain('Chapitre 1');
  });
});

describe('when another hand changes the project', () => {
  it('the cards follow, and the active one stays active', async () => {
    await mount();
    backend.controls.writeFile(chapter, '# La cabane\n\nUne autre version.\n');
    backend.controls.writeFile('Partie 1/Chapitre 2.md', '# Anselme\n');
    await shows(chapter, 'Une autre version.');
    await shows('Partie 1/Chapitre 2.md', 'Anselme');

    backend.controls.writeFile('Partie 1/Chapitre 1 bis.md', 'Entre les deux.');
    await shows('Partie 1/Chapitre 1 bis.md', 'Entre les deux.');
    backend.controls.writeFile(projectFile, order({ 'Partie 1/Chapitre 2.md': { rank: 'a', tags: ['done'] } }));
    await expect.poll(() => columns()[1].slice(0, 3)).toEqual(['Chapitre 2', 'Chapitre 1', 'Chapitre 1 bis']);
    expect(card('Partie 1/Chapitre 2.md')!.textContent).toContain('Fini');
    await isOn(chapter);
    await expect.poll(() => topOf(chapter)).toBe(topOf(part));
    await shows(chapter, 'Une autre version.');

    // Moved: its name is somewhere else.
    backend.controls.writeFile('Partie 2/Chapitre 1.md', 'Ailleurs.');
    backend.controls.removeEntry(chapter);
    await isOn('Partie 2/Chapitre 1.md');
    await shows('Partie 2/Chapitre 1.md', 'Ailleurs.');
  });

  it('the keyboard goes to what takes the place of its card, then to the parent', async () => {
    await mount(long);
    await expect.poll(() => pageOf(long)).not.toBeNull();
    backend.controls.removeEntry(long);
    await isOn(second);
    backend.controls.removeEntry(second);
    await isOn(chapter);
    // Nothing was typed in them: no tab comes to ask what to do.
    await expect.poll(() => document.querySelectorAll('.sc-tab')).toHaveLength(1);
    expect(visible(view)).toBe(true);
    backend.controls.removeEntry('Partie 1');
    backend.controls.removeEntry(part);
    await isOn('Partie 2');
  });

  it('a document that waits for a choice says so, and its tab has the question', async () => {
    await mount();
    await shortcut('L');
    await expect.poll(() => document.activeElement === document.querySelector(text)).toBe(true);
    // Typed, then changed elsewhere before it is saved.
    await userEvent.keyboard('{Control>}{End}{/Control} À moi.');
    backend.controls.writeFile(chapter, 'À eux.');
    await appears('.sc-document__message.--problem');
    await shortcut('L');
    await isOn(chapter);
    await expect.poll(() => card(chapter)!.querySelector('.columns-card__trouble')?.textContent).toBe(texts.waits);
    expect(card(chapter)!.ariaDescription).toBe(texts.waits);
    await shows(chapter, 'À moi.');
    await press('Enter');
    await appears('.sc-document__message.--problem');
  });

  it('a document that the rich view would change shows its formatting, since it is only read', async () => {
    const source = '# Notes\n\nUne ligne[^1].\n\n[^1]: La note.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n';
    await mount('Notes.md', { 'Notes.md': source });
    await shows('Notes.md', 'Notes\n');
    await expect.poll(() => pageOf('Notes.md')?.querySelector('h1')?.textContent).toBe('Notes');
    expect(card('Notes.md')!.querySelector('.sc-document__message')).toBeNull();
    expect(new TextDecoder().decode(backend.controls.readFile('Notes.md'))).toBe(source);
  });
});

describe('a screenplay', () => {
  it('is one, with its plugin', async () => {
    await mount(part);
    await shows(film, 'La gare\nINT. GARE - NUIT\nJeanne attend.\nJEANNE\nIl est tard.');
    await press('End');
    await isOn(film);
    await expect.poll(() => card(film)!.querySelector('.km-screenplay__character')?.textContent).toBe('JEANNE');
  });

  it('says which plugin it needs, and its tab leads to it', async () => {
    await mount(part, undefined, ['columns']);
    await shows(film, texts.pluginNeeded('Scénario'));
    await press('End', 'Enter');
    await expect.poll(() => document.activeElement?.className).toBe('sc-editor__missing');
  });
});

describe('the window', () => {
  it('has the columns where the project was left in them, and not in another one', async () => {
    await mount();
    await press('ArrowRight', 'ArrowDown');
    await isOn(second);
    await start();
    await isOn(second);
    const [{ id: train }] = (await backend.projects.recent()).filter(({ name }) => name === 'Le dernier train');
    const goTo = async (id: ProjectId) => {
      await shortcut('O');
      await appears(`#sc-projects-${id}`);
      await userEvent.click(find(`#sc-projects-${id}`));
    };
    await goTo(train);
    await expect.poll(() => visible('.sc-editor__empty')).toBe(true);
    expect(document.querySelector('columns-view')).toBeNull();
    await shortcut('L');
    await isOn('Chapitres');
    await goTo(project);
    await isOn(second);

    // Without a document in front, where the view was left.
    await shortcut('L');
    await userEvent.click(find('.sc-tab__close'));
    await appears('.sc-editor__empty');
    await shortcut('L');
    await isOn(second);
  });

  it('may be narrow: the columns scroll, and the active one is in front', async () => {
    await page.viewport(700, 700);
    await mount();
    const inWindow = (path: string) => {
      const { left, right } = card(path)!.getBoundingClientRect();
      return left >= 0 && right <= 700;
    };
    for (const [key, path] of [
      ['ArrowRight', long],
      ['ArrowLeft', chapter],
      ['ArrowLeft', part],
    ]) {
      await press(key);
      await isOn(path);
      await expect.poll(() => inWindow(path)).toBe(true);
    }
    expect(inWindow(long)).toBe(false);
    await page.viewport(400, 700);
    await press('ArrowRight');
    await expect.poll(() => card(chapter)!.getBoundingClientRect().right).toBeLessThanOrEqual(400);
    expect(card(chapter)!.getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
  });

  it('has the columns in the focus mode, and beside the music', async () => {
    await mount(chapter, undefined, ['columns', 'music', 'screenplay']);
    await shortcut('F');
    await expect.poll(() => visible('.sc-app__bar')).toBe(false);
    await isOn(chapter);
    await press('ArrowDown');
    await isOn('Partie 1/Chapitre 2.md');
    await press('Escape');
    await appears('.sc-app__bar');
    await isOn('Partie 1/Chapitre 2.md');

    await shortcut('M');
    await appears('mplay3r-app');
    const edge = () => find('.sc-app__side.--right').getBoundingClientRect().left;
    expect(find(view).getBoundingClientRect().right).toBeLessThanOrEqual(edge());
    await isOn('Partie 1/Chapitre 2.md');
    await press('ArrowUp', 'ArrowRight');
    await isOn(long);
    await expect.poll(() => card(long)!.getBoundingClientRect().right).toBeLessThanOrEqual(edge());
  });

  it('moves nothing step by step with less motion', async () => {
    const steps: ScrollBehavior[] = [];
    const { scrollTo } = Element.prototype;
    Element.prototype.scrollTo = function (this: Element, options: ScrollToOptions) {
      steps.push(options.behavior!);
      Reflect.apply(scrollTo, this, [options]);
    } as typeof scrollTo;
    try {
      await mount();
      await press('ArrowDown');
      await expect.poll(() => steps.includes('smooth')).toBe(true);
      await commands.reduceMotion('reduce');
      steps.length = 0;
      await press('ArrowDown');
      await isOn(other);
      await expect.poll(() => topOf(other)).toBe(topOf('Partie 2'));
      expect(new Set(steps)).toEqual(new Set(['instant']));
    } finally {
      Element.prototype.scrollTo = scrollTo;
    }
  });
});

it('reads the documents that are near the screen, each one once until it changes', async () => {
  const files = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`Scène ${index + 1}.md`, `# Scène ${index + 1}\n\n${paragraph}\n`]));
  await prepare(files);
  const reads: string[] = [];
  const { read } = backend.documents;
  backend.documents.read = (project, path) => {
    reads.push(path);
    return read(project, path);
  };
  await start();
  await expect.poll(() => visible('.sc-editor__empty')).toBe(true);
  await shortcut('L');
  await isOn('Scène 1.md');
  await shows('Scène 3.md', paragraph);
  const near = reads.length;
  expect(near).toBeLessThan(40);
  await press('End');
  await isOn('Scène 300.md');
  await shows('Scène 299.md', paragraph);
  // Nothing on the way.
  expect(reads.length).toBeLessThan(100);
  await press('Home');
  await isOn('Scène 1.md');
  await shows('Scène 1.md', paragraph);
  expect(new Set(reads).size).toBe(reads.length);
});
