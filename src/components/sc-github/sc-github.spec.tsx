import { h, render } from '@stencil/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackendError, errorText } from '../../backend/errors';
import type { CommandError, GitStatus } from '../../backend/generated';
import { createSimulation, type Simulation } from '../../backend/simulation/simulation';
import { fr } from '../../i18n/fr';
import '../sc-github-choice/sc-github-choice';
import '../sc-github-link/sc-github-link';
import './sc-github';

const texts = fr.github;
const chapter = 'Chapitres/01 - Le départ.md';

afterEach(() => void vi.useRealTimers());

/** The pauses of the component, without waiting for them. The page renders with the real ones. */
const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

interface Options {
  /** The project is linked and has been synchronised. */
  linked?: boolean;
  save?: () => Promise<boolean>;
  backend?: Simulation;
}

const mount = async ({ linked = false, save = () => Promise.resolve(true), backend = createSimulation() }: Options = {}) => {
  const [recent] = await backend.projects.recent();
  const project = await backend.projects.reopen(recent.id);
  if (linked) {
    await backend.git.link(project.id, 'moi/roman');
    await backend.git.sync(project.id, () => {});
  }
  const announced: string[] = [];
  const waiting = vi.fn();
  const created = vi.fn();
  const saved = vi.fn(save);
  const { root, waitForChanges } = await render(
    <sc-github
      backend={backend}
      project={project}
      save={saved}
      onScAnnounce={(event: CustomEvent<string>) => announced.push(event.detail)}
      onScChoicesWaiting={(event: CustomEvent<number>) => waiting(event.detail)}
      onScEntryCreated={(event: CustomEvent) => created(event.detail)}
    ></sc-github>,
  );
  /** The promises of the simulation, then the page. */
  const settle = async () => {
    for (let turn = 0; turn < 4; turn++) {
      await new Promise(resolve => setTimeout(resolve));
      await waitForChanges();
    }
  };
  await settle();
  const find = <T extends Element = HTMLElement>(selector: string) => root.querySelector<T & HTMLElement>(selector);
  const click = async (selector: string) => {
    const element = find(selector);
    if (!element) throw new Error(`No element matches ${selector}: ${root.textContent}`);
    element.click();
    await settle();
  };
  const type = async (value: string) => {
    const input = find<HTMLInputElement>('input[name="repository"]')!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
  };
  const state = () => find('.sc-github__state')?.textContent;
  const strip = () => root.textContent ?? '';
  const read = async (path: string) => (await backend.documents.read(project.id, path)).text;
  return { root, backend, project, announced, waiting, created, save: saved, settle, find, click, type, state, strip, read };
};

const fails = (backend: Simulation, command: 'status' | 'sync', error: CommandError) => vi.spyOn(backend.git, command).mockRejectedValue(new BackendError(error));

/** A synchronisation that ends with these documents to choose. */
const inConflict = async (paths: string[], kind: 'bothChanged' | 'removedHere' | 'removedThere' = 'bothChanged', theirs: Record<string, string | Uint8Array> = {}) => {
  const app = await mount({ linked: true });
  app.backend.controls.conflictNextSync(paths, kind, theirs);
  await app.click('.sc-github__sync');
  return app;
};

const choose = async (app: Awaited<ReturnType<typeof mount>>, path: string) => {
  await app.click(`.sc-github__choice[data-path="${path}"]`);
  await app.settle();
};

describe('sc-github', () => {
  it('is a single button while the project is not linked', async () => {
    const { root, find, strip } = await mount();
    expect(find('.sc-github__offer')!.textContent).toBe(texts.offer);
    expect(root.querySelectorAll('button')).toHaveLength(1);
    expect(strip()).toBe(texts.offer);
  });

  it('says that git is missing only when the user asks for GitHub, with what to install', async () => {
    const backend = createSimulation();
    vi.spyOn(backend.git, 'status').mockResolvedValue({ kind: 'unavailable', outdated: null });
    const { click, strip, find } = await mount({ backend });
    expect(strip()).toBe(texts.offer);
    await click('.sc-github__offer');
    expect(find('dialog')!.textContent).toContain(errorText({ code: 'gitUnavailable' }));
    expect(find('dialog')!.textContent).toContain('git-scm.com');
    await click('dialog [data-answer="cancel"]');
    expect(find('dialog')).toBeNull();
  });

  it('says why the state cannot be read, when the user asks', async () => {
    const backend = createSimulation();
    fails(backend, 'status', { code: 'gitUnsafe', setting: 'core.sshcommand' });
    const { click, strip, find } = await mount({ backend });
    expect(strip()).toBe(texts.offer);
    await click('.sc-github__offer');
    expect(find('dialog')!.textContent).toContain('core.sshcommand');
    expect(find('sc-github-link')).toBeNull();
  });

  it('links the project to the repository that is typed or pasted, then offers the first synchronisation', async () => {
    const app = await mount();
    const link = vi.spyOn(app.backend.git, 'link');
    const sync = vi.spyOn(app.backend.git, 'sync');
    await app.click('.sc-github__offer');
    expect(app.find('dialog')!.textContent).toContain(texts.publicRepository);
    expect(app.find('dialog')!.textContent).toContain(texts.createSteps[2]);

    await app.type('https://gitlab.com/moi/roman');
    await app.click('dialog [data-answer="confirm"]');
    expect(link).not.toHaveBeenCalled();

    await app.type('git@github.com:moi/roman.git');
    app.backend.controls.cancelNextDialog();
    await app.click('dialog [data-answer="confirm"]');
    expect(link).toHaveBeenLastCalledWith(app.project.id, 'moi/roman');
    expect(app.find('input[name="repository"]')).not.toBeNull();

    await app.click('dialog [data-answer="confirm"]');
    expect(app.find('dialog')!.textContent).toContain(texts.linked('moi/roman'));
    expect(sync).not.toHaveBeenCalled();
    await app.click('dialog [data-answer="cancel"]');
    expect(app.find('dialog')).toBeNull();
    expect(app.find('.sc-github__sync')).not.toBeNull();
    expect(app.state()).toBe(texts.toSend);
    expect(app.strip()).toContain(texts.repository('moi/roman'));
    expect(sync).not.toHaveBeenCalled();
  });

  it('synchronises from the question that follows the link, and shows an error of the link in its dialog', async () => {
    const app = await mount();
    await app.click('.sc-github__offer');
    await app.type('moi/roman');
    app.backend.controls.failNext({ code: 'gitUnsupported', reason: 'insideRepository' });
    await app.click('dialog [data-answer="confirm"]');
    expect(app.find('.sc-github__error')!.textContent).toBe(errorText({ code: 'gitUnsupported', reason: 'insideRepository' }));
    await app.click('dialog [data-answer="confirm"]');
    await app.click('dialog [data-answer="confirm"]');
    expect(app.find('dialog')).toBeNull();
    expect(app.state()).toBe(texts.upToDate);
    expect(app.announced).toEqual([texts.started, texts.done]);
  });

  it('changes the repository from the same place, and says when a project is linked elsewhere than on GitHub', async () => {
    const app = await mount({ linked: true });
    await app.click('.sc-github__change');
    expect(app.find<HTMLInputElement>('input[name="repository"]')!.value).toBe('moi/roman');
    await app.type('moi/essai');
    await app.click('dialog [data-answer="confirm"]');
    await app.click('dialog [data-answer="cancel"]');
    expect(app.strip()).toContain(texts.repository('moi/essai'));

    const backend = createSimulation();
    vi.spyOn(backend.git, 'status').mockResolvedValue({ kind: 'repository', remote: 'git@example.org:moi/roman', changes: 0, ahead: 0, behind: 0, conflicts: [] });
    const elsewhere = await mount({ backend });
    expect(elsewhere.strip()).toBe(texts.offer);
    await elsewhere.click('.sc-github__offer');
    expect(elsewhere.find('dialog')!.textContent).toContain(texts.foreign);
    expect(elsewhere.root.innerHTML).not.toContain('git@');
  });

  it('saves first, and does not start when a document is not saved', async () => {
    const app = await mount({ linked: true, save: () => Promise.resolve(false) });
    const sync = vi.spyOn(app.backend.git, 'sync');
    await app.click('.sc-github__sync');
    expect(app.save).toHaveBeenCalledOnce();
    expect(sync).not.toHaveBeenCalled();
    expect(app.strip()).toContain(texts.notSaved);
    expect(app.announced).toEqual([texts.started, texts.notSaved]);
  });

  it('tells its steps while it runs, takes one click, and announces the result once', async () => {
    const app = await mount({ linked: true });
    const sync = vi.spyOn(app.backend.git, 'sync');
    const release = app.backend.controls.holdNextSync();
    await app.click('.sc-github__sync');
    expect(app.state()).toBe(texts.percent(texts.steps.pull, 40));
    expect(app.find('.sc-github__sync')!.textContent).toBe(texts.syncing);
    expect(app.find('.sc-github__sync')!.getAttribute('aria-disabled')).toBe('true');
    await app.click('.sc-github__sync');
    await app.click('.sc-github__change');
    expect(app.find('dialog')).toBeNull();
    expect(sync).toHaveBeenCalledOnce();

    release();
    await app.settle();
    expect(app.state()).toBe(texts.upToDate);
    expect(app.find('.sc-github__sync')!.getAttribute('aria-disabled')).toBeNull();
    expect(app.announced).toEqual([texts.started, texts.done]);
  });

  it('says what failed, how to get out of it, and tries again', async () => {
    const app = await mount({ linked: true });
    app.backend.controls.writeFile(chapter, 'Autre chose.\n');
    const sync = fails(app.backend, 'sync', { code: 'gitSignedOut' });
    await app.click('.sc-github__sync');
    expect(app.find('.sc-github__failure p')!.textContent).toBe(errorText({ code: 'gitSignedOut' }));
    await app.click('.sc-github__help-button');
    expect(app.find('dialog')!.textContent).toContain('gh auth login');
    expect(app.find('dialog')!.textContent).toContain('Git Credential Manager');
    await app.click('dialog [data-answer="cancel"]');

    sync.mockRejectedValueOnce(new BackendError({ code: 'gitOffline' }));
    await app.click('.sc-github__sync');
    expect(app.find('.sc-github__failure p')!.textContent).toBe(`${errorText({ code: 'gitOffline' })} ${texts.safeHere}`);
    expect(app.find('.sc-github__help-button')).toBeNull();

    sync.mockRestore();
    await app.click('.sc-github__sync');
    expect(app.find('.sc-github__failure')).toBeNull();
    expect(app.state()).toBe(texts.upToDate);
  });

  it('says nothing of a synchronisation that ends with its project', async () => {
    const app = await mount({ linked: true });
    const release = app.backend.controls.holdNextSync();
    await app.click('.sc-github__sync');
    await app.backend.projects.close(app.project.id);
    release();
    await app.settle();
    expect(app.find('.sc-github__failure')).toBeNull();
    expect(app.announced).toEqual([texts.started]);
  });

  it('reads the state once for many changes, and not while the user types on a text that is to send', async () => {
    const app = await mount({ linked: true });
    const status = vi.spyOn(app.backend.git, 'status');
    expect(app.state()).toBe(texts.nothingToSend);
    fakeTimers();

    for (let number = 0; number < 50; number++) app.backend.controls.writeFile(`Notes/${number}.md`, 'x');
    await vi.advanceTimersByTimeAsync(2000);
    vi.useRealTimers();
    await app.settle();
    expect(status).toHaveBeenCalledOnce();
    expect(app.state()).toBe(texts.toSend);

    // Something is to send already: typing reads nothing.
    fakeTimers();
    for (let key = 0; key < 20; key++) window.dispatchEvent(new CustomEvent('kmInput'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(status).toHaveBeenCalledOnce();
  });

  it('reads the state after a pause in the typing when nothing was to send', async () => {
    const app = await mount({ linked: true });
    const status = vi.spyOn(app.backend.git, 'status');
    const { revision } = await app.backend.documents.read(app.project.id, chapter);
    fakeTimers();
    for (let key = 0; key < 5; key++) {
      window.dispatchEvent(new CustomEvent('kmInput'));
      await vi.advanceTimersByTimeAsync(1000);
    }
    await app.backend.documents.write(app.project.id, chapter, 'Autre chose.\n', revision);
    expect(status).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5000);
    vi.useRealTimers();
    await app.settle();
    expect(status).toHaveBeenCalledOnce();
    expect(app.state()).toBe(texts.toSend);
  });

  it('ignores an answer that a newer one has overtaken', async () => {
    const app = await mount({ linked: true });
    let answer: (status: GitStatus) => void = () => {};
    vi.spyOn(app.backend.git, 'status').mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
    fakeTimers();
    app.backend.controls.writeFile('a.md', 'a');
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
    await app.click('.sc-github__sync');
    answer({ kind: 'none' });
    await app.settle();
    expect(app.state()).toBe(texts.upToDate);
  });

  it('lists the documents that wait for a choice, and tells how many', async () => {
    const app = await inConflict([chapter, 'Notes.md'], 'bothChanged');
    const choices = Array.from(app.root.querySelectorAll('.sc-github__choice'));
    expect(choices.map(choice => choice.getAttribute('data-path'))).toEqual([chapter, 'Notes.md']);
    expect(choices[0].textContent).toBe(`01 - Le départ${texts.kinds.bothChanged}`);
    expect(app.state()).toBe(texts.waiting(2));
    expect(app.waiting).toHaveBeenLastCalledWith(2);
    expect(app.announced).toEqual([texts.started, texts.waiting(2)]);
  });

  it('says what another repository does to the documents that wait', async () => {
    const app = await inConflict([chapter]);
    await app.click('.sc-github__change');
    expect(app.find('dialog')!.textContent).toContain(texts.choicesDropped);
  });

  it('keeps the version the user chooses, then synchronises by itself once nothing waits', async () => {
    const app = await inConflict([chapter, 'Notes.md'], 'bothChanged', { [chapter]: 'Le leur.\n' });
    await app.backend.documents.create(app.project.id, 'Notes.md', 'ici\n').catch(() => {});
    const before = await app.read(chapter);
    const sync = vi.spyOn(app.backend.git, 'sync');
    const resolve = vi.spyOn(app.backend.git, 'resolve');

    await choose(app, chapter);
    const dialog = () => app.find('dialog')!;
    expect(dialog().textContent).toContain(texts.choice.title('01 - Le départ'));
    expect(dialog().textContent).toContain(texts.choice.intro.bothChanged);
    expect(dialog().textContent).toContain('Le leur.');
    expect(app.root.querySelectorAll('.sc-github__passage').length).toBeGreaterThan(0);
    expect(app.root.querySelectorAll('dialog [data-choice]')).toHaveLength(3);
    app.save.mockClear();
    await app.click('dialog [data-choice="mine"]');
    expect(app.save).toHaveBeenCalledBefore(resolve);
    expect(resolve).toHaveBeenLastCalledWith(app.project.id, chapter, 'mine');
    expect(await app.read(chapter)).toBe(before);
    expect(app.find('dialog')).toBeNull();
    expect(sync).not.toHaveBeenCalled();
    expect(app.state()).toBe(texts.waiting(1));

    await choose(app, 'Notes.md');
    await app.click('dialog [data-choice="theirs"]');
    expect(await app.read('Notes.md')).toBe('La version de l’autre ordinateur.\n');
    expect(sync).toHaveBeenCalledOnce();
    expect(app.root.querySelector('.sc-github__choice')).toBeNull();
    expect(app.state()).toBe(texts.upToDate);
    expect(app.waiting).toHaveBeenLastCalledWith(0);
  });

  it('keeps both, the other version next to the document under a free name', async () => {
    const app = await inConflict([chapter], 'bothChanged', { [chapter]: 'Le leur.\n' });
    const first = 'Chapitres/01 - Le départ (autre version).md';
    await app.backend.documents.create(app.project.id, first, 'déjà là\n');
    const before = await app.read(chapter);
    await choose(app, chapter);
    await app.click('dialog [data-choice="both"]');
    const copy = 'Chapitres/01 - Le départ (autre version 2).md';
    expect(await app.read(copy)).toBe('Le leur.\n');
    expect(await app.read(first)).toBe('déjà là\n');
    expect(await app.read(chapter)).toBe(before);
    expect(app.created).toHaveBeenCalledExactlyOnceWith({ path: copy });
    expect(app.strip()).toContain(texts.choice.copyMade('01 - Le départ (autre version 2)'));
  });

  it('loses nothing when keeping both fails, and makes the copy once', async () => {
    const app = await inConflict([chapter], 'bothChanged', { [chapter]: 'Le leur.\n' });
    const create = vi.spyOn(app.backend.documents, 'create');
    await choose(app, chapter);
    create.mockRejectedValueOnce(new BackendError({ code: 'diskFailed', detail: 'full' }));
    const resolve = vi.spyOn(app.backend.git, 'resolve');
    await app.click('dialog [data-choice="both"]');
    expect(resolve).not.toHaveBeenCalled();
    expect(app.find('.sc-github__error')!.textContent).toContain('full');

    resolve.mockRejectedValueOnce(new BackendError({ code: 'gitBusy' }));
    await app.click('dialog [data-choice="both"]');
    const name = '01 - Le départ (autre version)';
    expect(app.find('.sc-github__error')!.textContent).toContain(texts.choice.copyKept(name));
    expect(app.root.querySelector('.sc-github__choice')).not.toBeNull();
    create.mockClear();
    await app.click('dialog [data-choice="both"]');
    expect(create).not.toHaveBeenCalled();
    expect(app.find('dialog')).toBeNull();
    expect(await app.read(`Chapitres/${name}.md`)).toBe('Le leur.\n');
  });

  it('asks before a choice that removes a document', async () => {
    const app = await inConflict([chapter], 'removedThere');
    const resolve = vi.spyOn(app.backend.git, 'resolve');
    await choose(app, chapter);
    expect(app.find('dialog')!.textContent).toContain(texts.choice.intro.removedThere);
    expect(app.root.querySelector('dialog [data-choice="both"]')).toBeNull();
    await app.click('dialog [data-choice="theirs"]');
    expect(app.find('dialog')!.textContent).toContain(texts.choice.confirmRemoveHere('01 - Le départ'));
    expect(resolve).not.toHaveBeenCalled();
    await app.click('dialog [data-answer="cancel"]');
    await app.click('dialog [data-choice="theirs"]');
    await app.click('dialog [data-choice="remove"]');
    expect(resolve).toHaveBeenCalledExactlyOnceWith(app.project.id, chapter, 'theirs');
    await expect(app.read(chapter)).rejects.toMatchObject({ details: { code: 'notFound' } });
  });

  it('keeps a document that was removed there, and asks before removing it there too when it was removed here', async () => {
    const app = await inConflict([chapter], 'removedThere');
    await choose(app, chapter);
    await app.click('dialog [data-choice="mine"]');
    expect(await app.read(chapter)).toContain('Le départ');

    const gone = await inConflict(['Notes.md'], 'removedHere');
    await choose(gone, 'Notes.md');
    expect(gone.find('dialog')!.textContent).toContain(texts.choice.intro.removedHere);
    expect(gone.find('dialog')!.textContent).toContain('La version de l’autre ordinateur.');
    await gone.click('dialog [data-choice="mine"]');
    expect(gone.find('dialog')!.textContent).toContain(texts.choice.confirmRemoveThere('Notes'));
  });

  it('shows names and dates only for what is not a text, without a way to keep both', async () => {
    const app = await inConflict(['Carte.png'], 'bothChanged');
    await choose(app, 'Carte.png');
    expect(app.find('dialog')!.textContent).toContain(texts.choice.noPreview);
    expect(app.find('dialog')!.textContent).toContain('mars 2026');
    expect(app.root.querySelectorAll('dialog [data-choice]')).toHaveLength(2);
  });

  it('chooses nothing while a document is not saved, and closes without a choice', async () => {
    const save = vi.fn(() => Promise.resolve(true));
    const app = await mount({ linked: true, save });
    app.backend.controls.conflictNextSync([chapter]);
    await app.click('.sc-github__sync');
    save.mockResolvedValue(false);
    const resolve = vi.spyOn(app.backend.git, 'resolve');
    await choose(app, chapter);
    expect(app.find('.sc-github__error')!.textContent).toBe(texts.choice.notSaved);
    expect(app.root.querySelector('dialog [data-choice]')).toBeNull();
    await app.click('dialog [data-answer="cancel"]');
    expect(app.find('dialog')).toBeNull();
    expect(resolve).not.toHaveBeenCalled();
    expect(app.root.querySelector('.sc-github__choice')).not.toBeNull();
  });

  it('never takes a name from the other side for markup', async () => {
    const app = await inConflict(['<img src=x>.md'], 'removedHere');
    expect(app.root.querySelector('img')).toBeNull();
    expect(app.strip()).toContain('<img src=x>');
  });
});
