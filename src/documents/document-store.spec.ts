import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectId } from '../backend/generated';
import { createSimulation, type Simulation } from '../backend/simulation/simulation';
import { DocumentStore } from './document-store';
import type { DocumentEvent, LiveDocument } from './live-document';
import { pauses } from './open-document';
import { SlowDocuments } from './slow-documents';

const path = 'Chapitres/01.md';
const files = { [path]: 'Un\n', 'Chapitres/02.md': 'Deux\n', 'Fin.md': 'Fin\n' };
const copy = 'Chapitres/01 (ma version).md';

let backend: Simulation;
let project: ProjectId;
let slow: SlowDocuments;
let store: DocumentStore;
let left: string[];

beforeEach(async () => {
  vi.useFakeTimers();
  backend = createSimulation();
  backend.controls.chooseFolder('Roman', files);
  project = (await backend.projects.open())!.id;
  slow = new SlowDocuments(backend.documents);
  store = new DocumentStore({ ...backend, documents: slow.documents }, project);
  left = [];
  store.onLeft = gone => left.push(gone);
});

afterEach(() => {
  store.close();
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
});

const heard = (place: LiveDocument) => {
  const events: DocumentEvent[] = [];
  place.listen(event => events.push(event));
  return events;
};
/** Two places on the same document. */
const both = async () => {
  const [one, two] = [await store.use(path), await store.use(path)];
  return { one, two, heardByOne: heard(one), heardByTwo: heard(two) };
};

const onDisk = (at = path) => {
  const bytes = backend.controls.readFile(at);
  return bytes && new TextDecoder().decode(bytes);
};
const elsewhere = (text: string, at = path) => backend.controls.writeFile(at, text);
/** Lets everything end that needs no time. */
const settle = () => vi.advanceTimersByTimeAsync(0);
const pause = (time = pauses.autosave) => vi.advanceTimersByTimeAsync(time);
const count = (name: string) => slow.calls.filter(call => call === name).length;
const move = async (from: string, to: string) => {
  await backend.documents.move(project, from, to);
  store.entryMoved(from, to);
};
/** The disk refuses each write until the function given back is called. */
const refuseWrites = () => {
  const refused = vi.spyOn(backend.documents, 'write').mockRejectedValue({ code: 'accessDenied', path });
  // `slow` has the functions of the start.
  slow = new SlowDocuments(backend.documents);
  store.close();
  store = new DocumentStore({ ...backend, documents: slow.documents }, project);
  store.onLeft = gone => left.push(gone);
  return () => void refused.mockRestore();
};

describe('the store of the documents', () => {
  describe('gives the same document to all its places', () => {
    it('read once, even when it is asked for twice at once', async () => {
      const [one, two] = await Promise.all([store.use(path), store.use(path)]);
      expect([one.text, two.text, one.type, one.path, count('read')]).toEqual(['Un\n', 'Un\n', 'markdown', path, 1]);
      expect(one).not.toBe(two);
    });

    it('or to none, when it cannot be read; asked again, it reads again', async () => {
      const asked = [store.use('Bientôt.md'), store.use('Bientôt.md')];
      for (const place of asked) await expect(place).rejects.toMatchObject({ details: { code: 'notFound' } });
      elsewhere('Enfin\n', 'Bientôt.md');
      expect((await store.use('Bientôt.md')).text).toBe('Enfin\n');
      expect(left).toEqual([]);
    });

    it('to a place that waits before it reads', async () => {
      const waiting = store.hold(path);
      expect([waiting.path, waiting.text, slow.calls]).toEqual([path, '', []]);
      const one = await store.use(path);
      one.edit('Un deux\n');
      await waiting.open();
      expect([waiting.text, waiting.unsaved, count('read')]).toEqual(['Un deux\n', true, 1]);
    });
  });

  describe('tells each place what the others do', () => {
    it('typed in one, then in the other: one save, no conflict, no echo', async () => {
      const { one, two, heardByOne, heardByTwo } = await both();
      one.edit('Un d\n');
      one.edit('Un de\n');
      expect([two.text, two.unsaved]).toEqual(['Un de\n', true]);
      two.edit('Un deux\n');
      expect(one.text).toBe('Un deux\n');
      // The same text again is no change.
      one.edit('Un deux\n');
      await pause();
      expect([onDisk(), count('write'), one.unsaved, two.problem]).toEqual(['Un deux\n', 1, false, undefined]);
      expect(heardByOne).toEqual(['changed', 'typed', 'changed']);
      expect(heardByTwo).toEqual(['changed', 'typed', 'typed', 'changed']);
      await pause(60_000);
      expect([count('write'), count('read')]).toEqual([1, 1]);
    });

    it('a change of the disk', async () => {
      const { one, two, heardByOne, heardByTwo } = await both();
      elsewhere('Autre\n');
      await settle();
      expect([one.text, two.text, heardByOne, heardByTwo]).toEqual(['Autre\n', 'Autre\n', ['text'], ['text']]);
    });

    it('a conflict, solved once for all', async () => {
      const { one, two, heardByOne, heardByTwo } = await both();
      one.edit('À moi\n');
      elsewhere('À eux\n');
      await settle();
      expect([one.problem?.kind, two.problem?.kind]).toEqual(['conflict', 'conflict']);
      await two.takeTheirs();
      expect([one.problem, one.text, two.text]).toEqual([undefined, 'À eux\n', 'À eux\n']);
      expect([heardByOne.slice(-2), heardByTwo.slice(-2)]).toEqual([
        ['text', 'changed'],
        ['text', 'changed'],
      ]);
    });

    it('a copy: both go on with it, and the other version is another document', async () => {
      const { one, two } = await both();
      one.edit('À moi\n');
      elsewhere('À eux\n');
      await settle();
      await one.saveCopy();
      expect([one.path, two.path, two.problem, onDisk(copy)]).toEqual([copy, copy, undefined, 'À moi\n']);
      expect((await store.use(path)).text).toBe('À eux\n');
    });

    it('until it is released, or stops listening', async () => {
      const [one, two, three] = [await store.use(path), await store.use(path), await store.use(path)];
      const events: DocumentEvent[] = [];
      two.listen(event => events.push(event));
      three.listen(event => events.push(event))();
      two.release();
      one.edit('Un deux\n');
      expect(events).toEqual([]);
    });
  });

  describe('looks after every document, with a tab or not', () => {
    it('saves when the window loses the focus', async () => {
      const [one, two] = [await store.use(path), await store.use('Fin.md')];
      one.edit('a\n');
      two.edit('b\n');
      window.dispatchEvent(new Event('blur'));
      await settle();
      expect([onDisk(), onDisk('Fin.md')]).toEqual(['a\n', 'b\n']);
    });

    it('saves everything when asked, and says what it could not', async () => {
      const [one, two] = [await store.use(path), await store.use('Fin.md')];
      store.hold('Chapitres/02.md');
      one.edit('a\n');
      two.edit('b\n');
      elsewhere('eux\n');
      expect(await store.save()).toEqual([path]);
      expect(onDisk('Fin.md')).toBe('b\n');
      await one.keepMine();
      expect(await store.save()).toEqual([]);
      expect(onDisk()).toBe('a\n');
    });

    it('does not count what the user gives up during the save', async () => {
      const one = await store.use(path);
      one.edit('a\n');
      const write = slow.hold('write', 'before');
      const saved = store.save();
      await write.reached;
      one.giveUp();
      write.release();
      expect(await saved).toEqual([]);
    });

    it('reads again what another application changed: one, a folder, or anything', async () => {
      const [one, two] = [await store.use(path), await store.use('Fin.md')];
      elsewhere('Autre\n', 'Fin.md');
      await settle();
      expect([count('read'), two.text]).toEqual([3, 'Autre\n']);
      backend.controls.removeEntry('Chapitres');
      await settle();
      expect([one.problem?.kind, two.problem]).toEqual(['gone', undefined]);
    });

    it('follows a folder that moves, a document that is not read yet included', async () => {
      const [one, waiting, fin] = [await store.use(path), store.hold('Chapitres/02.md'), await store.use('Fin.md')];
      one.edit('Un deux\n');
      await move('Chapitres', 'Actes');
      expect([one.path, waiting.path, fin.path]).toEqual(['Actes/01.md', 'Actes/02.md', 'Fin.md']);
      await waiting.open();
      expect(waiting.text).toBe('Deux\n');
      await pause();
      expect([onDisk('Actes/01.md'), one.problem]).toEqual(['Un deux\n', undefined]);
    });

    it('follows a pair, whose two parts move', async () => {
      elsewhere('Chapitres\n', 'Chapitres.md');
      const [text, one] = [await store.use('Chapitres.md'), await store.use(path)];
      await backend.documents.move(project, 'Chapitres.md', 'Actes.md');
      store.entryMoved('Chapitres.md', 'Actes.md');
      store.entryMoved('Chapitres', 'Actes');
      await settle();
      expect([text.path, one.path, text.problem, one.problem]).toEqual(['Actes.md', 'Actes/01.md', undefined, undefined]);
    });

    it('does nothing more once the project is closed, and says nothing', async () => {
      const { one, heardByOne, two } = await both();
      one.edit('a\n');
      heardByOne.length = 0;
      store.close();
      two.release();
      one.release();
      elsewhere('eux\n');
      window.dispatchEvent(new Event('blur'));
      await pause(60_000);
      expect([onDisk(), heardByOne, left, count('read')]).toEqual(['eux\n', [], [], 1]);
    });
  });

  describe('when a document goes to the trash', () => {
    const trash = async (at: string) => {
      await backend.documents.trash(project, at);
      store.entryMoved(at, null);
    };

    it('closes it in all its places', async () => {
      const { one, heardByOne, heardByTwo } = await both();
      await trash('Chapitres');
      expect([heardByOne, heardByTwo]).toEqual([['closed'], ['closed']]);
      one.edit('a\n');
      await pause(60_000);
      expect([onDisk(), left]).toEqual([undefined, []]);
      elsewhere('Un autre\n');
      expect((await store.use(path)).text).toBe('Un autre\n');
    });

    it('keeps what was typed since the save, for the user to decide', async () => {
      const { one, two } = await both();
      one.edit('Un deux\n');
      await trash(path);
      await settle();
      expect([one.problem?.kind, two.problem?.kind, two.text]).toEqual(['gone', 'gone', 'Un deux\n']);
      await two.recreate();
      expect([onDisk(), one.problem]).toEqual(['Un deux\n', undefined]);
    });

    it('while it is read: nobody gets it', async () => {
      const read = slow.hold('read', 'after');
      const asked = store.use(path);
      await read.reached;
      await trash(path);
      read.release();
      await expect(asked).rejects.toMatchObject({ details: { code: 'notFound' } });
    });
  });

  describe('when a place releases a document', () => {
    it('leaves it to the others', async () => {
      const { one, two } = await both();
      one.edit('Un deux\n');
      one.release();
      one.release();
      await settle();
      two.edit('Un deux trois\n');
      await pause();
      expect([onDisk(), left]).toEqual(['Un deux trois\n', []]);
    });

    it('saves it first when it was the last one, then forgets it', async () => {
      const one = await store.use(path);
      one.edit('Un deux\n');
      one.release();
      await settle();
      expect([onDisk(), left, vi.getTimerCount()]).toEqual(['Un deux\n', [], 0]);
      elsewhere('Autre\n');
      await settle();
      expect(count('read')).toBe(1);
      expect((await store.use(path)).text).toBe('Autre\n');
    });

    it('gives the same one to who asks for it during this save', async () => {
      const one = await store.use(path);
      one.edit('Un deux\n');
      const write = slow.hold('write', 'before');
      one.release();
      await write.reached;
      const two = await store.use(path);
      two.edit('Un deux trois\n');
      write.release();
      await settle();
      two.edit('Un deux trois quatre\n');
      await pause();
      expect([onDisk(), count('read'), two.problem]).toEqual(['Un deux trois quatre\n', 1, undefined]);
    });

    it('waits for the write that is under way, when its text was undone', async () => {
      const one = await store.use(path);
      one.edit('Un deux\n');
      const write = slow.hold('write', 'before');
      await pause();
      await write.reached;
      one.edit('Un\n');
      one.release();
      write.release();
      await settle();
      expect([onDisk(), count('write')]).toEqual(['Un\n', 2]);
    });

    it('keeps it when the disk refuses, says so, and can be shown again', async () => {
      const accept = refuseWrites();
      const one = await store.use(path);
      one.edit('Un deux\n');
      one.release();
      await settle();
      expect(left).toEqual([path]);
      expect(await store.save()).toEqual([path]);
      const two = await store.use(path);
      expect([two.text, two.problem?.kind]).toEqual(['Un deux\n', 'failure']);
      two.release();
      accept();
    });

    it.each(['conflict', 'gone'])('keeps it when it is in %s', async kind => {
      const one = await store.use(path);
      one.edit('À moi\n');
      if (kind === 'gone') backend.controls.removeEntry(path);
      else elsewhere('À eux\n');
      one.release();
      await settle();
      await pause(60_000);
      expect(left).toEqual([path]);
      const two = await store.use(path);
      expect([two.text, two.problem?.kind]).toEqual(['À moi\n', kind]);
      if (kind === 'gone') await two.recreate();
      else await two.keepMine();
      two.release();
      await settle();
      expect([onDisk(), left]).toEqual(['À moi\n', [path]]);
    });

    it('forgets one that another program deleted, when nothing was typed since', async () => {
      const one = await store.use(path);
      backend.controls.removeEntry(path);
      await settle();
      expect(one.problem?.kind).toBe('gone');
      one.release();
      await settle();
      expect([left, await store.save()]).toEqual([[], []]);
    });

    it('forgets one that nobody took back, once the disk has its text', async () => {
      const one = await store.use(path);
      one.edit('À moi\n');
      elsewhere('À eux\n');
      one.release();
      await settle();
      elsewhere('Un\n');
      await pause();
      expect([onDisk(), await store.save(), vi.getTimerCount()]).toEqual(['À moi\n', [], 0]);
      const reads = count('read');
      await store.use(path);
      expect(count('read')).toBe(reads + 1);
    });

    it('stops the first read of a document that nobody wants any more', async () => {
      const waiting = store.hold(path);
      const read = slow.hold('read', 'after');
      const opened = waiting.open();
      await read.reached;
      waiting.release();
      await settle();
      read.release();
      await expect(opened).rejects.toMatchObject({ details: { code: 'notFound' } });
      expect((await store.use(path)).text).toBe('Un\n');
    });
  });

  describe('when the user gives a text up', () => {
    it('closes it in all its places, and nothing brings it back', async () => {
      const { one, two, heardByOne, heardByTwo } = await both();
      one.edit('À moi\n');
      elsewhere('À eux\n');
      await settle();
      two.giveUp();
      two.release();
      one.edit('Encore\n');
      one.release();
      await pause(60_000);
      expect([heardByOne.at(-1), heardByTwo.at(-1), left, onDisk()]).toEqual(['closed', 'closed', [], 'À eux\n']);
      expect((await store.use(path)).text).toBe('À eux\n');
    });

    it('and a write that was under way does not surprise who opens it again', async () => {
      const one = await store.use(path);
      one.edit('Un deux\n');
      const write = slow.hold('write', 'before');
      await pause();
      await write.reached;
      one.giveUp();
      const two = await store.use(path);
      expect(two.text).toBe('Un\n');
      write.release();
      await settle();
      expect([two.text, onDisk()]).toEqual(['Un deux\n', 'Un deux\n']);
    });
  });

  describe('when a document moves to the path of another one', () => {
    it('that was just released: this one is forgotten', async () => {
      const one = await store.use(path);
      one.release();
      const fin = await store.use('Fin.md');
      await backend.documents.trash(project, path);
      await move('Fin.md', path);
      await settle();
      expect([fin.path, fin.text, (await store.use(path)).text]).toEqual([path, 'Fin\n', 'Fin\n']);
    });

    it('that is gone: its text goes on under the name of a copy', async () => {
      const [one, fin] = [await store.use(path), await store.use('Fin.md')];
      one.edit('À moi\n');
      backend.controls.removeEntry(path);
      await settle();
      await move('Fin.md', path);
      await pause(60_000);
      expect([one.path, one.problem?.kind, one.text]).toEqual([copy, 'gone', 'À moi\n']);
      expect([fin.path, fin.problem, onDisk()]).toEqual([path, undefined, 'Fin\n']);
      await one.recreate();
      expect([onDisk(copy), onDisk()]).toEqual(['À moi\n', 'Fin\n']);
    });

    it('that a tab has not read yet: this tab is closed', async () => {
      const [waiting, fin] = [store.hold(path), await store.use('Fin.md')];
      const events = heard(waiting);
      backend.controls.removeEntry(path);
      await move('Fin.md', path);
      await settle();
      expect([events, fin.path, fin.problem]).toEqual([['closed'], path, undefined]);
    });

    it('and a copy never takes the path of one that is gone', async () => {
      elsewhere('Copie\n', copy);
      const [one, gone] = [await store.use(path), await store.use(copy)];
      backend.controls.removeEntry(copy);
      one.edit('À moi\n');
      await one.saveCopy();
      expect([one.path, gone.path, gone.text]).toEqual(['Chapitres/01 (ma version 2).md', copy, 'Copie\n']);
    });
  });
});
