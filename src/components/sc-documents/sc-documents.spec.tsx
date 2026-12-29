import { h, render } from '@stencil/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Entry } from '../../backend/generated';
import { createSimulation, type Simulation } from '../../backend/simulation/simulation';
import { fr as texts } from '../../i18n/fr';
import '../sc-menu/sc-menu';
import type { TreeNode } from './nodes';
import './sc-documents';

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
});

const wait = () => new Promise(resolve => setTimeout(resolve));

/** A simulation whose sample project is open. */
const openProject = async () => {
  const backend = createSimulation();
  const [{ id }] = await backend.projects.recent();
  const project = await backend.projects.reopen(id);
  return { backend, project };
};

type Open = Awaited<ReturnType<typeof openProject>>;

const mount = async ({ backend, project }: Open, save = vi.fn(async () => true)) => {
  const opened = vi.fn();
  const moved = vi.fn();
  const failed = vi.fn();
  const { root, waitForChanges } = await render(
    <sc-documents
      backend={backend}
      project={project}
      save={save}
      onScOpenDocument={(event: CustomEvent) => opened(event.detail.path)}
      onScEntryMoved={(event: CustomEvent) => moved(event.detail)}
      onScError={(event: CustomEvent) => failed(event.detail)}
    ></sc-documents>,
  );
  const settle = async () => {
    for (let turn = 0; turn < 4; turn++) {
      await wait();
      await waitForChanges();
    }
  };
  await settle();
  const find = <T extends Element = HTMLElement>(selector: string) => root.querySelector<T & HTMLElement>(selector);
  // `ds-tree` is not defined here: what it gets is read on the element, what it says is played.
  const tree = () => find<HTMLDsTreeElement>('ds-tree')!;
  const say = async (name: string, detail: unknown) => {
    tree().dispatchEvent(new CustomEvent(name, { detail, bubbles: true, cancelable: true }));
    await settle();
  };
  const nodes = () => tree().items as TreeNode[];
  const top = () => nodes().map(node => node.key);
  const click = async (element: HTMLElement) => {
    element.click();
    await settle();
  };
  /** The menu of a node, then one of its items. */
  const choose = async (key: string, id: string) => {
    await say('itemContextMenu', { key, x: 0, y: 0 });
    await click(find(`.sc-menu__item[data-id="${id}"]`)!);
  };
  const enter = async (key: string) => {
    find('.sc-documents__tree')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await say('itemActivate', { key });
  };
  return { root, backend, project, save, opened, moved, failed, settle, find, tree, say, nodes, top, click, choose, enter };
};

const start = async () => mount(await openProject());

describe('sc-documents', () => {
  it('gives the tree the entries of the project', async () => {
    const { top, tree } = await start();
    expect(top()).toEqual(['Chapitres', 'Notes', 'Scénario', 'Carte.png']);
    expect(tree().labels).toBe(texts.treeLabels);
  });

  it('opens a document on Enter, not on a double click, and says why a file does not open', async () => {
    const { opened, say, enter, find, nodes, tree } = await start();
    await enter('Notes');
    expect(tree().expanded).toEqual(['Notes']);
    await enter('Notes/Idées.txt');
    expect(opened).toHaveBeenCalledExactlyOnceWith('Notes/Idées.txt');
    await enter('Carte.png');
    expect(find('.sc-documents__note')!.textContent).toBe(texts.cannotOpen('Carte.png'));
    // What a double click activates, its first click did already.
    find('.sc-documents__tree')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    await say('itemActivate', { key: 'Notes/Personnages.md' });
    expect(opened).toHaveBeenCalledOnce();
    expect(nodes()).toHaveLength(4);
  });

  it('keeps the open folders for the project, and ignores what it cannot read', async () => {
    const open = await openProject();
    storage.set(`sc-expanded:${open.project.id}`, '{"not":"a list"');
    const { say, tree } = await mount(open);
    expect(tree().expanded).toEqual([]);
    await say('expandChange', { key: 'Notes', expanded: true, keys: ['Notes', 'gone'] });
    expect(storage.get(`sc-expanded:${open.project.id}`)).toBe('["Notes"]');
    expect((await mount(open)).tree().expanded).toEqual(['Notes']);
  });

  describe('the free order', () => {
    it('gives a place to what is moved, in its folder or another one that is open', async () => {
      const { backend, project, say, top, save, moved, nodes } = await start();
      const move = vi.spyOn(backend.documents, 'move');
      await say('itemMove', { keys: ['Carte.png'], parent: null, index: 1 });
      expect(top()).toEqual(['Chapitres', 'Carte.png', 'Notes', 'Scénario']);
      await say('itemMove', { keys: ['Carte.png'], parent: null, index: 0 });
      expect(top()).toEqual(['Carte.png', 'Chapitres', 'Notes', 'Scénario']);
      // The texts do not change.
      expect(save).not.toHaveBeenCalled();
      expect(moved).not.toHaveBeenCalled();

      await say('expandChange', { key: 'Notes', expanded: true, keys: ['Notes'] });
      await say('itemMove', { keys: ['Carte.png'], parent: 'Notes', index: 1 });
      expect(move).toHaveBeenLastCalledWith(project.id, 'Carte.png', 'Notes/Carte.png', { path: 'Notes/Idées.txt', side: 'after' });
      expect(
        nodes()[1]
          .children!.map(({ key }) => key)
          .slice(0, 2),
      ).toEqual(['Notes/Idées.txt', 'Notes/Carte.png']);
      await say('itemMove', { keys: ['Notes/Carte.png'], parent: 'Chapitres', index: 3 });
      expect(move).toHaveBeenLastCalledWith(project.id, 'Notes/Carte.png', 'Chapitres/Carte.png', undefined);
    });

    it('gives none while the tree shows another order or a filter', async () => {
      const { backend, project, say, click, find } = await start();
      const move = vi.spyOn(backend.documents, 'move');
      await click(find('[data-action="view"]')!);
      await click(find('[data-id="sort:name"]')!);
      await say('itemMove', { keys: ['Carte.png'], parent: null, index: 0 });
      expect(move).not.toHaveBeenCalled();
      await click(find('[data-action="view"]')!);
      await click(find('[data-id="sort:free"]')!);
      await click(find('[data-action="view"]')!);
      await click(find('[data-id="filter:brouillon"]')!);
      await say('itemMove', { keys: ['Scénario'], parent: 'Chapitres', index: 0 });
      expect(move).toHaveBeenLastCalledWith(project.id, 'Scénario', 'Chapitres/Scénario', undefined);
    });

    it('puts a new document after the one selected', async () => {
      const { backend, project, say, click, find, top, nodes } = await start();
      const move = vi.spyOn(backend.documents, 'move');
      await say('selectedChange', { keys: ['Carte.png'] });
      await say('itemMove', { keys: ['Carte.png'], parent: null, index: 1 });
      await click(find('[data-action="new"]')!);
      await click(find('[data-id="new:markdown"]')!);
      expect(nodes()[2].label).toBe('');
      await say('itemRename', { key: '.new', label: 'Zone', previousLabel: '' });
      expect(top()).toEqual(['Chapitres', 'Carte.png', 'Zone.md', 'Notes', 'Scénario']);
      expect(move).toHaveBeenLastCalledWith(project.id, 'Zone.md', 'Zone.md', { path: 'Carte.png', side: 'after' });
    });
  });

  describe('a document that has children', () => {
    const withPair = async () => {
      const open = await openProject();
      open.backend.controls.writeFile('Chapitres.md', 'Le résumé.');
      return mount(open);
    };

    it('is one node, that opens its text, and folds by itself', async () => {
      const { top, nodes, tree, say, opened, enter, project, backend, settle } = await withPair();
      expect(top()).toEqual(['Notes', 'Scénario', 'Carte.png', 'Chapitres.md']);
      expect(nodes()[3].children).toHaveLength(3);
      await enter('Chapitres.md');
      expect(opened).toHaveBeenCalledExactlyOnceWith('Chapitres.md');
      expect(tree().expanded).toEqual([]);
      await say('expandChange', { key: 'Chapitres.md', expanded: true, keys: ['Chapitres.md'] });
      expect(tree().expanded).toEqual(['Chapitres.md']);
      expect(storage.get(`sc-expanded:${project.id}`)).toBe('["Chapitres"]');

      // Its text goes away elsewhere: a folder is left, still open and selected.
      backend.controls.removeEntry('Chapitres.md');
      await settle();
      expect(top()).toEqual(['Chapitres', 'Notes', 'Scénario', 'Carte.png']);
      expect(tree().expanded).toEqual(['Chapitres']);
    });

    it('moves with what it holds, and tells both parts', async () => {
      const { say, moved, tree, backend, top } = await withPair();
      await say('selectedChange', { keys: ['Chapitres/01 - Le départ.md'] });
      await say('expandChange', { key: 'Chapitres.md', expanded: true, keys: ['Chapitres.md'] });
      await say('itemRename', { key: 'Chapitres.md', label: 'Livre', previousLabel: 'Chapitres' });
      expect(moved.mock.calls).toEqual([[{ from: 'Chapitres.md', to: 'Livre.md' }], [{ from: 'Chapitres', to: 'Livre' }]]);
      expect(backend.controls.readFile('Livre/01 - Le départ.md')).toBeDefined();
      expect(top()).toContain('Livre.md');
      expect(tree().expanded).toContain('Livre.md');
      expect(tree().selected).toEqual(['Livre/01 - Le départ.md']);
    });

    it('goes to the trash with what it holds, after a question that counts it', async () => {
      const { choose, find, click, moved, top } = await withPair();
      await choose('Chapitres.md', 'trash');
      expect(find('dialog')!.textContent).toContain(texts.trashDocumentTitle('Chapitres.md'));
      expect(find('dialog')!.textContent).toContain(texts.trashFolderContent(3, 0));
      await click(find('[data-answer="confirm"]')!);
      expect(moved.mock.calls.map(([{ from }]) => from)).toEqual(['Chapitres.md', 'Chapitres']);
      expect(top()).toEqual(['Notes', 'Scénario', 'Carte.png']);
    });

    it('gets its first child from its menu, in a folder made for it', async () => {
      const { choose, say, tree, nodes, backend, opened } = await start();
      await say('expandChange', { key: 'Notes', expanded: true, keys: ['Notes'] });
      await choose('Notes/Idées.txt', 'new:markdown');
      expect(tree().expanded).toEqual(['Notes', 'Notes/Idées.txt']);
      await say('itemRename', { key: 'Notes/Idées/.new', label: 'Le train', previousLabel: '' });
      expect(backend.controls.readFile('Notes/Idées/Le train.md')).toBeDefined();
      const ideas = nodes()[1].children!.find(({ key }) => key === 'Notes/Idées.txt')!;
      expect(ideas.children).toMatchObject([{ key: 'Notes/Idées/Le train.md' }]);
      expect(opened).toHaveBeenLastCalledWith('Notes/Idées/Le train.md');
    });

    it('is made from a folder that gets a text', async () => {
      const { choose, top, opened, tree } = await start();
      await choose('Notes', 'text');
      expect(top()).toEqual(['Chapitres', 'Scénario', 'Carte.png', 'Notes.md']);
      expect(opened).toHaveBeenCalledExactlyOnceWith('Notes.md');
      expect(tree().selected).toEqual(['Notes.md']);
    });
  });

  describe('the changes of the user', () => {
    it('saves, moves on the disk, tells it, then reads the tree again', async () => {
      const { backend, save, moved, say, top, tree } = await start();
      await say('expandChange', { key: 'Notes', expanded: true, keys: ['Notes'] });
      await say('itemRename', { key: 'Notes', label: 'Carnets', previousLabel: 'Notes' });
      expect(save).toHaveBeenCalledOnce();
      expect(backend.controls.readFile('Carnets/Idées.txt')).toBeDefined();
      expect(moved).toHaveBeenCalledExactlyOnceWith({ from: 'Notes', to: 'Carnets' });
      expect(top()).toEqual(['Carnets', 'Chapitres', 'Scénario', 'Carte.png']);
      expect(tree().expanded).toContain('Carnets');

      await say('itemMove', { keys: ['Carte.png'], parent: 'Carnets', index: 0 });
      expect(moved).toHaveBeenLastCalledWith({ from: 'Carte.png', to: 'Carnets/Carte.png' });
      // Only its place in the folder changes: no document moves.
      await say('itemMove', { keys: ['Carnets/Carte.png'], parent: 'Carnets', index: 3 });
      expect(moved).toHaveBeenCalledTimes(2);
    });

    it('does nothing when the text could not be saved', async () => {
      const { backend, moved, say, choose, click, find, failed } = await mount(
        await openProject(),
        vi.fn(async () => false),
      );
      await say('itemMove', { keys: ['Carte.png'], parent: 'Notes', index: 0 });
      await choose('Carte.png', 'trash');
      await click(find('[data-answer="confirm"]')!);
      expect(backend.controls.readFile('Carte.png')).toBeDefined();
      expect(moved).not.toHaveBeenCalled();
      expect(failed).not.toHaveBeenCalled();
    });

    it('tells what failed, and keeps the tree right', async () => {
      const { backend, failed, moved, say, top } = await start();
      backend.controls.failNext({ code: 'accessDenied', path: 'Notes' });
      await say('itemRename', { key: 'Notes', label: 'Carnets', previousLabel: 'Notes' });
      expect(failed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ context: texts.moveFailed('Notes') }));
      expect(moved).not.toHaveBeenCalled();
      expect(top()).toEqual(['Chapitres', 'Notes', 'Scénario', 'Carte.png']);
    });

    it('makes the changes one after the other', async () => {
      const { say, top, tree, settle } = await start();
      tree().dispatchEvent(new CustomEvent('itemRename', { detail: { key: 'Notes', label: 'A', previousLabel: 'Notes' } }));
      tree().dispatchEvent(new CustomEvent('itemRename', { detail: { key: 'Scénario', label: 'B', previousLabel: 'Scénario' } }));
      await settle();
      await say('selectedChange', { keys: [] });
      expect(top()).toEqual(['A', 'B', 'Chapitres', 'Carte.png']);
    });

    it('asks before the trash, and can be given up', async () => {
      const { backend, moved, choose, click, find } = await start();
      await choose('Chapitres', 'trash');
      expect(find('dialog')!.textContent).toContain(texts.trashFolderContent(3, 0));
      await click(find('[data-answer="cancel"]')!);
      expect(find('dialog')).toBeNull();
      await choose('Chapitres', 'trash');
      await click(find('[data-answer="confirm"]')!);
      expect(backend.controls.readFile('Chapitres/01 - Le départ.md')).toBeUndefined();
      expect(moved).toHaveBeenCalledExactlyOnceWith({ from: 'Chapitres', to: null });
    });

    it('changes the type of a document by its extension', async () => {
      const { moved, choose } = await start();
      await choose('Notes/Personnages.md', 'type:plain');
      expect(moved).toHaveBeenCalledExactlyOnceWith({ from: 'Notes/Personnages.md', to: 'Notes/Personnages.txt' });
    });

    it('creates from the menu of a folder, with a node that is not on the disk yet', async () => {
      const { backend, opened, choose, say, nodes } = await start();
      await choose('Notes', 'new:screenplay');
      const notes = () => nodes().find(node => node.key === 'Notes')!;
      expect(notes().children![0]).toMatchObject({ key: 'Notes/.new', label: '', icon: 'screenplay' });
      await say('itemRename', { key: 'Notes/.new', label: 'Scène', previousLabel: '' });
      expect(backend.controls.readFile('Notes/Scène.fountain')).toBeDefined();
      expect(opened).toHaveBeenCalledExactlyOnceWith('Notes/Scène.fountain');
      expect(notes().children!.map(node => node.key)).not.toContain('Notes/.new');
    });

    it('offers to create the first document of an empty project', async () => {
      const backend = createSimulation();
      backend.controls.chooseFolder('Vide', {});
      const project = (await backend.projects.open())!;
      const { find, click, say, top, opened } = await mount({ backend, project });
      expect(find('.sc-documents__empty p')!.textContent).toBe(texts.emptyProject);
      await click(find('.sc-documents__first')!);
      await say('itemRename', { key: '.new', label: 'Un', previousLabel: '' });
      expect(top()).toEqual(['Un.md']);
      expect(opened).toHaveBeenCalledExactlyOnceWith('Un.md');
    });
  });

  describe('the changes made elsewhere', () => {
    /** A project whose reads are counted, and answered when the test says. */
    const counted = async (backend: Simulation) => {
      const read = backend.documents.tree.bind(backend.documents);
      const answers: ((entries: Entry[]) => void)[] = [];
      const reads = vi.spyOn(backend.documents, 'tree');
      return { reads, read, answers, hold: () => reads.mockImplementation(() => new Promise(resolve => answers.push(resolve))) };
    };

    it('reads the tree once for many changes', async () => {
      const app = await start();
      const { reads } = await counted(app.backend);
      for (let index = 0; index < 20; index++) app.backend.controls.writeFile(`${index}.md`, '');
      await app.settle();
      expect(reads).toHaveBeenCalledOnce();
      expect(app.top()).toHaveLength(24);
    });

    it('ignores an answer older than the last change', async () => {
      const app = await start();
      const { reads, hold, answers } = await counted(app.backend);
      hold();
      app.backend.controls.writeFile('a.md', '');
      await app.settle();
      app.backend.controls.writeFile('b.md', '');
      answers[0]([{ kind: 'file', path: 'a.md', type: 'markdown', folder: 'a', children: null }]);
      await app.settle();
      expect(app.top()).toHaveLength(4);
      answers[1]([{ kind: 'file', path: 'b.md', type: 'markdown', folder: 'b', children: null }]);
      await app.settle();
      expect(app.top()).toEqual(['b.md']);
      expect(reads).toHaveBeenCalledTimes(2);
    });

    it('stops listening when it goes away, and ignores the answer that comes after', async () => {
      const open = await openProject();
      const stop = vi.fn();
      const listen = open.backend.projects.onChange.bind(open.backend.projects);
      vi.spyOn(open.backend.projects, 'onChange').mockImplementation(async listener => {
        const real = await listen(listener);
        return () => {
          stop();
          real();
        };
      });
      const app = await mount(open);
      const { reads, hold, answers } = await counted(app.backend);
      hold();
      app.backend.controls.writeFile('a.md', '');
      await app.settle();
      const element = app.root as HTMLScDocumentsElement;
      const items = app.nodes();
      const tree = app.tree();
      element.remove();
      await app.settle();
      expect(stop).toHaveBeenCalledOnce();
      answers[0]([]);
      app.backend.controls.writeFile('b.md', '');
      await app.settle();
      expect(tree.items).toBe(items);
      expect(reads).toHaveBeenCalledOnce();
    });

    it('says nothing of a project that has closed', async () => {
      const app = await start();
      await app.backend.projects.close(app.project.id);
      await app.say('itemRename', { key: 'Notes', label: 'Carnets', previousLabel: 'Notes' });
      expect(app.failed).not.toHaveBeenCalled();
    });

    it('tells when the tree cannot be read', async () => {
      const open = await openProject();
      vi.spyOn(open.backend.documents, 'tree').mockRejectedValue({ code: 'accessDenied', path: 'x' });
      const { failed } = await mount(open);
      expect(failed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ context: texts.treeUnread }));
    });
  });

  describe('tags', () => {
    const badges = (node: TreeNode) => node.badges!.map(badge => badge.label);
    const items = (find: Awaited<ReturnType<typeof start>>['find']) => Array.from(find('sc-menu')!.querySelectorAll<HTMLElement>('.sc-menu__item')).map(item => item.dataset.id);

    it('shows them on the nodes, and puts one on an entry from its menu', async () => {
      const { choose, nodes, backend, project, find, click } = await start();
      expect(badges(nodes()[2])).toEqual([texts.tagsBadge, 'Brouillon']);
      await choose('Notes', 'tags');
      expect(items(find)).toEqual(['tag:relire', 'tag:brouillon', 'tag:fini', 'new-tag', 'manage-tags']);
      await click(find('.sc-menu__item[data-id="tag:fini"]')!);
      // The menu stays, with the new state.
      expect(find('.sc-menu__item[data-id="tag:fini"]')!.getAttribute('aria-checked')).toBe('true');
      expect((await backend.tags.list(project.id)).assigned['Notes']).toEqual(['fini']);
    });

    it('reads them again when they changed elsewhere, and works without them when they cannot be read', async () => {
      const { backend, settle, nodes, top, failed, find, say } = await start();
      backend.controls.writeFile('.scribouille/project.json', '{');
      await settle();
      expect(failed).toHaveBeenCalledOnce();
      expect(failed.mock.calls[0][0].context).toBe(texts.tagsUnread);
      expect(top()).toEqual(['Chapitres', 'Notes', 'Scénario', 'Carte.png']);
      expect(badges(nodes()[2])).toEqual([]);
      expect(find('[data-action="view"]')).toBeNull();
      // Said once.
      backend.controls.writeFile('a.md', '');
      await settle();
      expect(failed).toHaveBeenCalledOnce();
      await say('itemContextMenu', { key: 'Notes', x: 0, y: 0 });
      expect(items(find)).not.toContain('tags');

      backend.controls.writeFile('.scribouille/project.json', JSON.stringify({ version: 1, tags: { t: { name: 'Lieu', color: 'red' } }, entries: { Notes: { tags: ['t'] } } }));
      await settle();
      expect(badges(nodes()[1])).toEqual([texts.tagsBadge, 'Lieu']);
    });

    it('ignores an answer about the tags that comes after a newer one', async () => {
      const open = await openProject();
      const list = open.backend.tags.list.bind(open.backend.tags);
      const held: (() => void)[] = [];
      let hold = false;
      vi.spyOn(open.backend.tags, 'list').mockImplementation(async project => {
        const answer = await list(project);
        if (hold) await new Promise<void>(resolve => held.push(resolve));
        return answer;
      });
      const { nodes, settle } = await mount(open);
      hold = true;
      const file = (name: string) => JSON.stringify({ version: 1, tags: { t: { name, color: 'red' } }, entries: { Notes: { tags: ['t'] } } });
      open.backend.controls.writeFile('.scribouille/project.json', file('Ancien'));
      await settle();
      hold = false;
      open.backend.controls.writeFile('.scribouille/project.json', file('Nouveau'));
      held.splice(0).forEach(resolve => resolve());
      await settle();
      expect(badges(nodes()[1])).toEqual([texts.tagsBadge, 'Nouveau']);
    });

    it('offers the free order first, and only sorts without a tag', async () => {
      const open = await openProject();
      open.backend.controls.writeFile('.scribouille/project.json', '{ "version": 1 }');
      const { click, find } = await mount(open);
      await click(find('[data-action="view"]')!);
      expect(items(find)).toEqual(['sort:free', 'sort:name']);
      expect(find('[data-id="sort:free"]')!.getAttribute('aria-checked')).toBe('true');
      await click(find('[data-id="sort:name"]')!);
      expect(storage.get(`sc-sort:${open.project.id}`)).toBe('name');
    });

    it('keeps the order of the tree of each project', async () => {
      const open = await openProject();
      storage.set(`sc-sort:${open.project.id}`, 'tag');
      const { nodes } = await mount(open);
      expect(nodes().map(node => node.label)).toEqual(['Scénario', 'Chapitres', 'Notes', 'Carte.png']);
      expect(nodes()[1].children!.map(node => node.label)).toEqual(['02 - La traversée', '01 - Le départ', '03 - L’arrivée']);
    });

    it('shows an entry that another zone created while a filter is on', async () => {
      const { root, click, find, top, backend, project, settle } = await start();
      await click(find('[data-action="view"]')!);
      await click(find('.sc-menu__item[data-id="filter:brouillon"]')!);
      expect(top()).toEqual(['Chapitres', 'Scénario']);
      await backend.documents.create(project.id, 'Retrouvé.md', '');
      await (root as HTMLScDocumentsElement).readAgain();
      await settle();
      expect(top()).toEqual(['Chapitres', 'Scénario', 'Retrouvé.md']);
    });
  });
});
