import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendError, toBackendError } from '../backend/errors';
import type { ProjectId } from '../backend/generated';
import { createSimulation, type Simulation } from '../backend/simulation/simulation';
import { OpenDocument, pauses } from './open-document';
import { SlowDocuments } from './slow-documents';

const path = 'Chapitres/01.md';
const files = { [path]: 'Un\n', 'Chapitres/02.md': 'Autre\n' };

let backend: Simulation;
let project: ProjectId;
let slow: SlowDocuments;

beforeEach(async () => {
  vi.useFakeTimers();
  backend = createSimulation();
  backend.controls.chooseFolder('Roman', files);
  project = (await backend.projects.open())!.id;
  slow = new SlowDocuments(backend.documents);
});

afterEach(() => {
  expect(vi.getTimerCount()).toBeLessThanOrEqual(1);
  vi.useRealTimers();
});

const open = async (at = path) => {
  const document = new OpenDocument(slow.documents, project, at);
  await document.open();
  const texts: string[] = [];
  const events: string[] = [];
  document.listener = event => {
    events.push(event);
    if (event === 'text') texts.push(document.text);
  };
  return Object.assign(document, { texts, events });
};

const onDisk = (at = path) => {
  const bytes = backend.controls.readFile(at);
  return bytes && new TextDecoder().decode(bytes);
};
const elsewhere = (text: string | Uint8Array, at = path) => backend.controls.writeFile(at, text);
/** Lets everything end that needs no time. */
const settle = () => vi.advanceTimersByTimeAsync(0);
const pause = (time = pauses.autosave) => vi.advanceTimersByTimeAsync(time);
const writes = () => slow.calls.filter(name => name === 'write').length;
const code = (document: OpenDocument) => document.problem && toBackendError(document.problem.reason).details.code;
const refuse = (name: 'write' | 'read' | 'create', error: ConstructorParameters<typeof BackendError>[0], times = Infinity) => {
  const real = backend.documents[name].bind(backend.documents) as (...args: never[]) => Promise<unknown>;
  let left = times;
  const refused = vi.fn((...args: never[]) => (left-- > 0 ? Promise.reject(new BackendError(error)) : real(...args)));
  (backend.documents as unknown as Record<string, unknown>)[name] = refused;
  return { calls: refused.mock.calls, accept: () => void (left = 0) };
};

describe('an open document', () => {
  describe('is saved by itself', () => {
    it('after a pause, once, with the last text', async () => {
      const document = await open();
      expect([document.text, document.type, document.unsaved, document.isSafe]).toEqual(['Un\n', 'markdown', false, true]);
      document.edit('Un d\n');
      await pause(pauses.autosave / 2);
      document.edit('Un deux\n');
      await pause(pauses.autosave - 1);
      expect([onDisk(), document.unsaved]).toEqual(['Un\n', true]);
      await pause(1);
      expect([onDisk(), document.unsaved, writes()]).toEqual(['Un deux\n', false, 1]);
      await pause(60_000);
      expect(writes()).toBe(1);
    });

    it('from time to time when the text never pauses', async () => {
      const document = await open();
      for (let time = 0; time < pauses.longest; time += 500) {
        document.edit(`${document.text}a`);
        await pause(500);
      }
      expect(writes()).toBe(1);
      expect(document.unsaved).toBe(false);
      // And then waits for a pause again.
      document.edit('Fin\n');
      await settle();
      expect(writes()).toBe(1);
    });

    it('not when nothing was typed, or when what was typed was undone', async () => {
      const document = await open();
      document.edit('Un deux\n');
      document.edit('Un\n');
      await pause(60_000);
      expect(await document.save()).toBe(true);
      expect(writes()).toBe(0);
    });

    it('with the next revision each time, and at once when asked', async () => {
      const document = await open();
      for (const text of ['a\n', 'b\n', 'c\n']) {
        document.edit(text);
        expect(await document.save()).toBe(true);
        expect(onDisk()).toBe(text);
      }
      expect(document.problem).toBeUndefined();
    });

    it('without half of a surrogate pair, that cannot be sent', async () => {
      const document = await open();
      document.edit('a\ud83d b 😀\n');
      expect(await document.save()).toBe(true);
      expect(onDisk()).toBe('a\ufffd b 😀\n');
      document.check();
      await settle();
      expect(document.texts).toEqual([]);
    });

    it('tells the page what it shows, and not every key', async () => {
      const document = await open();
      document.edit('Un d\n');
      document.edit('Un de\n');
      document.edit('Un deu\n');
      expect(document.events).toEqual(['changed']);
      await pause();
      expect(document.events).toEqual(['changed', 'changed']);
    });
  });

  describe('during a write', () => {
    it('keeps what is typed for the next one', async () => {
      const document = await open();
      const write = slow.hold('write', 'after');
      document.edit('Un deux\n');
      await pause();
      await write.reached;
      document.edit('Un deux trois\n');
      await pause(5000);
      // One write at a time.
      expect(writes()).toBe(1);
      write.release();
      await settle();
      expect(onDisk()).toBe('Un deux trois\n');
      expect([writes(), document.unsaved, document.problem]).toEqual([2, false, undefined]);
    });

    it('is saved whole when asked, with what was typed since', async () => {
      const document = await open();
      const write = slow.hold('write', 'before');
      document.edit('a\n');
      const first = document.save();
      await write.reached;
      document.edit('ab\n');
      const second = document.save();
      write.release();
      expect(await Promise.all([first, second])).toEqual([true, true]);
      expect(onDisk()).toBe('ab\n');
    });

    it('finds a change of the disk that came first', async () => {
      const document = await open();
      const write = slow.hold('write', 'before');
      document.edit('Un à moi\n');
      await pause();
      await write.reached;
      elsewhere('Un à eux\n');
      document.check();
      write.release();
      await settle();
      expect(document.problem?.kind).toBe('conflict');
      expect([document.text, onDisk()]).toEqual(['Un à moi\n', 'Un à eux\n']);
    });

    it('takes a change of the disk that came after it', async () => {
      const document = await open();
      const write = slow.hold('write', 'after');
      document.edit('Un à moi\n');
      await pause();
      await write.reached;
      elsewhere('Un à moi, et à eux\n');
      document.check();
      write.release();
      await settle();
      expect(document.problem).toBeUndefined();
      expect(document.texts).toEqual(['Un à moi, et à eux\n']);
    });

    it('is not saved while the disk gets a text that was undone since', async () => {
      const document = await open();
      const write = slow.hold('write', 'before');
      document.edit('Un deux\n');
      await pause();
      await write.reached;
      document.edit('Un\n');
      expect([document.unsaved, document.isSafe]).toEqual([true, false]);
      const saved = document.save();
      write.release();
      expect([await saved, onDisk(), document.unsaved]).toEqual([true, 'Un\n', false]);
    });

    it('and a change of the disk after it, does not lose what was typed since', async () => {
      const document = await open();
      const write = slow.hold('write', 'after');
      document.edit('a\n');
      await pause();
      await write.reached;
      document.edit('ab\n');
      elsewhere('eux\n');
      document.check();
      write.release();
      await settle();
      expect(document.problem?.kind).toBe('conflict');
      expect([document.text, onDisk()]).toEqual(['ab\n', 'eux\n']);
    });
  });

  describe('that changed on the disk', () => {
    it('takes the new text when everything was saved', async () => {
      const document = await open();
      elsewhere('Deux\n');
      document.check();
      await settle();
      expect([document.text, document.texts, document.unsaved]).toEqual(['Deux\n', ['Deux\n'], false]);
      document.edit('Deux et demi\n');
      expect(await document.save()).toBe(true);
      expect(onDisk()).toBe('Deux et demi\n');
    });

    it('does nothing when it is the same text', async () => {
      const document = await open();
      document.edit('Un deux');
      await document.save();
      document.check();
      await settle();
      expect(document.texts).toEqual([]);
      expect(document.text).toBe('Un deux');
    });

    it('does not take a version that comes while the user types', async () => {
      const document = await open();
      elsewhere('Deux\n');
      const read = slow.hold('read', 'after');
      document.check();
      await read.reached;
      document.edit('Un et demi\n');
      read.release();
      await settle();
      expect([document.problem?.kind, code(document), document.text]).toEqual(['conflict', 'conflict', 'Un et demi\n']);
    });

    it('is not in conflict when both have the same text', async () => {
      const document = await open();
      document.edit('Pareil\n');
      elsewhere('Pareil\n');
      document.check();
      await settle();
      expect([document.problem, document.unsaved, document.texts]).toEqual([undefined, false, []]);
      document.edit('Pareil !\n');
      expect(await document.save()).toBe(true);
    });

    it('reads again what changed during a read', async () => {
      const document = await open();
      elsewhere('Deux\n');
      const read = slow.hold('read', 'after');
      document.check();
      await read.reached;
      elsewhere('Trois\n');
      document.check();
      read.release();
      await settle();
      expect(document.text).toBe('Trois\n');
    });

    it('reads again what changed while it opened', async () => {
      const document = new OpenDocument(slow.documents, project, path);
      const read = slow.hold('read', 'after');
      const opened = document.open();
      await read.reached;
      elsewhere('Deux\n');
      document.check();
      read.release();
      await opened;
      await settle();
      expect(document.text).toBe('Deux\n');
    });

    it('is never written when it became something else', async () => {
      const document = await open();
      document.edit('Un deux\n');
      elsewhere(new Uint8Array([0xe9]));
      await pause();
      expect([document.problem?.kind, code(document), await document.save()]).toEqual(['conflict', 'notUtf8', false]);
      await expect(document.keepMine()).rejects.toMatchObject({ details: { code: 'notUtf8' } });
      expect(document.problem?.kind).toBe('conflict');
      expect(backend.controls.readFile(path)).toEqual(new Uint8Array([0xe9]));
    });
  });

  describe('in conflict', () => {
    const inConflict = async () => {
      const document = await open();
      document.edit('À moi\n');
      elsewhere('À eux\n');
      await pause();
      expect([document.problem?.kind, onDisk()]).toEqual(['conflict', 'À eux\n']);
      return document;
    };

    it('writes nothing until the user chooses', async () => {
      const document = await inConflict();
      const before = writes();
      document.edit('À moi encore\n');
      await pause(60_000);
      expect(await document.save()).toBe(false);
      expect([writes(), onDisk(), document.isSafe]).toEqual([before, 'À eux\n', false]);
    });

    it('keeps mine, with what was typed since', async () => {
      const document = await inConflict();
      document.edit('À moi encore\n');
      await document.keepMine();
      await settle();
      expect([document.problem, onDisk(), document.unsaved, document.texts]).toEqual([undefined, 'À moi encore\n', false, []]);
      document.edit('Suite\n');
      expect(await document.save()).toBe(true);
    });

    it('is in conflict again when the disk changed again before mine is written', async () => {
      const document = await inConflict();
      const write = slow.hold('write', 'before');
      await document.keepMine();
      await write.reached;
      elsewhere('Encore eux\n');
      write.release();
      await settle();
      expect([document.problem?.kind, document.text, onDisk()]).toEqual(['conflict', 'À moi\n', 'Encore eux\n']);
    });

    it('takes theirs', async () => {
      const document = await inConflict();
      elsewhere('Encore eux\n');
      await document.takeTheirs();
      expect([document.problem, document.text, document.texts, document.unsaved]).toEqual([undefined, 'Encore eux\n', ['Encore eux\n'], false]);
      await pause(60_000);
      expect(onDisk()).toBe('Encore eux\n');
    });

    it('keeps both: goes on with mine in another document', async () => {
      const document = await inConflict();
      await document.saveCopy(['Chapitres/02.md', 'Chapitres/01 (2).md']);
      expect([document.path, document.problem, document.unsaved, document.texts]).toEqual(['Chapitres/01 (2).md', undefined, false, []]);
      expect([onDisk(), onDisk('Chapitres/02.md'), onDisk('Chapitres/01 (2).md')]).toEqual(['À eux\n', 'Autre\n', 'À moi\n']);
      document.edit('À moi encore\n');
      expect(await document.save()).toBe(true);
      expect(onDisk('Chapitres/01 (2).md')).toBe('À moi encore\n');
    });

    it('stays when a choice fails, and says why', async () => {
      const document = await inConflict();
      const read = refuse('read', { code: 'accessDenied', path }, 2);
      const create = refuse('create', { code: 'diskFailed', detail: 'plein' });
      slow = new SlowDocuments(backend.documents);
      await expect(document.keepMine()).rejects.toMatchObject({ details: { code: 'accessDenied' } });
      await expect(document.takeTheirs()).rejects.toMatchObject({ details: { code: 'accessDenied' } });
      await expect(document.saveCopy(['copie.md'])).rejects.toMatchObject({ details: { code: 'diskFailed' } });
      expect([read.calls.length, create.calls.length]).toEqual([2, 1]);
      expect([document.problem?.kind, document.text, onDisk()]).toEqual(['conflict', 'À moi\n', 'À eux\n']);
    });

    it('ends by itself when the disk has the first version again', async () => {
      const document = await inConflict();
      elsewhere('Un\n');
      document.check();
      await settle();
      expect(document.problem).toBeUndefined();
      await pause();
      expect(onDisk()).toBe('À moi\n');
    });
  });

  describe('that cannot be written', () => {
    it('is tried again with a growing delay, and told after a while', async () => {
      const denied = refuse('write', { code: 'accessDenied', path });
      const document = await open();
      document.edit('Un deux\n');
      await pause();
      expect([denied.calls.length, document.problem, document.unsaved]).toEqual([1, undefined, true]);
      await pause(pauses.retry - 1);
      // What is typed does not hurry the next try.
      document.edit('Un deux trois\n');
      await pause(1);
      expect([denied.calls.length, document.problem]).toEqual([2, undefined]);
      await pause(pauses.retry * 2);
      expect([denied.calls.length, document.problem?.kind, code(document)]).toEqual([3, 'failure', 'accessDenied']);
      await pause(pauses.retry * 4);
      expect(denied.calls.length).toBe(4);
      await pause(10 * pauses.longestRetry);
      expect(denied.calls.length).toBeGreaterThan(12);
      expect(onDisk()).toBe('Un\n');

      denied.accept();
      await pause(pauses.longestRetry);
      expect([onDisk(), document.problem, document.unsaved]).toEqual(['Un deux trois\n', undefined, false]);
      // As before.
      document.edit('Fin\n');
      await pause();
      expect(onDisk()).toBe('Fin\n');
    });

    it('is saved with what was typed during the try that succeeds', async () => {
      refuse('write', { code: 'accessDenied', path }, 1);
      const document = await open();
      document.edit('a\n');
      await pause();
      const write = slow.hold('write', 'after');
      await pause(pauses.retry);
      await write.reached;
      document.edit('ab\n');
      write.release();
      await settle();
      expect([onDisk(), document.unsaved]).toEqual(['a\n', true]);
      await pause();
      expect([onDisk(), document.unsaved]).toEqual(['ab\n', false]);
    });

    it('is told at once when the user waits for it', async () => {
      const denied = refuse('write', { code: 'accessDenied', path }, 1);
      const document = await open();
      document.edit('Un deux\n');
      expect(await document.save()).toBe(false);
      expect([denied.calls.length, document.problem?.kind]).toEqual([1, 'failure']);
      expect(await document.save()).toBe(true);
      expect([onDisk(), document.problem]).toEqual(['Un deux\n', undefined]);
    });

    it('waits too when it is refused for a change that nobody sees', async () => {
      const refused = refuse('write', { code: 'conflict', path });
      const document = await open();
      document.edit('Un deux\n');
      await pause();
      expect([refused.calls.length, document.problem]).toEqual([3, undefined]);
      await pause(pauses.retry - 1);
      expect(refused.calls.length).toBe(3);
      refused.accept();
      await pause(1);
      expect([onDisk(), document.unsaved]).toEqual(['Un deux\n', false]);
    });

    it('is not told, nor tried more, when the window loses the focus', async () => {
      const denied = refuse('write', { code: 'accessDenied', path });
      const document = await open();
      document.edit('Un deux\n');
      document.flush();
      document.flush();
      await settle();
      document.flush();
      await settle();
      expect([denied.calls.length, document.problem]).toEqual([1, undefined]);
    });

    it('can go on in a copy, or go back to the disk', async () => {
      refuse('write', { code: 'accessDenied', path }, 2);
      const document = await open();
      document.edit('Un deux\n');
      await document.save();
      await document.saveCopy(['copie.md']);
      expect([document.path, document.problem, onDisk('copie.md')]).toEqual(['copie.md', undefined, 'Un deux\n']);
      document.edit('Un deux trois\n');
      await document.save();
      await document.takeTheirs();
      expect([document.text, document.problem, document.unsaved]).toEqual(['Un deux\n', undefined, false]);
    });

    it('is not a problem to tell when only a read fails and all is saved', async () => {
      const denied = refuse('read', { code: 'accessDenied', path });
      denied.accept();
      const document = await open();
      const again = refuse('read', { code: 'accessDenied', path });
      elsewhere('Deux\n');
      document.check();
      await pause(60_000);
      expect([document.problem, document.isSafe]).toEqual([undefined, true]);
      again.accept();
      await pause(pauses.longestRetry);
      expect(document.text).toBe('Deux\n');
    });
  });

  describe('that is gone', () => {
    it('keeps its text, and is created again when asked, with its folder', async () => {
      const document = await open();
      backend.controls.removeEntry('Chapitres');
      document.check();
      await settle();
      expect([document.problem?.kind, code(document), document.text, document.isSafe]).toEqual(['gone', 'notFound', 'Un\n', false]);
      document.edit('Un deux\n');
      await pause(60_000);
      expect([onDisk(), await document.save()]).toEqual([undefined, false]);
      await document.recreate();
      expect([onDisk(), document.problem, document.isSafe]).toEqual(['Un deux\n', undefined, true]);
    });

    it('is told by a write too', async () => {
      const document = await open();
      document.edit('Un deux\n');
      backend.controls.removeEntry(path);
      expect(await document.save()).toBe(false);
      expect(document.problem?.kind).toBe('gone');
    });

    it('comes back when the disk has it again', async () => {
      const document = await open();
      backend.controls.removeEntry(path);
      document.check();
      await settle();
      elsewhere('Revenu\n');
      document.check();
      await settle();
      expect([document.problem, document.text]).toEqual([undefined, 'Revenu\n']);
    });

    it('does not replace a document that took its place', async () => {
      const document = await open();
      backend.controls.removeEntry(path);
      document.check();
      await settle();
      elsewhere('Un autre\n');
      await expect(document.recreate()).rejects.toMatchObject({ details: { code: 'alreadyExists' } });
      expect(onDisk()).toBe('Un autre\n');
    });
  });

  describe('that the application moves', () => {
    const to = 'Fin.md';

    it('goes on at its new path, with the same revision', async () => {
      const document = await open();
      document.edit('Un deux\n');
      await document.save();
      await backend.documents.move(project, path, to);
      document.move(to);
      await settle();
      document.edit('Un deux trois\n');
      expect(await document.save()).toBe(true);
      expect([onDisk(), onDisk(to), document.problem, document.texts]).toEqual([undefined, 'Un deux trois\n', undefined, []]);
    });

    it('during a write of the old path', async () => {
      const document = await open();
      const write = slow.hold('write', 'before');
      document.edit('Un deux\n');
      await pause();
      await write.reached;
      await backend.documents.move(project, path, to);
      document.move(to);
      write.release();
      await settle();
      expect([onDisk(), onDisk(to), document.problem]).toEqual([undefined, 'Un deux\n', undefined]);
    });

    it('before the page knows it: a save that did not find it is done again', async () => {
      const document = await open();
      document.edit('Un deux\n');
      await backend.documents.move(project, path, to);
      await pause();
      expect(document.problem?.kind).toBe('gone');
      document.move(to);
      await settle();
      expect([onDisk(to), document.problem]).toEqual(['Un deux\n', undefined]);
    });

    it('with a save that waits', async () => {
      const document = await open();
      document.edit('Un deux\n');
      await backend.documents.move(project, path, to);
      document.move(to);
      await pause();
      expect([onDisk(), onDisk(to), document.unsaved]).toEqual([undefined, 'Un deux\n', false]);
    });

    it('during a read of the old path', async () => {
      const document = await open();
      const read = slow.hold('read', 'before');
      document.check();
      await read.reached;
      await backend.documents.move(project, path, to);
      document.move(to);
      read.release();
      await settle();
      expect([document.problem, document.text]).toEqual([undefined, 'Un\n']);
    });

    it('during a read of the old path, where there is another document now', async () => {
      const document = await open();
      const read = slow.hold('read', 'before');
      document.check();
      await read.reached;
      await backend.documents.move(project, path, to);
      elsewhere('Un autre\n');
      document.move(to);
      read.release();
      await settle();
      expect([document.text, document.texts]).toEqual(['Un\n', []]);
    });

    it('takes the type of its new name', async () => {
      const document = await open();
      await backend.documents.move(project, path, 'Fin.txt');
      document.move('Fin.txt');
      await settle();
      expect([document.type, document.texts]).toEqual(['plain', ['Un\n']]);
    });
  });

  it('is saved next to another one, each at its own pace', async () => {
    const [one, two] = [await open(), await open('Chapitres/02.md')];
    const write = slow.hold('write', 'before');
    one.edit('Un deux\n');
    await pause();
    await write.reached;
    two.edit('Autre chose\n');
    expect(await two.save()).toBe(true);
    expect([onDisk(), onDisk('Chapitres/02.md')]).toEqual(['Un\n', 'Autre chose\n']);
    elsewhere('Eux\n', 'Chapitres/02.md');
    two.check();
    write.release();
    await settle();
    expect([one.text, two.text]).toEqual(['Un deux\n', 'Eux\n']);
    expect([one.unsaved, onDisk()]).toEqual([false, 'Un deux\n']);
  });

  describe('that is closed', () => {
    it('does nothing more: neither the save that waits, nor the answer that comes', async () => {
      const document = await open();
      document.edit('Un deux\n');
      document.close();
      await pause(60_000);
      expect([onDisk(), writes()]).toEqual(['Un\n', 0]);
      document.edit('Encore\n');
      document.check();
      await pause(60_000);
      expect(slow.calls).toEqual(['read']);
    });

    it('during a write that its project refuses', async () => {
      const document = await open();
      const write = slow.hold('write', 'before');
      document.edit('Un deux\n');
      const saved = document.save();
      await write.reached;
      document.close();
      await backend.projects.close(project);
      write.release();
      expect(await saved).toBe(false);
      await pause(60_000);
      expect(document.events).toEqual(['changed']);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('during a write that succeeds', async () => {
      const document = await open();
      const write = slow.hold('write', 'after');
      document.edit('Un deux\n');
      await pause();
      await write.reached;
      document.close();
      write.release();
      await pause(60_000);
      expect([onDisk(), writes()]).toEqual(['Un deux\n', 1]);
    });
  });

  describe('is read for the first time', () => {
    it('once, for all who ask', async () => {
      const document = new OpenDocument(slow.documents, project, path);
      await Promise.all([document.open(), document.open()]);
      await document.open();
      expect([slow.calls, document.text]).toEqual([['read'], 'Un\n']);
    });

    it('again after a failure', async () => {
      const document = new OpenDocument(slow.documents, project, path);
      backend.controls.failNext({ code: 'accessDenied', path });
      await expect(document.open()).rejects.toMatchObject({ details: { code: 'accessDenied' } });
      await document.open();
      expect(document.text).toBe('Un\n');
    });

    it.each(['before', 'after'] as const)('at its new path when it is moved meanwhile, %s the disk is read', async when => {
      const document = new OpenDocument(slow.documents, project, path);
      const read = slow.hold('read', when);
      const opened = document.open();
      await read.reached;
      await backend.documents.move(project, path, 'Fin.txt');
      elsewhere('Un autre\n');
      document.move('Fin.txt');
      read.release();
      await opened;
      expect([document.text, document.type]).toEqual(['Un\n', 'plain']);
    });

    it('rejects when it is closed meanwhile, or was', async () => {
      const document = new OpenDocument(slow.documents, project, path);
      const read = slow.hold('read', 'after');
      const [opened, chosen] = [document.open(), document.takeTheirs()];
      await read.reached;
      const closed = document.close();
      read.release();
      await closed;
      for (const waiting of [opened, chosen, document.recreate()]) await expect(waiting).rejects.toMatchObject({ details: { code: 'notFound' } });
      expect(slow.calls).toEqual(['read']);
    });
  });

  it('rejects when it cannot be opened', async () => {
    const document = new OpenDocument(slow.documents, project, 'absent.md');
    await expect(document.open()).rejects.toMatchObject({ details: { code: 'notFound' } });
  });
});
