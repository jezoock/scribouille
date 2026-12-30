import { beforeEach, describe, expect, it } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import type { Simulation } from '../../backend/simulation/simulation';
import { fr as texts } from '../../i18n/fr';

type StencilElement = HTMLElement & { componentOnReady: () => Promise<unknown> };

const find = <T extends Element = HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`No element matches ${selector}`);
  return element;
};

const node = (path: string) => find(`.ds-tree__item[data-key="${path}"]`);
const row = (path: string) => find(`.ds-tree__item[data-key="${path}"] > .ds-tree__row`);
const label = (path: string) => find(`.ds-tree__item[data-key="${path}"] > .ds-tree__row > .ds-tree__label`);
const exists = (path: string) => !!document.querySelector(`.ds-tree__item[data-key="${path}"]`);
const keys = () => [...document.querySelectorAll('.ds-tree__item')].map(item => item.getAttribute('data-key'));
const field = () => find<HTMLInputElement>('.ds-tree__input');
const header = (action: 'new' | 'folder' | 'actions') => find(`.sc-documents__header [data-action="${action}"]`);
const items = () => [...document.querySelectorAll<HTMLElement>('.sc-menu__item')];
const item = (id: string) => find(`.sc-menu__item[data-id="${id}"]`);
const dialog = () => find<HTMLDialogElement>('dialog.sc-documents__dialog');
const answer = (which: 'confirm' | 'cancel') => find(`dialog [data-answer="${which}"]`);
const hasFocus = (element: () => Element) => expect.poll(() => document.activeElement === element()).toBe(true);
const gone = (selector: string) => expect.poll(() => document.querySelector(selector)).toBeNull();
const appears = (path: string) => expect.poll(() => exists(path)).toBe(true);
const notice = () => (find('ds-alert').hidden ? '' : find('ds-alert p').textContent);

let backend: Simulation;
let opened: string[];
let moved: [string, string | null][];

document.addEventListener('scOpenDocument', event => opened.push((event as CustomEvent<{ path: string }>).detail.path));
document.addEventListener('scEntryMoved', event => {
  const { from, to } = (event as CustomEvent<{ from: string; to: string | null }>).detail;
  moved.push([from, to]);
});

beforeEach(() => {
  opened = [];
  moved = [];
});

/** The application with the sample project open, its tree read. */
const mount = async () => {
  const app = document.createElement('sc-app');
  document.body.replaceChildren(app);
  await customElements.whenDefined('sc-app');
  await (app as unknown as StencilElement).componentOnReady();
  backend = app.backend as Simulation;
  await appears('Chapitres');
  // No document is open: the keyboard is where the text will be.
  await hasFocus(() => find('.sc-editor__empty'));
  return app;
};

const files = () => keys();
const read = (path: string) => backend.controls.readFile(path);

/** Opens a folder with the pointer. */
const unfold = async (path: string) => {
  await userEvent.click(label(path));
  await expect.poll(() => node(path).getAttribute('aria-expanded')).toBe('true');
};

/** Puts the keyboard on a node, without activating it. */
const focusNode = async (path: string) => {
  node(path).focus();
  await hasFocus(() => node(path));
};

const startRename = async (path: string) => {
  await focusNode(path);
  await userEvent.keyboard('{F2}');
  await expect.poll(() => document.activeElement?.matches('.ds-tree__input')).toBe(true);
};

const type = async (text: string) => {
  await expect.poll(() => document.activeElement?.matches('.ds-tree__input')).toBe(true);
  await userEvent.keyboard(text);
};

const openMenu = async (path: string) => {
  await focusNode(path);
  await userEvent.keyboard('{Shift>}{F10}{/Shift}');
  await hasFocus(() => items()[0]);
};

describe('sc-documents', () => {
  it('shows the folders first, without the extensions of the documents', async () => {
    await mount();
    expect(files()).toEqual(['Chapitres', 'Notes', 'Scénario', 'Carte.png']);
    await unfold('Notes');
    expect([...node('Notes').querySelectorAll('.ds-tree__label')].map(element => element.textContent)).toEqual(['Notes', 'Idées', 'Personnages', 'Vieille lettre']);
    expect(label('Carte.png').textContent).toBe('Carte.png');
  });

  describe('opening', () => {
    it('opens a document with one click or Enter, and nothing while walking or renaming', async () => {
      await mount();
      await unfold('Chapitres');
      await focusNode('Chapitres/01 - Le départ.md');
      await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowUp} {Home}{End}');
      expect(opened).toEqual([]);
      await userEvent.click(label('Chapitres/02 - La traversée.md'));
      expect(opened).toEqual(['Chapitres/02 - La traversée.md']);
      // The keyboard goes to the text each time.
      const inText = () => expect.poll(() => document.activeElement?.closest('sc-document')?.textContent).toBeTruthy();
      await inText();
      // The open one again, and another one with the keyboard.
      await userEvent.click(label('Chapitres/02 - La traversée.md'));
      await inText();
      await focusNode('Chapitres/02 - La traversée.md');
      await userEvent.keyboard('{ArrowUp}{Enter}');
      expect(opened.slice(1)).toEqual(['Chapitres/02 - La traversée.md', 'Chapitres/01 - Le départ.md']);
      await inText();

      opened = [];
      await startRename('Chapitres/01 - Le départ.md');
      await type('{Home}x{Escape}');
      expect(opened).toEqual([]);
    });

    it('expands a folder with a click, a double click or Enter, once each', async () => {
      await mount();
      const expanded = () => node('Notes').getAttribute('aria-expanded');
      await userEvent.dblClick(label('Notes'));
      await expect.poll(expanded).toBe('true');
      await focusNode('Notes');
      await userEvent.keyboard('{Enter}');
      await expect.poll(expanded).toBe('false');
      await userEvent.click(find('.ds-tree__item[data-key="Notes"] .ds-tree__toggle'));
      await expect.poll(expanded).toBe('true');
      // A double click does not count for an Enter typed before it.
      await focusNode('Notes');
      await userEvent.keyboard('{Enter}');
      await expect.poll(expanded).toBe('false');
      await userEvent.dblClick(label('Notes'));
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(expanded()).toBe('true');
      expect(opened).toEqual([]);
    });

    it('says why a file cannot be opened', async () => {
      await mount();
      await userEvent.click(label('Carte.png'));
      expect(opened).toEqual([]);
      await expect.poll(() => find('.sc-documents__note').textContent).toBe(texts.cannotOpen('Carte.png'));
      expect(getComputedStyle(label('Carte.png')).fontStyle).toBe('italic');
      // Said with the name of the node, and not seen.
      const badge = find('.ds-tree__item[data-key="Carte.png"] ds-badge');
      expect(badge.textContent).toContain(texts.notEditableBadge);
      expect(badge.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    });

    it('marks and reveals the document of the middle', async () => {
      await mount();
      find('sc-editor').dispatchEvent(new CustomEvent('scCurrentDocument', { detail: 'Notes/Personnages.md' }));
      await appears('Notes/Personnages.md');
      await expect.poll(() => node('Notes/Personnages.md').getAttribute('aria-selected')).toBe('true');
      await expect.poll(() => getComputedStyle(row('Notes/Personnages.md')).fontWeight).toBe('600');
      expect(node('Notes/Personnages.md').getAttribute('aria-labelledby')).toContain('badges');
    });

    it('keeps the folders open at the next start', async () => {
      await mount();
      await unfold('Scénario');
      await mount();
      await appears('Scénario/La gare.fountain');
      expect(node('Notes').getAttribute('aria-expanded')).toBe('false');
    });
  });

  describe('creating', () => {
    it('creates a document from the button, typed in the tree, and opens it', async () => {
      await mount();
      await userEvent.click(header('new'));
      await hasFocus(() => item('new:markdown'));
      await userEvent.keyboard('{Enter}');
      await expect.poll(() => field().placeholder).toBe(texts.nameOfNewDocument);
      await type('Épilogue{Enter}');
      await appears('Épilogue.md');
      await expect.poll(() => opened).toEqual(['Épilogue.md']);
      expect(label('Épilogue.md').textContent).toBe('Épilogue');
      expect(read('Épilogue.md')).toHaveLength(0);
      // The keyboard went through the node, and is in the text.
      await expect.poll(() => document.activeElement?.closest('sc-document')).toBeTruthy();
      expect(node('Épilogue.md').getAttribute('aria-selected')).toBe('true');
    });

    it('creates in the folder of what is selected, with the type chosen', async () => {
      await mount();
      await unfold('Chapitres');
      await userEvent.click(label('Chapitres/01 - Le départ.md'));
      opened = [];
      await userEvent.click(header('new'));
      expect(find('.sc-menu__heading').textContent).toBe(texts.insideFolder('Chapitres'));
      await userEvent.click(item('new:screenplay'));
      await type('Sur le quai{Enter}');
      await appears('Chapitres/Sur le quai.fountain');
      await expect.poll(() => opened).toEqual(['Chapitres/Sur le quai.fountain']);
    });

    it('creates a folder from the menu of a folder, and a document in the project from the same button', async () => {
      await mount();
      await openMenu('Notes');
      await userEvent.click(item('new:folder'));
      await type('Lieux{Enter}');
      await appears('Notes/Lieux');
      await hasFocus(() => node('Notes/Lieux'));
      expect(opened).toEqual([]);

      await userEvent.click(header('new'));
      await userEvent.click(item('new-root:plain'));
      await type('Liste{Enter}');
      await appears('Liste.txt');
    });

    it('leaves the keyboard where the user goes as soon as the entry is there', async () => {
      await mount();
      const written = new Promise(resolve => find('sc-documents').addEventListener('scProjectWritten', resolve, { once: true }));
      find('sc-documents').addEventListener('focusin', function walk({ target }) {
        if ((target as Element).getAttribute('data-key') !== 'Lieux') return;
        this.removeEventListener('focusin', walk);
        requestAnimationFrame(() => node('Carte.png').focus());
      });
      await userEvent.click(header('folder'));
      await type('Lieux{Enter}');
      await hasFocus(() => node('Carte.png'));
      // What comes after the change is over: the tree is rendered once more.
      await written;
      for (let frame = 0; frame < 10; frame++) await new Promise(requestAnimationFrame);
      expect(document.activeElement).toBe(node('Carte.png'));
    });

    it('creates nothing without a name, and gives the keyboard back', async () => {
      await mount();
      const before = files();
      header('folder').focus();
      await userEvent.keyboard('{Enter}');
      await type('abc{Escape}');
      await hasFocus(() => header('folder'));
      await userEvent.keyboard('{Enter}');
      await type('{Enter}');
      await hasFocus(() => header('folder'));
      expect(files()).toEqual(before);

      // Leaving an empty field: the keyboard stays where the user went.
      await userEvent.keyboard('{Enter}');
      await expect.poll(() => document.activeElement?.matches('.ds-tree__input')).toBe(true);
      find('[data-settings]').focus();
      await expect.poll(files).toEqual(before);
      expect(document.activeElement).toBe(find('[data-settings]'));
    });

    it('takes the name left in the field, and tells why a name is refused', async () => {
      await mount();
      await userEvent.click(header('folder'));
      await type('Brouillons');
      await userEvent.click(find('.sc-app__bar'), { position: { x: 300, y: 10 } });
      await appears('Brouillons');

      await userEvent.click(label('Carte.png'));
      await userEvent.click(header('folder'));
      await type('Notes{Enter}');
      await expect.poll(notice).toContain(texts.createFailed('Notes'));
      expect(keys().filter(key => key!.includes('Notes'))).toEqual(['Notes']);
      await userEvent.click(header('folder'));
      await type('a/b{Enter}');
      await expect.poll(notice).toContain(texts.errors.invalidPath({ code: 'invalidPath', path: 'a/b' }));
      expect(exists('a')).toBe(false);
    });
  });

  describe('renaming', () => {
    it('renames in place with F2, keeps the extension, and keeps the keyboard', async () => {
      await mount();
      await unfold('Notes');
      await startRename('Notes/Personnages.md');
      expect(field().value).toBe('Personnages');
      await type('personnages{Enter}');
      await appears('Notes/personnages.md');
      await hasFocus(() => node('Notes/personnages.md'));
      expect(moved).toEqual([['Notes/Personnages.md', 'Notes/personnages.md']]);
    });

    it('renames a folder from its menu, and keeps it open', async () => {
      await mount();
      await unfold('Notes');
      await openMenu('Notes');
      await userEvent.click(item('rename'));
      await type('Carnets{Enter}');
      await appears('Carnets/Idées.txt');
      await hasFocus(() => node('Carnets'));
    });

    it('commits where the field is left, without taking the keyboard back', async () => {
      await mount();
      await startRename('Carte.png');
      await type('Plan');
      await userEvent.click(label('Notes'));
      await appears('Plan.png');
      expect(node('Notes').contains(document.activeElement)).toBe(true);
    });

    it('tells why a name is refused, and keeps the tree right', async () => {
      await mount();
      await startRename('Notes');
      await type('Chapitres{Enter}');
      await expect.poll(notice).toContain(texts.moveFailed('Notes'));
      expect(files()).toEqual(['Chapitres', 'Notes', 'Scénario', 'Carte.png']);
      await hasFocus(() => node('Notes'));
    });

    it('changes the type from the menu, without knowing the extensions', async () => {
      await mount();
      await unfold('Notes');
      await openMenu('Notes/Personnages.md');
      expect(item('type:markdown').getAttribute('aria-checked')).toBe('true');
      await userEvent.click(item('type:screenplay'));
      await appears('Notes/Personnages.fountain');
      await hasFocus(() => node('Notes/Personnages.fountain'));
    });
  });

  it('draws an icon on each button of its header', async () => {
    await mount();
    const icons = [...document.querySelectorAll('.sc-documents__header ds-icon')];
    expect(icons).toHaveLength(4);
    const isDrawn = (icon: Element) =>
      [icon, ...icon.querySelectorAll('*')].some(element => [null, '::before', '::after'].some(part => getComputedStyle(element, part).maskImage.startsWith('url(')));
    await expect.poll(() => icons.filter(icon => !isDrawn(icon)).map(icon => icon.closest('button')!.getAttribute('aria-label'))).toEqual([]);
  });

  describe('a document that has children', () => {
    it('keeps the keyboard when a new folder has its name', async () => {
      await mount();
      backend.controls.writeFile('Lieux.md', '');
      await appears('Lieux.md');
      await userEvent.click(header('folder'));
      await type('Lieux{Enter}');
      await expect.poll(() => node('Lieux.md').hasAttribute('aria-expanded')).toBe(true);
      await hasFocus(() => node('Lieux.md'));
    });

    it('gets the first one with the keyboard, opens its text, and folds with its chevron and the arrows', async () => {
      await mount();
      await unfold('Notes');
      await openMenu('Notes/Idées.txt');
      await userEvent.keyboard('{ArrowDown}');
      await hasFocus(() => item('new:markdown'));
      expect(item('new:markdown').textContent).toContain(texts.newInside);
      await userEvent.keyboard('{Enter}');
      await type('Le train{Enter}');
      await appears('Notes/Idées/Le train.md');
      await expect.poll(() => opened).toEqual(['Notes/Idées/Le train.md']);
      const inText = () => expect.poll(() => document.activeElement?.closest('sc-document')).toBeTruthy();
      await inText();
      const ideas = () => node('Notes/Idées.txt');
      expect(ideas().contains(node('Notes/Idées/Le train.md'))).toBe(true);

      await userEvent.click(label('Notes/Idées.txt'));
      await expect.poll(() => opened).toEqual(['Notes/Idées/Le train.md', 'Notes/Idées.txt']);
      expect(ideas().getAttribute('aria-expanded')).toBe('true');
      await inText();
      await focusNode('Notes/Idées.txt');
      await userEvent.keyboard('{ArrowLeft}');
      await expect.poll(() => ideas().getAttribute('aria-expanded')).toBe('false');
      await userEvent.keyboard('{ArrowRight}');
      await expect.poll(() => exists('Notes/Idées/Le train.md')).toBe(true);
      await userEvent.keyboard('{ArrowRight}');
      await hasFocus(() => node('Notes/Idées/Le train.md'));
      await userEvent.click(find('.ds-tree__item[data-key="Notes/Idées.txt"] > .ds-tree__row .ds-tree__toggle'));
      await expect.poll(() => ideas().getAttribute('aria-expanded')).toBe('false');
      expect(opened).toHaveLength(2);
    });

    it('takes the tabs of its children with it', async () => {
      await mount();
      await openMenu('Notes');
      await userEvent.click(item('text'));
      await expect.poll(() => opened).toEqual(['Notes.md']);
      await userEvent.click(find('.ds-tree__item[data-key="Notes.md"] > .ds-tree__row .ds-tree__toggle'));
      await appears('Notes/Idées.txt');
      await userEvent.click(label('Notes/Idées.txt'));
      await expect.poll(() => opened).toHaveLength(2);
      const badge = () => row('Carnet/Idées.txt').textContent;
      await startRename('Notes.md');
      await type('Carnet{Enter}');
      await appears('Carnet/Idées.txt');
      expect(moved).toEqual([
        ['Notes.md', 'Carnet.md'],
        ['Notes', 'Carnet'],
      ]);
      // Still the document of the middle.
      await expect.poll(badge).toContain(texts.currentBadge);
      expect(notice()).toBe('');
    });
  });

  describe('moving', () => {
    it('moves with Ctrl+X and Ctrl+V, the document following the keyboard', async () => {
      await mount();
      await unfold('Notes');
      await focusNode('Notes/Idées.txt');
      await userEvent.keyboard('{Control>}x{/Control}');
      await focusNode('Scénario');
      await userEvent.keyboard('{Control>}v{/Control}');
      await appears('Scénario/Idées.txt');
      await hasFocus(() => node('Scénario/Idées.txt'));
      expect(moved).toEqual([['Notes/Idées.txt', 'Scénario/Idées.txt']]);
    });

    it('moves by dragging onto a folder, and between two nodes into their folder', async () => {
      await mount();
      await userEvent.dragAndDrop(row('Carte.png'), row('Notes'));
      await appears('Notes/Carte.png');
      await userEvent.dragAndDrop(row('Notes/Carte.png'), row('Scénario'), { targetPosition: { x: 40, y: 1 } });
      await appears('Carte.png');
      expect(opened).toEqual([]);
    });

    it('puts an entry where it is dropped, pasted or stepped, and finds it there at the next start', async () => {
      await mount();
      const top = () => keys().filter(key => !key!.includes('/'));
      await userEvent.dragAndDrop(row('Carte.png'), row('Notes'), { targetPosition: { x: 40, y: 1 } });
      await expect.poll(top).toEqual(['Chapitres', 'Carte.png', 'Notes', 'Scénario']);
      await focusNode('Scénario');
      await userEvent.keyboard('{Control>}x{/Control}');
      await focusNode('Carte.png');
      await userEvent.keyboard('{Control>}v{/Control}');
      await expect.poll(top).toEqual(['Chapitres', 'Carte.png', 'Scénario', 'Notes']);
      await hasFocus(() => node('Scénario'));

      // Beside a folder too, where pasting would put it inside.
      await focusNode('Notes');
      for (const order of [
        ['Chapitres', 'Carte.png', 'Notes', 'Scénario'],
        ['Chapitres', 'Notes', 'Carte.png', 'Scénario'],
        ['Notes', 'Chapitres', 'Carte.png', 'Scénario'],
        ['Notes', 'Chapitres', 'Carte.png', 'Scénario'],
      ]) {
        await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}');
        await expect.poll(top).toEqual(order);
        await hasFocus(() => node('Notes'));
      }
      await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
      await expect.poll(top).toEqual(['Chapitres', 'Notes', 'Carte.png', 'Scénario']);
      expect(moved).toEqual([]);

      const { projects, documents } = backend;
      const [{ id }] = await projects.recent();
      expect((await documents.tree(id)).map(({ path }) => path)).toEqual(['Chapitres', 'Notes', 'Carte.png', 'Scénario']);
    });

    it('moves from the menu, in a list of the folders', async () => {
      await mount();
      await openMenu('Carte.png');
      await userEvent.click(item('move'));
      await expect.poll(() => dialog().open).toBe(true);
      // The project itself holds it already.
      expect([...dialog().querySelectorAll('.sc-documents__folder')].map(folder => folder.textContent!.trim())).toEqual(['Chapitres', 'Notes', 'Scénario']);
      await hasFocus(() => find('dialog input:checked'));
      await userEvent.keyboard('{ArrowDown}{Enter}');
      await appears('Notes/Carte.png');
      await hasFocus(() => node('Notes/Carte.png'));

      await openMenu('Notes/Carte.png');
      await userEvent.click(item('move'));
      await userEvent.keyboard('{Escape}');
      await gone('dialog');
      await hasFocus(() => node('Notes/Carte.png'));
    });

    it('does nothing when a document could not be saved', async () => {
      await mount();
      (find('sc-documents') as unknown as { save: () => Promise<boolean> }).save = async () => false;
      await userEvent.dragAndDrop(row('Carte.png'), row('Notes'));
      await focusNode('Carte.png');
      await userEvent.keyboard('{Delete}');
      await userEvent.click(answer('confirm'));
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(read('Carte.png')).toBeDefined();
      expect(moved).toEqual([]);
    });
  });

  describe('the trash', () => {
    it('asks first, says what goes, and keeps the keyboard in the tree', async () => {
      await mount();
      await focusNode('Chapitres');
      await userEvent.keyboard('{Delete}');
      await hasFocus(() => answer('cancel'));
      expect(dialog().textContent).toContain(texts.trashFolderTitle('Chapitres'));
      expect(dialog().textContent).toContain(texts.trashFolderContent(3, 0));
      await userEvent.keyboard('{Enter}');
      await gone('dialog');
      await hasFocus(() => node('Chapitres'));
      expect(moved).toEqual([]);

      await userEvent.keyboard('{Delete}');
      await userEvent.click(answer('confirm'));
      await expect.poll(() => exists('Chapitres')).toBe(false);
      await hasFocus(() => node('Notes'));
      expect(moved).toEqual([['Chapitres', null]]);
    });

    it('leaves the keyboard on the button of the empty project after the last document', async () => {
      await mount();
      for (const path of ['Chapitres', 'Notes', 'Scénario', 'Carte.png']) {
        await focusNode(path);
        await userEvent.keyboard('{Delete}');
        await userEvent.click(answer('confirm'));
        await expect.poll(() => exists(path)).toBe(false);
      }
      expect(find('.sc-documents__empty p').textContent).toBe(texts.emptyProject);
      await hasFocus(() => find('.sc-documents__first'));
      await userEvent.keyboard('{Enter}');
      await type('Un{Enter}');
      await appears('Un.md');
    });

    it('stays open when a shortcut of the window is pressed', async () => {
      await mount();
      await focusNode('Carte.png');
      await userEvent.keyboard('{Delete}');
      await hasFocus(() => answer('cancel'));
      await userEvent.keyboard('{Control>}{Shift>}D{/Shift}{/Control}');
      expect(dialog().checkVisibility()).toBe(true);
    });
  });

  describe('the menu', () => {
    it('is walked with the keyboard and gives it back', async () => {
      await mount();
      await openMenu('Notes');
      const [first] = items();
      const last = items().at(-1)!;
      await userEvent.keyboard('{ArrowUp}');
      await hasFocus(() => last);
      await userEvent.keyboard('{ArrowDown}');
      await hasFocus(() => first);
      await userEvent.keyboard('{End}{Home}{ArrowDown}');
      await hasFocus(() => items()[1]);
      await userEvent.keyboard('r');
      await hasFocus(() => item('rename'));
      await userEvent.keyboard('{Escape}');
      await gone('sc-menu');
      await hasFocus(() => node('Notes'));

      await openMenu('Notes');
      await userEvent.tab();
      await gone('sc-menu');
    });

    it('opens with a right click, closes on a click elsewhere, and is never cut by the window', async () => {
      await mount();
      await userEvent.click(row('Carte.png'), { button: 'right' });
      await expect.poll(() => items().map(each => each.dataset.id)).toEqual(['tags', 'rename', 'move', 'trash']);
      await userEvent.click(find('.sc-app__bar'), { position: { x: 300, y: 10 } });
      await gone('sc-menu');

      await page.viewport(1280, 260);
      await unfold('Notes');
      await userEvent.click(row('Notes'), { button: 'right' });
      await hasFocus(() => items()[0]);
      const box = find('sc-menu').getBoundingClientRect();
      expect([box.top >= 0, box.left >= 0, box.bottom <= 260, box.right <= 1280]).toEqual([true, true, true, true]);
    });

    it('opens from its button on the selection, and on the panel beside the nodes', async () => {
      await mount();
      expect(header('actions').getAttribute('aria-disabled')).toBe('true');
      await userEvent.click(label('Carte.png'));
      await userEvent.click(header('actions'));
      await expect.poll(() => items().length).toBe(4);
      await userEvent.click(header('actions'));
      await gone('sc-menu');

      await userEvent.click(find('sc-documents'), { button: 'right', position: { x: 100, y: 500 } });
      await expect.poll(() => items().map(each => each.dataset.id)).toEqual(['new:markdown', 'new:screenplay', 'new:plain', 'new:folder']);
    });
  });

  describe('changes made elsewhere', () => {
    it('shows them without losing a rename under way, the keyboard or the open folders', async () => {
      await mount();
      await unfold('Notes');
      await startRename('Notes/Personnages.md');
      await type('Les gens');
      backend.controls.writeFile('Notes/A.md', 'a');
      backend.controls.writeFile('Nouveau/b.md', 'b');
      await appears('Notes/A.md');
      await appears('Nouveau');
      expect(field().value).toBe('Les gens');
      expect(document.activeElement).toBe(field());
      // The caret is where it was.
      await userEvent.keyboard('!{Enter}');
      await appears('Notes/Les gens!.md');
    });

    it('keeps the new entry being typed, and drops the menu of what is gone', async () => {
      await mount();
      await userEvent.click(header('folder'));
      await type('Lie');
      backend.controls.writeFile('A.md', 'a');
      await appears('A.md');
      await type('ux{Enter}');
      await appears('Lieux');
      await hasFocus(() => node('Lieux'));

      await openMenu('Carte.png');
      backend.controls.removeEntry('Carte.png');
      await gone('sc-menu');
      await expect.poll(() => !!document.activeElement?.closest('sc-documents')).toBe(true);
    });
  });

  describe('tags', () => {
    const view = () => find<HTMLButtonElement>('.sc-documents__header [data-action="view"]');
    const assigned = async (path: string) => (await backend.tags.list((await backend.projects.recent())[0].id)).assigned[path] ?? [];
    const badges = (path: string) => [...row(path).querySelectorAll('ds-badge[type^="tag-"]')].map(badge => badge.textContent!.trim());
    const bar = () => document.querySelector('.sc-documents__filter span')?.textContent;
    const note = () => find('.sc-documents__note').textContent;
    const nothing = () => find('.sc-documents__nothing').textContent;
    const openTags = async (path: string) => {
      await openMenu(path);
      await userEvent.click(item('tags'));
      await expect.poll(() => document.activeElement?.closest('sc-menu')).toBeTruthy();
    };
    /** Opens the menu of the header and takes one of its choices. */
    const fromView = async (id: string) => {
      await userEvent.click(view());
      await userEvent.click(item(id));
    };

    it('puts several tags in one visit of the menu, with the keyboard, and keeps the keyboard', async () => {
      await mount();
      // "t" for "Tags…", then Enter.
      await openMenu('Notes');
      await userEvent.keyboard('t{Enter}');
      await hasFocus(() => item('tag:relire'));
      expect(item('tag:relire').getAttribute('role')).toBe('menuitemcheckbox');
      await userEvent.keyboard(' ');
      await expect.poll(() => item('tag:relire').getAttribute('aria-checked')).toBe('true');
      await userEvent.keyboard('{ArrowDown} ');
      await expect.poll(() => item('tag:brouillon').getAttribute('aria-checked')).toBe('true');
      await hasFocus(() => item('tag:brouillon'));
      expect(await assigned('Notes')).toEqual(['relire', 'brouillon']);
      await expect.poll(() => badges('Notes')).toEqual(['À relire', 'Brouillon']);
      // The names are part of the name of the node.
      const name = node('Notes')
        .getAttribute('aria-labelledby')!
        .split(' ')
        .map(id => document.getElementById(id)!.textContent)
        .join(' ');
      expect(name).toContain(texts.tagsBadge);
      expect(name).toContain('À relire');
      await userEvent.keyboard('{Escape}');
      await gone('sc-menu');
      await hasFocus(() => node('Notes'));

      // One tag: Enter takes it and leaves.
      await openMenu('Notes');
      await userEvent.keyboard('t{Enter}');
      await hasFocus(() => item('tag:relire'));
      await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
      await gone('sc-menu');
      await hasFocus(() => node('Notes'));
      await expect.poll(() => badges('Notes')).toEqual(['À relire', 'Brouillon', 'Fini']);
    });

    it('takes a tag off with the pointer, and makes a new one', async () => {
      await mount();
      await unfold('Chapitres');
      const chapter = 'Chapitres/02 - La traversée.md';
      await openTags(chapter);
      await userEvent.click(item('tag:brouillon'));
      await expect.poll(() => item('tag:brouillon').getAttribute('aria-checked')).toBe('false');
      await userEvent.click(item('new-tag'));
      await hasFocus(() => find('dialog input[name="tag"]'));
      expect(find<HTMLInputElement>('dialog input[value="blue"]').checked).toBe(true);
      await userEvent.keyboard('{Enter}');
      await expect.poll(() => find('.sc-documents__error').textContent).toBe(texts.nameTheTag);
      await userEvent.keyboard('FINI{Enter}');
      await expect.poll(() => find('.sc-documents__error').textContent).toBe(texts.errors.tagExists({ code: 'tagExists', name: 'Fini' }));
      await userEvent.fill(find('dialog input[name="tag"]'), ' Acte 2 ');
      await userEvent.click(find('dialog input[value="purple"]'));
      await userEvent.keyboard('{Enter}');
      await gone('dialog');
      await expect.poll(() => badges(chapter)).toEqual(['À relire', 'Acte 2']);
      await hasFocus(() => node(chapter));
      expect(row(chapter).querySelector('ds-badge[type="tag-purple"]')!.textContent).toContain('Acte 2');
    });

    it('filters without changing the open folders, and says when nothing matches', async () => {
      await mount();
      await unfold('Notes');
      await userEvent.click(view());
      await hasFocus(() => item('filter:relire'));
      await userEvent.keyboard('{ArrowDown} ');
      // A folder with the tag shows all it holds.
      await expect.poll(keys).toEqual(['Chapitres', 'Chapitres/02 - La traversée.md', 'Scénario', 'Scénario/La gare.fountain']);
      expect(bar()).toBe(texts.activeFilter(['Brouillon']));
      // A second tag widens.
      await userEvent.keyboard('{ArrowDown} ');
      await appears('Chapitres/01 - Le départ.md');
      expect(bar()).toBe(texts.activeFilter(['Brouillon', 'Fini']));
      await userEvent.keyboard('{Escape}');
      await gone('sc-menu');
      await hasFocus(view);

      await userEvent.click(find('[data-action="unfilter"]'));
      await hasFocus(view);
      await expect.poll(() => node('Chapitres').getAttribute('aria-expanded')).toBe('false');
      expect(node('Notes').getAttribute('aria-expanded')).toBe('true');
      expect(node('Scénario').getAttribute('aria-expanded')).toBe('false');
      expect(bar()).toBeUndefined();

      await backend.tags.create((await backend.projects.recent())[0].id, 'Lieu', 'blue');
      backend.controls.writeFile('a.md', '');
      await appears('a.md');
      await userEvent.click(view());
      await userEvent.click(items().find(each => each.textContent === 'Lieu')!);
      await expect.poll(nothing).toContain(texts.nothingTagged(false));
      expect(keys()).toEqual([]);
      await userEvent.click(find('.sc-documents__nothing ds-trigger'));
      await appears('a.md');
      await hasFocus(view);
    });

    it('keeps in sight what is made, moved or untagged while a filter is on, and leaves the text', async () => {
      await mount();
      find('sc-editor').dispatchEvent(new CustomEvent('scCurrentDocument', { detail: 'Carte.png' }));
      await fromView('filter:brouillon');
      await userEvent.keyboard('{Escape}');
      await expect.poll(() => exists('Carte.png')).toBe(false);

      await userEvent.click(header('new'));
      await userEvent.click(item('new:markdown'));
      await type('Épilogue{Enter}');
      await appears('Épilogue.md');
      await expect.poll(note).toBe(texts.keptInFilter('Épilogue.md'));
      await expect.poll(() => opened).toEqual(['Épilogue.md']);
      // The new document takes the keyboard once it is there.
      await expect.poll(() => document.activeElement?.closest('sc-document')).toBeTruthy();

      const chapter = 'Chapitres/02 - La traversée.md';
      await openTags(chapter);
      await userEvent.click(item('tag:brouillon'));
      await expect.poll(note).toBe(texts.keptInFilter('02 - La traversée.md'));
      await userEvent.keyboard('{Escape}');
      await hasFocus(() => node(chapter));

      await startRename('Scénario');
      await type('Script{Enter}');
      await appears('Script/La gare.fountain');
      await hasFocus(() => node('Script'));

      await userEvent.click(find('[data-action="unfilter"]'));
      await appears('Carte.png');
      await userEvent.click(view());
      await userEvent.click(item('filter:brouillon'));
      await expect.poll(keys).toEqual(['Script', 'Script/La gare.fountain']);
    });

    it('sorts by tag, and keeps the order at the next start', async () => {
      await mount();
      await unfold('Chapitres');
      const chapters = () => keys().filter(key => key!.startsWith('Chapitres/'));
      const byName = ['Chapitres/01 - Le départ.md', 'Chapitres/02 - La traversée.md', 'Chapitres/03 - L’arrivée.md'];
      const byTag = [byName[1], byName[0], byName[2]];
      expect(chapters()).toEqual(byName);
      await fromView('sort:tag');
      await gone('sc-menu');
      await hasFocus(view);
      await expect.poll(chapters).toEqual(byTag);
      expect(keys().filter(key => !key!.includes('/'))).toEqual(['Scénario', 'Chapitres', 'Notes', 'Carte.png']);
      await mount();
      await appears(byName[0]);
      expect(chapters()).toEqual(byTag);
    });

    it('renames and deletes a tag of the filter from the list, then comes back to it', async () => {
      await mount();
      await fromView('filter:fini');
      await userEvent.keyboard('{Escape}');
      await fromView('manage-tags');
      await userEvent.click(find('[data-edit="fini"]'));
      await hasFocus(() => find('dialog input[name="tag"]'));
      await userEvent.fill(find('dialog input[name="tag"]'), 'Terminé');
      await userEvent.click(answer('confirm'));
      await hasFocus(() => find('[data-edit="fini"]'));
      await expect.poll(bar).toBe(texts.activeFilter(['Terminé']));

      await userEvent.click(find('[data-delete="fini"]'));
      await expect.poll(() => dialog().textContent).toContain(texts.deleteTagContent(1));
      await expect.poll(() => !!document.activeElement?.closest('[data-answer="cancel"]')).toBe(true);
      await userEvent.keyboard('{Escape}');
      await hasFocus(() => find('[data-edit="fini"]'));
      await userEvent.click(find('[data-delete="fini"]'));
      await userEvent.click(answer('confirm'));
      await expect.poll(() => document.querySelector('[data-delete="fini"]')).toBeNull();
      await expect.poll(() => document.activeElement?.getAttribute('data-edit')).toBeTruthy();
      await expect.poll(note).toBe(texts.filterGone);
      expect(bar()).toBeUndefined();
      await userEvent.keyboard('{Escape}');
      await gone('dialog');
      await hasFocus(view);
    });

    it('follows the tags changed elsewhere, and does without them when they cannot be read, saying so once', async () => {
      await mount();
      const file = (tags: object, entries: object) => JSON.stringify({ version: 1, tags, entries });
      backend.controls.writeFile('.scribouille/project.json', file({ t: { name: 'Lieu', color: 'red' } }, { Notes: { tags: ['t'] } }));
      await expect.poll(() => badges('Notes')).toEqual(['Lieu']);
      await userEvent.hover(label('Notes'));
      expect(row('Notes').title).toBe(texts.tagsTitle(['Lieu']));

      backend.controls.writeFile('.scribouille/project.json', '{');
      await expect.poll(notice).toContain(texts.tagsUnread);
      await gone('ds-badge[type^="tag-"]');
      await gone('.sc-documents__header [data-action="view"]');
      await userEvent.click(find('ds-alert button'));
      await unfold('Notes');
      backend.controls.writeFile('Z.md', '');
      await appears('Z.md');
      expect(notice()).toBe('');
      await openMenu('Notes');
      expect(items().map(each => each.dataset.id)).not.toContain('tags');
    });

    it('leaves the name first in the narrowest panel, and shows the names of the tags to the keyboard', async () => {
      await mount();
      const long = 'Un très long titre de chapitre qui ne tient pas.md';
      backend.controls.writeFile(long, '');
      await appears(long);
      const project = (await backend.projects.recent())[0].id;
      const ids = ['relire', 'brouillon', 'fini'];
      for (const name of ['Acte 2', 'Personnage']) ids.push((await backend.tags.create(project, name, 'purple')).id);
      await backend.tags.assign(project, long, ids);
      backend.controls.writeFile('a.md', '');
      await appears('a.md');
      find('sc-splitter.--left').focus();
      await userEvent.keyboard('{Home}');
      const side = find('.sc-app__side.--left');
      await expect.poll(() => Math.round(side.getBoundingClientRect().width)).toBe(200);
      await expect.poll(() => badges(long).length).toBe(5);
      expect(side.scrollWidth).toBeLessThanOrEqual(side.clientWidth);
      const tagMarks = () => [...row(long).querySelectorAll<HTMLElement>('ds-badge[type^="tag-"]')];
      const marks = () => tagMarks().map(badge => Math.round(badge.getBoundingClientRect().width));
      // Three marks, and a plus for the others.
      expect(marks()).toEqual([8, 8, 8, 8, 8]);
      expect(tagMarks().filter(badge => getComputedStyle(badge).clipPath === 'none')).toHaveLength(3);
      expect(getComputedStyle(row(long).querySelector('.ds-tree__badges')!, '::after').content).toContain('+');
      expect(label(long).getBoundingClientRect().width).toBeGreaterThan(80);

      await focusNode(long);
      await userEvent.keyboard('{ArrowUp}{ArrowDown}');
      await hasFocus(() => node(long));
      await expect.poll(() => marks().every(width => width > 8)).toBe(true);
      expect(side.scrollWidth).toBeLessThanOrEqual(side.clientWidth);
    });
  });

  describe('over the text, in a narrow window', () => {
    it('keeps the panel open while its tags are chosen, made and filtered', async () => {
      await mount();
      const side = () => find('.sc-app__side.--left');
      const inWindow = (selector: string) => {
        const { left, top, right, bottom } = find(selector).getBoundingClientRect();
        return left >= 0 && top >= 0 && right <= window.innerWidth && bottom <= window.innerHeight;
      };
      try {
        await page.viewport(400, 360);
        await expect.poll(() => side().hidden).toBe(true);
        await userEvent.keyboard('{Control>}{Shift>}d{/Shift}{/Control}');
        await expect.poll(() => side().hidden).toBe(false);

        await openMenu('Notes');
        await userEvent.keyboard('t{Enter}');
        await hasFocus(() => item('tag:relire'));
        expect(inWindow('sc-menu .sc-menu__item')).toBe(true);
        await userEvent.keyboard(' ');
        await expect.poll(() => item('tag:relire').getAttribute('aria-checked')).toBe('true');
        await userEvent.click(item('new-tag'));
        await hasFocus(() => find('dialog input[name="tag"]'));
        expect(inWindow('dialog')).toBe(true);
        await userEvent.keyboard('Lieu{Enter}');
        await gone('dialog');
        await expect.poll(() => row('Notes').textContent).toContain('Lieu');
        await hasFocus(() => node('Notes'));
        expect(side().hidden).toBe(false);

        await userEvent.click(find('.sc-documents__header [data-action="view"]'));
        await userEvent.click(item('filter:relire'));
        await expect.poll(() => item('filter:relire').getAttribute('aria-checked')).toBe('true');
        // Escape closes the menu, then the panel.
        await userEvent.keyboard('{Escape}');
        await gone('sc-menu');
        expect(side().hidden).toBe(false);
        await userEvent.keyboard('{Escape}');
        await expect.poll(() => side().hidden).toBe(true);
      } finally {
        await page.viewport(1280, 800);
      }
    });
  });

  describe('in a narrow panel', () => {
    const long = 'Un très long titre de chapitre qui ne tient pas dans le panneau.md';

    it('cuts a long name, which the pointer and the keyboard can read whole', async () => {
      await mount();
      backend.controls.writeFile(long, '');
      await appears(long);
      find('sc-splitter.--left').focus();
      await userEvent.keyboard('{Home}');
      await expect.poll(() => Math.round(find('.sc-app__side.--left').getBoundingClientRect().width)).toBe(200);
      const side = find('.sc-app__side.--left');
      expect(side.scrollWidth).toBeLessThanOrEqual(side.clientWidth);
      expect(label(long).scrollWidth).toBeGreaterThan(label(long).clientWidth);
      await userEvent.hover(label(long));
      expect(row(long).title).toBe(long.slice(0, -3));
      await focusNode(long);
      expect(label(long).scrollWidth).toBeLessThanOrEqual(label(long).clientWidth);
      // Every button of the header is inside the panel.
      for (const button of document.querySelectorAll('.sc-documents__header button')) {
        expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(side.getBoundingClientRect().right);
      }
    });

    it('closes the panel over the text once a document is opened', async () => {
      await page.viewport(720, 480);
      await mount();
      await userEvent.keyboard('{Control>}{Shift>}D{/Shift}{/Control}');
      await unfold('Notes');
      await userEvent.click(label('Notes/Personnages.md'));
      await expect.poll(() => find('.sc-app__side.--left').checkVisibility()).toBe(false);
    });
  });

  it('shows both modes', async () => {
    await mount();
    await commands.emulateColorScheme('dark');
    await openMenu('Notes');
    expect(getComputedStyle(find('sc-menu')).backgroundColor).toBe('rgb(29, 27, 24)');
  });
});
