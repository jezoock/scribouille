import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { toBackendError } from '../../backend/errors';
import type { EntryPath, Project } from '../../backend/generated';
import { createSimulation, type Simulation } from '../../backend/simulation/simulation';
import { DocumentStore } from '../../documents/document-store';
import { fr as texts } from '../../i18n/fr';

// The pause before a save is over: a second, and some time to write.
const saved = { timeout: 4000 };

let backend: Simulation;
let project: Project;
let store: DocumentStore | undefined;
let editor: HTMLScEditorElement;
let current: (EntryPath | null)[];
let created: EntryPath[];
let errors: unknown[];

const find = <T extends Element = HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`No element matches ${selector}`);
  return element;
};
const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));

/** The page of the document in front. */
const front = 'sc-document:not([hidden])';
const content = () => find(`${front} .km-editor__content`);
/** The text as it is read, a line for each paragraph. */
const text = () => content().innerText.trim().replace(/\n+/g, '\n');
const kmEditor = () => find<HTMLKmEditorElement>(`${front} km-editor`);
const tabs = () => all('[role="tab"]').map(tab => tab.querySelector('.sc-tab__text')!.textContent);
const selected = () => find('[role="tab"][aria-selected="true"] .sc-tab__text').textContent;
const tab = (name: string) => all('[role="tab"]').find(element => element.querySelector('.sc-tab__text')!.textContent === name)!;
const message = () => find(`${front} .sc-document__messages`).textContent;
const choice = (label: string) => all('.sc-document__choice').find(element => element.textContent === label && element.checkVisibility())!;
const onDisk = (path: EntryPath) => {
  const bytes = backend.controls.readFile(path);
  return bytes && new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
};
const hasFocus = (element: () => Element) => expect.poll(() => document.activeElement === element()).toBe(true);
const type = (keys: string) => userEvent.keyboard(keys);
const toEnd = () => userEvent.keyboard('{Control>}{End}{/Control}');

const mount = async () => {
  editor = document.createElement('sc-editor');
  store?.close();
  store = new DocumentStore(backend, project.id);
  Object.assign(editor, { backend, project, store });
  current = [];
  created = [];
  errors = [];
  editor.addEventListener('scEntryCreated', event => created.push((event as CustomEvent<{ path: EntryPath }>).detail.path));
  editor.addEventListener('scCurrentDocument', event => current.push((event as CustomEvent<EntryPath | null>).detail));
  editor.addEventListener('scError', event => errors.push((event as CustomEvent).detail));
  const main = document.createElement('main');
  main.style.blockSize = '100vh';
  main.append(editor);
  document.body.replaceChildren(main);
  await customElements.whenDefined('sc-editor');
  await expect.poll(() => document.querySelector(`${front} .km-editor__content, .sc-editor__empty`)).not.toBeNull();
};

/** A project with these files, open in the editor. */
const start = async (files: Record<string, string>) => {
  backend.controls.chooseFolder('Roman', files);
  project = (await backend.projects.open())!;
  await mount();
};

const open = async (path: EntryPath) => {
  await editor.openDocument(path);
  expect(current.at(-1)).toBe(path);
  await hasFocus(content);
};

const showSource = async () => {
  kmEditor().mode = 'source';
  await expect.poll(() => content().closest('.km-editor--source')).not.toBeNull();
  await hasFocus(content);
};

beforeEach(() => {
  backend = createSimulation();
  // The class of the errors of this file is not the one of the build: they are given as they come from Tauri.
  for (const [name, access] of Object.entries(backend.documents)) {
    (backend.documents as unknown as Record<string, unknown>)[name] = (...args: unknown[]) =>
      (access as (...args: unknown[]) => Promise<unknown>).apply(backend.documents, args).catch(reason => Promise.reject(toBackendError(reason).details));
  }
});

afterEach(() => {
  expect(errors).toEqual([]);
});

const one = '# Un\n\nIl pleut.\n';
const two = '# Deux\n\nIl neige.\n';

describe('sc-editor', () => {
  it('opens a document in a tab, with the keyboard in its text, and saves what is typed', async () => {
    await start({ 'Un.md': one });
    expect(find('.sc-editor__empty').textContent).toContain(texts.noDocument);
    await open('Un.md');
    expect([tabs(), selected()]).toEqual([['Un'], 'Un']);
    await expect.poll(text).toBe('Un\nIl pleut.');
    expect(find('.sc-editor__words').textContent).toBe(texts.wordCount(3));
    await toEnd();
    await type(' Encore.');
    expect(tab('Un').textContent).toContain(texts.documentUnsaved);
    expect(onDisk('Un.md')).toBe(one);
    await expect.poll(() => onDisk('Un.md'), saved).toBe('# Un\n\nIl pleut. Encore.\n');
    await expect.poll(() => tab('Un').textContent).not.toContain(texts.documentUnsaved);
    expect(find('.sc-editor__words').textContent).toBe(texts.wordCount(4));
    // The same tab, and not another one.
    await editor.openDocument('Un.md');
    expect(tabs()).toEqual(['Un']);
  });

  it('saves when the window loses the focus, and when asked', async () => {
    await start({ 'Un.md': one, 'Deux.md': two });
    await open('Un.md');
    await type('A');
    window.dispatchEvent(new FocusEvent('blur'));
    await expect.poll(() => onDisk('Un.md'), { timeout: 500 }).toBe('# AUn\n\nIl pleut.\n');
    await type('B{Control>}s{/Control}');
    await expect.poll(() => onDisk('Un.md'), { timeout: 500 }).toBe('# ABUn\n\nIl pleut.\n');
    await expect.poll(() => find('sc-editor > p[role="status"]').textContent).toBe(texts.documentSaved('Un.md'));
    await type('C');
    await open('Deux.md');
    await type('D');
    expect(await editor.save()).toBe(true);
    expect([onDisk('Un.md'), onDisk('Deux.md')]).toEqual(['# ABCUn\n\nIl pleut.\n', '# DDeux\n\nIl neige.\n']);
  });

  it('never writes a document that was only read', async () => {
    await start({ 'Un.md': '* un\n* deux\n\n\n' });
    await open('Un.md');
    await type('{ArrowDown}{ArrowRight}');
    expect(await editor.save()).toBe(true);
    expect(onDisk('Un.md')).toBe('* un\n* deux\n\n\n');
  });

  describe('the tabs', () => {
    it('keep the caret, the scroll and the changes to undo of each document', async () => {
      const long = `# Long\n\n${Array.from({ length: 80 }, (_, index) => `Paragraphe ${index}.`).join('\n\n')}\n`;
      await start({ 'Long.md': long, 'Deux.md': two });
      await open('Long.md');
      await toEnd();
      await type('{ArrowLeft}');
      await type(' fin');
      const scroller = () => find(`${front} .sc-document__scroller`);
      await expect.poll(() => scroller().scrollTop).toBeGreaterThan(500);
      const { scrollTop } = scroller();
      await open('Deux.md');
      await type('X');
      await userEvent.click(tab('Long'));
      await hasFocus(content);
      expect(Math.abs(scroller().scrollTop - scrollTop)).toBeLessThanOrEqual(1);
      await type('!');
      expect(text()).toMatch(/Paragraphe 79 fin!\.$/);
      // One step to undo or two, by the time that passed between them.
      for (let step = 0; step < 2 && !text().endsWith('Paragraphe 79.'); step++) await type('{Control>}z{/Control}');
      expect(text()).toMatch(/Paragraphe 79\.$/);
      await userEvent.click(tab('Deux'));
      await hasFocus(content);
      expect(text()).toBe('XDeux\nIl neige.');
      await type('{Control>}z{/Control}');
      await expect.poll(text).toBe('Deux\nIl neige.');
    });

    it('go with the keyboard: arrows, Home, End, Enter, Delete', async () => {
      await start({ 'Un.md': one, 'Deux.md': two, 'Trois.md': '' });
      for (const path of ['Un.md', 'Deux.md', 'Trois.md']) await open(path);
      expect(all('[role="tab"]').map(element => element.tabIndex)).toEqual([-1, -1, 0]);
      tab('Trois').focus();
      await type('{ArrowRight}');
      await hasFocus(() => tab('Un'));
      await type('{ArrowLeft}{ArrowLeft}');
      await hasFocus(() => tab('Deux'));
      await type('{Home}{End}{ArrowLeft}');
      // Going over a tab does not open it.
      expect(selected()).toBe('Trois');
      await type('{Enter}');
      await expect.poll(selected).toBe('Deux');
      await hasFocus(content);
      tab('Deux').focus();
      await type('{Delete}');
      await expect.poll(tabs).toEqual(['Un', 'Trois']);
      await expect.poll(selected).toBe('Trois');
      await hasFocus(content);
      const panel = find(front);
      expect([panel.getAttribute('role'), panel.getAttribute('aria-labelledby'), panel.id]).toEqual(['tabpanel', tab('Trois').id, tab('Trois').getAttribute('aria-controls')]);
    });

    it('go with the shortcuts, from the text', async () => {
      await start({ 'Un.md': one, 'Deux.md': two });
      await open('Un.md');
      await open('Deux.md');
      await type('{Control>}{PageDown}{/Control}');
      await expect.poll(selected).toBe('Un');
      await hasFocus(content);
      await type('{Control>}{PageUp}{/Control}');
      await expect.poll(selected).toBe('Deux');
      const press = (key: string, shiftKey = false) => {
        const event = new KeyboardEvent('keydown', { key, shiftKey, ctrlKey: true, bubbles: true, cancelable: true });
        content().dispatchEvent(event);
        return event.defaultPrevented;
      };
      // The browser of the tests keeps these ones.
      expect(press('Tab')).toBe(true);
      await expect.poll(selected).toBe('Un');
      expect(press('Tab', true)).toBe(true);
      await expect.poll(selected).toBe('Deux');
      await hasFocus(content);
      await type('Z');
      expect(press('w')).toBe(true);
      await expect.poll(tabs).toEqual(['Un']);
      expect(onDisk('Deux.md')).toBe('# ZDeux\n\nIl neige.\n');
      await hasFocus(content);
      press('w');
      await expect.poll(tabs).toEqual([]);
      await hasFocus(() => find('.sc-editor__empty'));
      // Never the shortcut of the web view, which closes the window.
      const event = new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true, cancelable: true });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(current).toEqual(['Un.md', 'Deux.md', 'Un.md', 'Deux.md', 'Un.md', 'Deux.md', 'Un.md', null]);
    });

    it('say which document is which, when two have the same name', async () => {
      await start({ 'Acte I/01.md': one, 'Acte II/01.md': two });
      await open('Acte I/01.md');
      expect(find('[role="tab"]').textContent).toBe('01');
      await open('Acte II/01.md');
      expect(all('.sc-tab__folder').map(element => element.textContent)).toEqual(['Acte I', 'Acte II']);
    });

    it('come back at the next start, without those of the documents that are gone', async () => {
      await start({ 'Un.md': one, 'Deux.md': two, 'Trois.md': '' });
      for (const path of ['Un.md', 'Deux.md', 'Trois.md']) await open(path);
      await userEvent.click(tab('Deux'));
      await expect.poll(selected).toBe('Deux');
      backend.controls.removeEntry('Trois.md');
      const reads: string[] = [];
      const read = backend.documents.read.bind(backend.documents);
      backend.documents.read = (id, path) => {
        reads.push(path);
        return read(id, path);
      };
      await mount();
      await expect.poll(tabs).toEqual(['Un', 'Deux']);
      expect([selected(), text(), current]).toEqual(['Deux', 'Deux\nIl neige.', ['Deux.md']]);
      // Nobody asked for the keyboard, and the other document is read when it is shown.
      expect([document.activeElement, reads]).toEqual([document.body, ['Deux.md']]);
      await editor.focusText();
      await hasFocus(content);
      await userEvent.click(tab('Un'));
      await expect.poll(text).toBe('Un\nIl pleut.');
    });

    it('leave the keyboard to the user who went elsewhere before the text was ready', async () => {
      await start({ 'Un.md': one });
      const elsewhere = document.body.appendChild(document.createElement('button'));
      const { read } = backend.documents;
      let release!: () => void;
      const held = new Promise<void>(resolve => (release = resolve));
      const asked = new Promise<void>(resolve => {
        backend.documents.read = async (...args) => {
          resolve();
          await held;
          return read(...args);
        };
      });
      void editor.openDocument('Un.md');
      const focused = editor.focusText();
      await asked;
      elsewhere.focus();
      release();
      await focused;
      await expect.poll(text).toBe('Un\nIl pleut.');
      expect(document.activeElement).toBe(elsewhere);
      await editor.focusText();
      await hasFocus(content);
    });

    it('are harmless when the storage has anything else', async () => {
      await start({ 'Un.md': one });
      localStorage.setItem(`sc-tabs:${project.id}`, '{"paths":["../x.md",7],"front":{}}');
      await mount();
      expect([tabs(), all('.sc-editor__empty').length]).toEqual([[], 1]);
    });

    it('stay usable when there are twenty of them', async () => {
      const names = Array.from({ length: 20 }, (_, index) => `Chapitre ${index + 1}`);
      await start(Object.fromEntries(names.map(name => [`${name}.md`, one])));
      for (const name of names) await open(`${name}.md`);
      const list = find('.sc-editor__list');
      const inside = (element: HTMLElement) => {
        const [box, bounds] = [element.getBoundingClientRect(), list.getBoundingClientRect()];
        return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
      };
      // With the button that closes it.
      expect(inside(tab(names[19]).closest('.sc-tab')!)).toBe(true);
      expect(inside(tab(names[0]))).toBe(false);
      // The names are whole: their end tells them apart.
      const text = tab(names[19]).querySelector('.sc-tab__text')!;
      expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth);
      tab(names[19]).focus();
      await type('{Home}');
      await hasFocus(() => tab(names[0]));
      await expect.poll(() => inside(tab(names[0]))).toBe(true);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    });
  });

  describe('a change on the disk', () => {
    it('is taken when all was saved, and the caret stays in its place', async () => {
      await start({ 'Un.md': one });
      await open('Un.md');
      await type('A');
      expect(await editor.save()).toBe(true);
      await toEnd();
      await type('{ArrowLeft}{ArrowLeft}');
      backend.controls.writeFile('Un.md', '# Autre titre\n\nIl pleut.\n');
      await expect.poll(text).toBe('Autre titre\nIl pleut.');
      await hasFocus(content);
      expect(message()).toBe('');
      // The changes made before cannot be undone over the new version.
      await type('{Control>}z{/Control}');
      expect(text()).toBe('Autre titre\nIl pleut.');
      await type('|');
      expect(text()).toBe('Autre titre\nIl pleu|t.');
      await expect.poll(() => onDisk('Un.md'), saved).toBe('# Autre titre\n\nIl pleu|t.\n');
    });

    it('is taken by a document whose tab is not in front, or whose text has not the keyboard', async () => {
      await start({ 'Un.md': one, 'Deux.md': two });
      await open('Un.md');
      await toEnd();
      await open('Deux.md');
      backend.controls.writeFile('Un.md', '# Un\n\nIl pleut encore.\n');
      await expect.poll(() => find<HTMLKmEditorElement>('sc-document[hidden] km-editor').value).toBe('# Un\n\nIl pleut encore.');
      await userEvent.click(tab('Un'));
      await expect.poll(text).toBe('Un\nIl pleut encore.');
    });
  });

  describe('a conflict', () => {
    const conflict = async () => {
      await start({ 'Notes/Un.md': one });
      await open('Notes/Un.md');
      await toEnd();
      await type(' À moi.');
      backend.controls.writeFile('Notes/Un.md', '# Un\n\nÀ eux.\n');
      await expect.poll(message).toContain(texts.inConflict('Un.md'));
      // It does not take the keyboard: the sentence goes on.
      await type(' Encore.');
      expect(text()).toBe('Un\nIl pleut. À moi. Encore.');
      expect(tab('Un').textContent).toContain(texts.documentInTrouble);
      expect(await editor.save()).toBe(false);
      expect(onDisk('Notes/Un.md')).toBe('# Un\n\nÀ eux.\n');
    };

    it('keeps mine', async () => {
      await conflict();
      await userEvent.click(choice(texts.keepMine));
      await expect.poll(() => onDisk('Notes/Un.md')).toBe('# Un\n\nIl pleut. À moi. Encore.\n');
      expect(message()).toBe('');
      await hasFocus(content);
      await type(' Suite.');
      await expect.poll(() => onDisk('Notes/Un.md'), saved).toBe('# Un\n\nIl pleut. À moi. Encore. Suite.\n');
    });

    it('takes theirs, with the keyboard', async () => {
      await conflict();
      choice(texts.takeTheirs).focus();
      await type('{Enter}');
      await expect.poll(text).toBe('Un\nÀ eux.');
      expect(message()).toBe('');
      await hasFocus(content);
      expect(onDisk('Notes/Un.md')).toBe('# Un\n\nÀ eux.\n');
    });

    it('keeps both: the text goes on in a new document, next to the other version', async () => {
      await conflict();
      await userEvent.click(choice(texts.keepBoth));
      const copy = `Notes/Un (${texts.copyName(1)}).md`;
      await expect.poll(() => onDisk(copy)).toBe('# Un\n\nIl pleut. À moi. Encore.\n');
      expect(onDisk('Notes/Un.md')).toBe('# Un\n\nÀ eux.\n');
      await expect.poll(tabs).toEqual(['Un', 'Un (ma version)']);
      expect([selected(), current.at(-1)]).toEqual(['Un (ma version)', copy]);
      expect(created).toEqual([copy]);
      await hasFocus(content);
      // The history of the text goes on too.
      await type('{Control>}z{/Control}');
      expect(text()).not.toBe('Un\nIl pleut. À moi. Encore.');
      await userEvent.click(tab('Un'));
      await expect.poll(text).toBe('Un\nÀ eux.');
    });

    it('stays, with the reason, when the choice fails', async () => {
      await conflict();
      backend.controls.failNext({ code: 'diskFailed', detail: 'plus de place' });
      await userEvent.click(choice(texts.keepBoth));
      await expect.poll(message).toContain('plus de place');
      expect(text()).toBe('Un\nIl pleut. À moi. Encore.');
      await userEvent.click(choice(texts.keepBoth));
      await expect.poll(() => tabs().length).toBe(2);
    });
  });

  it('keeps the text of a document that is gone, and creates it again or gives it up', async () => {
    await start({ 'Notes/Un.md': one, 'Deux.md': two });
    await open('Notes/Un.md');
    backend.controls.removeEntry('Notes');
    await expect.poll(message).toContain(texts.isGone('Un.md'));
    await hasFocus(content);
    await type('A');
    await userEvent.click(choice(texts.recreate));
    await expect.poll(() => onDisk('Notes/Un.md')).toBe('# AUn\n\nIl pleut.\n');
    expect(message()).toBe('');
    expect(created).toEqual(['Notes/Un.md']);

    await open('Deux.md');
    backend.controls.removeEntry('Deux.md');
    await expect.poll(message).toContain(texts.isGone('Deux.md'));
    // Closing the tab would lose the text: the user says so.
    await userEvent.click(find('.sc-tab.--front .sc-tab__close'));
    expect(tabs()).toEqual(['Un', 'Deux']);
    await userEvent.click(choice(texts.closeUnsaved));
    await expect.poll(tabs).toEqual(['Un']);
    await hasFocus(content);
  });

  it('tells a save that keeps failing, and tries again', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    const write = backend.documents.write.bind(backend.documents);
    backend.documents.write = () => Promise.reject({ code: 'accessDenied', path: 'Un.md' });
    await type('A');
    // Asked for, so told at once.
    expect(await editor.save()).toBe(false);
    await expect.poll(message).toContain(texts.notSaved);
    expect(message()).toContain('L’accès à');
    await hasFocus(content);
    backend.documents.write = write;
    await userEvent.click(choice(texts.retry));
    await expect.poll(() => onDisk('Un.md')).toBe('# AUn\n\nIl pleut.\n');
    await expect.poll(message).toBe('');
  });

  it('follows a rename that only changes the case, or the type', async () => {
    await start({ 'scène.md': 'INT. GARE - NUIT\n\n*Un* quai.\n' });
    await open('scène.md');
    for (const path of ['Scène.md', 'Scène.fountain']) {
      const from = current.at(-1)!;
      await backend.documents.move(project.id, from, path);
      await editor.entryMoved(from, path);
      await expect.poll(() => tab('Scène')?.title).toBe(path);
      expect(current.at(-1)).toBe(path);
    }
    await expect.poll(() => [kmEditor().type, content().closest('.km-editor--screenplay') !== null]).toEqual(['screenplay', true]);
    await hasFocus(content);
    await toEnd();
    await type(' Seul.');
    await expect.poll(() => onDisk('Scène.fountain'), saved).toBe('INT. GARE - NUIT\n\n*Un* quai. Seul.\n');
  });

  it('waits for a text to be seen before it gives it the keyboard', async () => {
    await start({ 'Un.md': one });
    // As Stencil does until all that is in a component is loaded.
    editor.style.visibility = 'hidden';
    const opened = editor.openDocument('Un.md');
    await expect.poll(() => document.querySelector(`${front} .km-editor__content`)).not.toBeNull();
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(document.activeElement).toBe(document.body);
    editor.style.visibility = '';
    await opened;
    expect(document.activeElement).toBe(content());
  });

  it('waits for a text whose type is loaded meanwhile, which makes it another element', async () => {
    await start({ 'Un.md': one });
    const style = document.createElement('style');
    style.textContent = 'km-editor { visibility: hidden !important; }';
    document.head.append(style);
    const opened = editor.openDocument('Un.md');
    try {
      await expect.poll(() => document.querySelector(`${front} .km-editor__content`)).not.toBeNull();
      await new Promise(resolve => setTimeout(resolve, 100));
      const before = content();
      kmEditor().type = 'plain';
      await expect.poll(() => content() === before).toBe(false);
      await new Promise(resolve => setTimeout(resolve, 100));
    } finally {
      style.remove();
    }
    await opened;
    expect(document.activeElement).toBe(content());
  });

  it('leaves the keyboard where the user went while a document was read', async () => {
    await start({ 'Un.md': one });
    const elsewhere = document.createElement('input');
    document.body.append(elsewhere);
    const read = backend.documents.read.bind(backend.documents);
    backend.documents.read = async (...args) => {
      const content = await read(...args);
      elsewhere.focus();
      return content;
    };
    await editor.openDocument('Un.md');
    await expect.poll(selected).toBe('Un');
    expect(document.activeElement).toBe(elsewhere);
  });

  describe('a document that another place of the page uses', () => {
    it('is the one of its tab, which takes the text when it is shown', async () => {
      await start({ 'Un.md': one, 'Deux.md': two });
      await open('Un.md');
      await open('Deux.md');
      const card = await store!.use('Un.md');
      card.edit('# Un\n\nIl vente.\n');
      await expect.poll(() => tab('Un').textContent).toContain(texts.documentUnsaved);
      await userEvent.click(tab('Un'));
      await expect.poll(text).toBe('Un\nIl vente.');
      await hasFocus(content);
      await toEnd();
      await type(' Fort.');
      expect(card.text).toBe('# Un\n\nIl vente. Fort.\n');
      await expect.poll(() => onDisk('Un.md'), saved).toBe('# Un\n\nIl vente. Fort.\n');
      expect(message()).toBe('');
      card.edit('# Un\n');
      await expect.poll(text).toBe('Un');
      await expect.poll(() => find('.sc-editor__words').textContent).toBe(texts.wordCount(1));
    });

    it('goes on without its tab', async () => {
      await start({ 'Un.md': one });
      await open('Un.md');
      const card = await store!.use('Un.md');
      await type('A');
      await userEvent.click(find('.sc-tab__close'));
      await expect.poll(tabs).toEqual([]);
      expect(onDisk('Un.md')).toBe('# AUn\n\nIl pleut.\n');
      card.edit('# Deux\n');
      await expect.poll(() => onDisk('Un.md'), saved).toBe('# Deux\n');
      await open('Un.md');
      expect(text()).toBe('Deux');
    });

    it('gets a tab that says why, when a save that is asked for is refused', async () => {
      await start({ 'Un.md': one, 'Deux.md': two });
      await open('Deux.md');
      const card = await store!.use('Un.md');
      card.edit('# À moi\n');
      backend.controls.writeFile('Un.md', '# À eux\n');
      expect(await editor.save()).toBe(false);
      await expect.poll(tabs).toEqual(['Deux', 'Un']);
      expect(selected()).toBe('Un');
      expect([message()?.includes(texts.inConflict('Un.md')), text()]).toEqual([true, 'À moi']);
      await userEvent.click(choice(texts.keepMine));
      await expect.poll(message).toBe('');
      expect(await editor.save()).toBe(true);
      expect(onDisk('Un.md')).toBe('# À moi\n');
    });

    it('gets a tab behind, when it is released and cannot be saved', async () => {
      await start({ 'Un.md': one, 'Deux.md': two });
      await open('Deux.md');
      const card = await store!.use('Un.md');
      card.edit('# À moi\n');
      backend.controls.writeFile('Un.md', '# À eux\n');
      card.release();
      await expect.poll(tabs).toEqual(['Deux', 'Un']);
      // The user goes on with the other text.
      expect([selected(), document.activeElement]).toEqual(['Deux', content()]);
      expect(tab('Un').textContent).toContain(texts.documentInTrouble);
      // Its tab does not close either: it says why.
      await userEvent.click(tab('Un').closest('.sc-tab')!.querySelector('.sc-tab__close')!);
      await expect.poll(message).toContain(texts.inConflict('Un.md'));
      expect(text()).toBe('À moi');
    });

    it('is given up everywhere, and goes to the trash everywhere', async () => {
      await start({ 'Un.md': one, 'Deux.md': two });
      await open('Deux.md');
      await open('Un.md');
      const closed: string[] = [];
      for (const path of ['Un.md', 'Deux.md']) {
        const card = await store!.use(path);
        card.listen(event => event === 'closed' && closed.push(path));
      }
      backend.controls.removeEntry('Un.md');
      await expect.poll(message).toContain(texts.isGone('Un.md'));
      await userEvent.click(choice(texts.closeUnsaved));
      await expect.poll(tabs).toEqual(['Deux']);
      expect(closed).toEqual(['Un.md']);
      await backend.documents.trash(project.id, 'Deux.md');
      await editor.entryMoved('Deux.md', null);
      await expect.poll(tabs).toEqual([]);
      expect(closed).toEqual(['Un.md', 'Deux.md']);
    });
  });

  it('says why a document cannot be opened', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    await editor.openDocument('Absent.md');
    await expect.poll(() => errors.length).toBe(1);
    expect(errors.pop()).toMatchObject({ context: texts.openFailed });
    expect([tabs(), selected(), current]).toEqual([['Un'], 'Un', ['Un.md']]);
  });

  it('follows a move and a trash of the application', async () => {
    await start({ 'Notes/Un.md': one, 'Notes/Deux.md': two });
    await open('Notes/Un.md');
    await open('Notes/Deux.md');
    await type('A');
    expect(await editor.save()).toBe(true);
    await backend.documents.move(project.id, 'Notes', 'Archives');
    await editor.entryMoved('Notes', 'Archives');
    expect(current.at(-1)).toBe('Archives/Deux.md');
    await type('B');
    await expect.poll(() => onDisk('Archives/Deux.md'), saved).toBe('# ABDeux\n\nIl neige.\n');
    await backend.documents.trash(project.id, 'Archives/Deux.md');
    await editor.entryMoved('Archives/Deux.md', null);
    await expect.poll(tabs).toEqual(['Un']);
    await expect.poll(() => current.at(-1)).toBe('Archives/Un.md');
  });

  describe('a document the rich view would change', () => {
    const page = '<div>\n  <p>Un</p>\n</div>\n\nDeux _mots_.\n';

    it('opens in the source view, where nothing changes but what is typed', async () => {
      await start({ 'Page.md': page });
      await open('Page.md');
      expect([kmEditor().mode, text()]).toEqual(['source', page.trim().replace('\n\n', '\n')]);
      expect(message()).toContain(texts.isProtected);
      expect(message()).toContain(`${texts.protectedLine(2)} <p>Un</p>`);
      await toEnd();
      await type(' Trois.');
      await expect.poll(() => onDisk('Page.md'), saved).toBe(`${page.trim()} Trois.\n`);
    });

    it('is only shown in the rich view, until the user chooses to write there', async () => {
      await start({ 'Page.md': page });
      await open('Page.md');
      await userEvent.click(choice(texts.showPreview));
      await expect.poll(() => [kmEditor().mode, kmEditor().readonly]).toEqual(['rich', true]);
      expect(message()).toContain(texts.isPreview);
      await hasFocus(content);
      await type('X');
      await userEvent.keyboard('{Control>}z{/Control}');
      expect(await editor.save()).toBe(true);
      expect(onDisk('Page.md')).toBe(page);

      await userEvent.click(choice(texts.backToSource));
      await expect.poll(() => [kmEditor().mode, kmEditor().readonly]).toEqual(['source', false]);
      await userEvent.click(choice(texts.showPreview));
      await userEvent.click(choice(texts.editAnyway));
      await expect.poll(() => [kmEditor().mode, kmEditor().readonly, message()]).toEqual(['rich', false, '']);
      await hasFocus(content);
      await toEnd();
      await type(' Trois.');
      await expect.poll(() => onDisk('Page.md'), saved).toContain('Deux *mots*. Trois.\n');
    });

    it('protects a text that became one in the source view', async () => {
      await start({ 'Un.md': one });
      await open('Un.md');
      await showSource();
      await toEnd();
      await type('&nbsp;!');
      kmEditor().mode = 'rich';
      await expect.poll(() => [kmEditor().readonly, message()?.includes(texts.isPreview)]).toEqual([true, true]);
      await expect.poll(() => onDisk('Un.md'), saved).toBe('# Un\n\nIl pleut.&nbsp;!\n');
    });

    it('follows the disk: a version that changes the protection, and no way back to the old one', async () => {
      await start({ 'Page.md': page });
      await open('Page.md');
      backend.controls.writeFile('Page.md', one);
      await expect.poll(() => [kmEditor().mode, text(), message()]).toEqual(['rich', 'Un\nIl pleut.', '']);
      await hasFocus(content);
      await type('{Control>}z{/Control}');
      expect(text()).toBe('Un\nIl pleut.');
      backend.controls.writeFile('Page.md', page);
      await expect.poll(() => [kmEditor().mode, text()]).toEqual(['source', page.trim().replace('\n\n', '\n')]);
      await hasFocus(content);
    });
  });

  it('never writes the old text of a protected document over a version that has just come', async () => {
    const old = '<div>\n  <p>Un</p>\n</div>\n';
    const other = '<div>\n  <p>Deux</p>\n</div>\n';
    await start({ 'Page.md': old });
    await open('Page.md');
    const { document: opened } = find<HTMLScDocumentElement>(front);
    const before = kmEditor();
    backend.controls.writeFile('Page.md', other);
    // Before the page shows the new version, a key goes to the editor that has the old one.
    while (opened.text !== other) await Promise.resolve();
    before.dispatchEvent(new CustomEvent('kmInput', { bubbles: true, detail: { value: `${old.trim()}X` } }));
    expect(opened.text).toBe(other);
    await expect.poll(text).toBe(other.trim());
    expect(await editor.save()).toBe(true);
    expect(onDisk('Page.md')).toBe(other);
  });

  it('keeps the front matter out of the text, and to the byte', async () => {
    const head = '---\ntitle:   "Un"\ntags: [a,b]\n---\n\n';
    await start({ 'Un.md': `${head}${one}\n` });
    await open('Un.md');
    expect([kmEditor().mode, text()]).toEqual(['rich', 'Un\nIl pleut.']);
    expect(find(`${front} details pre`).textContent).toBe(head.trim());
    await type('A');
    await expect.poll(() => onDisk('Un.md'), saved).toBe(`${head}# AUn\n\nIl pleut.\n\n`);
  });

  it('shows only the text in the focus mode, and still what needs a decision', async () => {
    await start({ 'Un.md': one, 'Deux.md': two });
    await open('Un.md');
    await open('Deux.md');
    await expect.poll(() => document.querySelector(`${front} km-toolbar`)).not.toBeNull();
    editor.focusMode = true;
    const visible = (selector: string) => all(selector).some(element => element.checkVisibility());
    await expect.poll(() => ['[role="tab"]', 'km-toolbar', '.sc-editor__words', '.km-editor__content'].map(visible)).toEqual([false, false, false, true]);
    await hasFocus(content);
    await type('A');
    backend.controls.writeFile('Deux.md', one);
    await expect.poll(() => choice(texts.keepMine)?.checkVisibility()).toBe(true);
    await userEvent.click(choice(texts.keepMine));
    await expect.poll(message).toBe('');

    // Another document: one line, and the way to it.
    backend.controls.removeEntry('Un.md');
    await expect.poll(() => find('.sc-editor__elsewhere').textContent).toContain(texts.troubleElsewhere('Un.md'));
    await hasFocus(content);
    await userEvent.click(choice(texts.seeDocument));
    await expect.poll(message).toContain(texts.isGone('Un.md'));
  });

  it('takes a click beside the column for one in the text', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    const zone = find('sc-document');
    const line = content().querySelector('p')!.getBoundingClientRect();
    const { left, top } = zone.getBoundingClientRect();
    expect(line.left - left).toBeGreaterThan(40);
    (document.activeElement as HTMLElement).blur();
    await userEvent.click(zone, { position: { x: 10, y: line.top - top + line.height / 2 } });
    await hasFocus(content);
    await type('X');
    await expect.poll(() => content().querySelector('p')!.textContent).toMatch(/^X/);
  });

  it('is quiet in a small window', async () => {
    await page.viewport(360, 240);
    await start({ 'Un document au nom vraiment très long.md': one });
    await open('Un document au nom vraiment très long.md');
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(360);
    expect(content().getBoundingClientRect().right).toBeLessThanOrEqual(360);
  });
});
