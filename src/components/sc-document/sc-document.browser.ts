import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { toBackendError } from '../../backend/errors';
import type { EntryPath, Project } from '../../backend/generated';
import { createSimulation, type Simulation } from '../../backend/simulation/simulation';
import { DocumentStore } from '../../documents/document-store';
import type { LiveDocument } from '../../documents/live-document';
import { fr as texts } from '../../i18n/fr';

// Two pages of one document, as a tab and a card of a view have.

// The pause before a save is over: a second, and some time to write.
const saved = { timeout: 4000 };

let backend: Simulation;
let project: Project;
let store: DocumentStore;
let writes: number;

interface Page {
  element: HTMLScDocumentElement;
  live: LiveDocument;
  editor: () => HTMLKmEditorElement;
  content: () => HTMLElement;
  text: () => string;
  message: () => string | null;
  choose: (label: string) => Promise<void>;
  /** The keyboard goes to the end of the text, by a click. */
  enter: () => Promise<void>;
}

const type = (keys: string) => userEvent.keyboard(keys);
const undo = () => type('{Control>}z{/Control}');
const onDisk = (path: EntryPath) => {
  const bytes = backend.controls.readFile(path);
  return bytes && new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
};

const mount = async (path: EntryPath, reading = false): Promise<Page> => {
  const live = await store.use(path);
  const element = document.createElement('sc-document');
  Object.assign(element, { document: live, front: true, reading });
  const zone = document.createElement('section');
  zone.style.blockSize = '50vh';
  zone.append(element);
  document.body.append(zone);
  const editor = () => element.querySelector('km-editor')!;
  const content = () => element.querySelector<HTMLElement>('.km-editor__content')!;
  const page: Page = {
    element,
    live,
    editor,
    content,
    text: () => content().innerText.trim().replace(/\n+/g, '\n'),
    message: () => element.querySelector('.sc-document__messages')!.textContent,
    choose: label => userEvent.click(Array.from(element.querySelectorAll('.sc-document__choice')).find(choice => choice.textContent === label)!),
    enter: async () => {
      await userEvent.click(content());
      await expect.poll(() => document.activeElement === content()).toBe(true);
      await type('{Control>}{End}{/Control}');
    },
  };
  await expect.poll(content).not.toBeNull();
  await expect.poll(() => content().checkVisibility({ visibilityProperty: true })).toBe(true);
  return page;
};

const start = async (path: EntryPath, text: string) => {
  backend.controls.chooseFolder('Roman', { [path]: text });
  project = (await backend.projects.open())!;
  store = new DocumentStore(backend, project.id);
  return [await mount(path), await mount(path)] as const;
};

beforeEach(() => {
  backend = createSimulation();
  writes = 0;
  // The class of the errors of this file is not the one of the build: they are given as they come from Tauri.
  for (const [name, access] of Object.entries(backend.documents)) {
    (backend.documents as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
      if (name === 'write') writes++;
      return (access as (...args: unknown[]) => Promise<unknown>)(...args).catch(reason => Promise.reject(toBackendError(reason).details));
    };
  }
});

afterEach(() => store.close());

const one = '# Un\n\nIl pleut.\n';

describe('a page that is only read', () => {
  it('has the height of its text, follows it, and changes nothing', async () => {
    // The editor would write this table and this note in another way: its page would be in the source view, with a message.
    const source = `---\nétat: relu\n---\n\n# Un\n\nIl pleut[^1].\n\n[^1]: Fort.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n${'\nEncore.\n'.repeat(60)}`;
    backend.controls.chooseFolder('Roman', { 'Un.md': source });
    store = new DocumentStore(backend, (await backend.projects.open())!.id);
    const page = await mount('Un.md', true);
    expect([page.message(), page.element.querySelector('km-toolbar, .sc-document__front-matter')]).toEqual(['', null]);
    expect(page.content().querySelector('h1')!.textContent).toBe('Un');
    expect(page.element.scrollHeight).toBeGreaterThan(innerHeight);
    const scroller = page.element.querySelector('.sc-document__scroller')!;
    expect(scroller.scrollHeight).toBe(scroller.clientHeight);
    await userEvent.click(page.content().querySelector('h1')!);
    await type('Rien');
    expect(page.live.text).toBe(source);
    backend.controls.writeFile('Un.md', '# Deux\n');
    await expect.poll(page.text).toBe('Deux');
    expect(writes).toBe(0);
  });
});

describe('two pages of one document', () => {
  it('show what is typed in the other, with one save and no conflict', async () => {
    const [here, there] = await start('Un.md', one);
    await here.enter();
    await type(' Encore.');
    await expect.poll(there.text).toBe('Un\nIl pleut. Encore.');
    expect(document.activeElement).toBe(here.content());
    await there.enter();
    await type(' Toujours.');
    await expect.poll(here.text).toBe('Un\nIl pleut. Encore. Toujours.');
    await here.enter();
    await type(' Fin.');
    await expect.poll(() => onDisk('Un.md'), saved).toBe('# Un\n\nIl pleut. Encore. Toujours. Fin.\n');
    await expect.poll(there.text).toBe('Un\nIl pleut. Encore. Toujours. Fin.');
    expect([here.message(), there.message()]).toEqual(['', '']);
    // No page writes what it was given.
    const before = writes;
    await new Promise(resolve => setTimeout(resolve, 1500));
    expect(writes).toBe(before);
  });

  it('keep the caret and the changes to undo of the one that types, and undo nothing of the other', async () => {
    const [here, there] = await start('Un.md', one);
    await here.enter();
    await type('{ArrowLeft}');
    await type(' fort');
    await type('!');
    expect(here.text()).toBe('Un\nIl pleut fort!.');
    for (let step = 0; step < 3 && here.text() !== 'Un\nIl pleut.'; step++) await undo();
    expect(here.text()).toBe('Un\nIl pleut.');
    await expect.poll(there.text).toBe('Un\nIl pleut.');

    await type('A');
    await expect.poll(there.text).toBe('Un\nIl pleutA.');
    await there.enter();
    await undo();
    expect([there.text(), here.text()]).toEqual(['Un\nIl pleutA.', 'Un\nIl pleutA.']);
    await type('B');
    await expect.poll(here.text).toBe('Un\nIl pleutA.B');
    await undo();
    await expect.poll(here.text).toBe('Un\nIl pleutA.');
  });

  it('say a conflict both, until it is solved in one', async () => {
    const [here, there] = await start('Un.md', one);
    await here.enter();
    await type(' À moi.');
    backend.controls.writeFile('Un.md', '# Un\n\nÀ eux.\n');
    for (const page of [here, there]) await expect.poll(page.message).toContain(texts.inConflict('Un.md'));
    // The text of the conflict is one too.
    await there.enter();
    await type(' À nous.');
    await expect.poll(here.text).toBe('Un\nIl pleut. À moi. À nous.');
    await there.choose(texts.keepMine);
    for (const page of [here, there]) await expect.poll(page.message).toBe('');
    await expect.poll(() => onDisk('Un.md')).toBe('# Un\n\nIl pleut. À moi. À nous.\n');

    await here.enter();
    await type(' Suite.');
    backend.controls.writeFile('Un.md', '# Un\n\nÀ eux.\n');
    await expect.poll(there.message).toContain(texts.inConflict('Un.md'));
    await here.choose(texts.takeTheirs);
    for (const page of [here, there]) await expect.poll(() => [page.message(), page.text()]).toEqual(['', 'Un\nÀ eux.']);
    expect(onDisk('Un.md')).toBe('# Un\n\nÀ eux.\n');
  });

  it('follow a rename, and the type it gives', async () => {
    const [here, there] = await start('Un.md', one);
    await here.enter();
    await type(' Encore.');
    expect(await store.save()).toEqual([]);
    await backend.documents.move(project.id, 'Un.md', 'Deux.txt');
    store.entryMoved('Un.md', 'Deux.txt');
    for (const page of [here, there]) await expect.poll(() => [page.live.path, page.editor().type, page.text()]).toEqual(['Deux.txt', 'plain', '# Un\nIl pleut. Encore.']);
    await there.enter();
    await type('Fin.');
    await expect.poll(here.text).toBe('# Un\nIl pleut. Encore.\nFin.');
    await expect.poll(() => onDisk('Deux.txt'), saved).toBe('# Un\n\nIl pleut. Encore.\nFin.\n');
    expect(onDisk('Un.md')).toBeUndefined();
  });

  it('each keep their view: the source in one, the rich text in the other', async () => {
    const [here, there] = await start('Un.md', `---\ntitre: Un\n---\n\n${one}`);
    here.editor().mode = 'source';
    await expect.poll(here.text).toBe('# Un\nIl pleut.');
    await here.enter();
    await type(' **Fort.**');
    await expect.poll(there.text).toBe('Un\nIl pleut. Fort.');
    expect([here.editor().mode, there.editor().mode]).toEqual(['source', 'rich']);
    await there.enter();
    await type(' Encore.');
    await expect.poll(here.text).toMatch(/^# Un\nIl pleut\. \*\*Fort\..*Encore\./);
    expect([here.editor().mode, there.editor().mode]).toEqual(['source', 'rich']);
    await expect.poll(() => onDisk('Un.md'), saved).toMatch(/^---\ntitre: Un\n---\n\n# Un\n\nIl pleut\. \*\*Fort\..*Encore\./);
  });

  it('protect the text both, when it is typed in one', async () => {
    const [here, there] = await start('Un.md', one);
    here.editor().mode = 'source';
    await expect.poll(here.text).toBe('# Un\nIl pleut.');
    await here.enter();
    await type('&nbsp;!');
    await expect.poll(() => [there.editor().mode, there.text()]).toEqual(['source', '# Un\nIl pleut.&nbsp;!']);
    expect(there.message()).toContain(texts.isProtected);
    await there.enter();
    await type('?');
    await expect.poll(here.text).toBe('# Un\nIl pleut.&nbsp;!?');
    await expect.poll(() => onDisk('Un.md'), saved).toBe('# Un\n\nIl pleut.&nbsp;!?\n');
  });

  it('a hidden one waits to be shown to take the text, whatever hides it', async () => {
    const [here, there] = await start('Un.md', one);
    const zone = there.element.parentElement!;
    const hide: Record<string, (hidden: boolean) => void> = {
      zone: hidden => (zone.hidden = hidden),
      front: hidden => (there.element.front = !hidden),
      covered: hidden => (there.element.covered = hidden),
    };
    let expected = 'Un\nIl pleut.';
    for (const [name, set] of Object.entries(hide)) {
      set(true);
      await expect.poll(() => there.content().checkVisibility()).toBe(false);
      await here.enter();
      const before = there.editor().value;
      await type(` ${name}`);
      expected += ` ${name}`;
      expect(there.live.text).toContain(name);
      expect(there.editor().value).toBe(before);
      set(false);
      await expect.poll(there.text).toBe(expected);
    }
    await there.enter();
    await type('.');
    await expect.poll(here.text).toBe(`${expected}.`);
  });

  it('a hidden one never brings its old text back', async () => {
    const [here, there] = await start('Un.md', one);
    there.element.front = false;
    await expect.poll(() => there.content().checkVisibility()).toBe(false);
    await here.enter();
    await type(' Encore.');
    there.editor().dispatchEvent(new CustomEvent('kmInput', { bubbles: true, detail: { value: '# Un\n\nIl pleut.X' } }));
    expect(here.live.text).toBe('# Un\n\nIl pleut. Encore.\n');
    // What a plugin reads, and where it writes, is the text of now.
    expect((await there.element.readContent()).text).toBe('# Un\n\nIl pleut. Encore.');
    await type(' Fin.');
    expect(await there.element.replaceContent('Rien', { expected: '# Un\n\nIl pleut. Encore.' })).toBe(false);
    expect(await there.element.replaceContent('# Deux', { expected: '# Un\n\nIl pleut. Encore. Fin.' })).toBe(true);
    await expect.poll(here.text).toBe('Deux');
  });
});
