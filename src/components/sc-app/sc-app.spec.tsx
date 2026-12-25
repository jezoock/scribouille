import { h, render } from '@stencil/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendError, errorText } from '../../backend/errors';
import { createSimulation, type Simulation } from '../../backend/simulation/simulation';
import { fr as texts } from '../../i18n/fr';
import '../sc-documents/sc-documents';
import '../sc-editor/sc-editor';
import '../sc-github/sc-github';
import '../sc-music/sc-music';
import '../sc-splitter/sc-splitter';
import '../sc-theme/sc-theme';
import '../sc-welcome/sc-welcome';
import './sc-app';

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
  vi.stubGlobal('innerWidth', 1280);
  document.documentElement.classList.remove('km-theme-light', 'km-theme-dark');
});

const mount = async (backend: Simulation = createSimulation()) => {
  const { root, waitForChanges } = await render(<sc-app backend={backend}></sc-app>);
  /** The promises of the simulation, then the page. */
  const settle = async () => {
    for (let turn = 0; turn < 3; turn++) {
      await new Promise(resolve => setTimeout(resolve));
      await waitForChanges();
    }
  };
  await settle();
  const find = <T extends Element = HTMLElement>(selector: string) => root.querySelector<T & HTMLElement>(selector);
  const panel = (side: 'left' | 'right') => find(`.sc-app__side.--${side}`)!;
  const button = (label: string) => find(`button[aria-label="${label}"]`)!;
  const notice = () => (find('ds-alert')!.hidden ? undefined : find('ds-alert p')!.textContent);
  const click = async (element: HTMLElement) => {
    element.click();
    await settle();
  };
  const press = async (key: string, modifiers: KeyboardEventInit = {}) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, ...modifiers }));
    await settle();
  };
  const shortcut = (key: string) => press(key, { ctrlKey: true, shiftKey: true });
  return { root, backend, find, panel, button, notice, click, press, shortcut, settle };
};

const closed = async () => {
  const app = await mount();
  await app.click(app.button(texts.closeProject));
  return app;
};

const themeClasses = () => ['km-theme-light', 'km-theme-dark'].filter(name => document.documentElement.classList.contains(name));

describe('sc-app', () => {
  it('opens the last project again, with the three zones', async () => {
    const { find, panel } = await mount();
    expect(find('h1')?.textContent).toBe('Le dernier train');
    expect(panel('left').querySelector('sc-documents')).not.toBeNull();
    expect(panel('right').querySelector('sc-music')).not.toBeNull();
    expect(find('main.sc-app__page sc-editor')?.textContent).toContain(texts.noDocument);
    expect(find('sc-welcome')).toBeNull();
    expect(find('.sc-app__workspace')!.hidden).toBe(false);
  });

  it('shows the welcome screen when the last project was closed', async () => {
    const backend = createSimulation();
    const [project] = await backend.projects.recent();
    await backend.projects.reopen(project.id);
    await backend.projects.close(project.id);
    const { find, notice } = await mount(backend);
    expect(find('sc-welcome')).not.toBeNull();
    expect(find('.sc-app__workspace')!.hidden).toBe(true);
    expect(find('sc-editor')).toBeNull();
    expect(notice()).toBeUndefined();
  });

  it('shows the welcome screen and says why the last project is missing', async () => {
    const backend = createSimulation();
    vi.spyOn(backend.projects, 'reopen').mockRejectedValue(new BackendError({ code: 'projectMissing' }));
    const { find, notice } = await mount(backend);
    expect(find('sc-welcome')).not.toBeNull();
    expect(notice()).toBe(`${texts.reopenFailed('Le dernier train')} ${errorText(new BackendError({ code: 'projectMissing' }))}`);
  });

  it('shows a usable welcome screen when no command is implemented', async () => {
    const backend = createSimulation();
    const notImplemented = () => Promise.reject(new BackendError({ code: 'notImplemented', command: 'x' }));
    vi.spyOn(backend.settings, 'read').mockImplementation(notImplemented);
    vi.spyOn(backend.projects, 'recent').mockImplementation(notImplemented);
    const { find, notice } = await mount(backend);
    expect(find('sc-welcome ds-trigger')).not.toBeNull();
    expect(notice()).toContain('Cette fonction n’est pas encore disponible.');
  });

  it('hides the message once the user dismissed it, and shows the next one', async () => {
    const backend = createSimulation();
    backend.controls.failNext({ code: 'diskFailed', detail: 'boom' });
    const { find, notice, button, click, settle } = await mount(backend);
    expect(notice()).toContain(texts.settingsUnread);
    find('ds-alert')!.dispatchEvent(new CustomEvent('alertDismissed'));
    await settle();
    expect(notice()).toBeUndefined();
    vi.spyOn(backend.projects, 'open').mockRejectedValue(new BackendError({ code: 'accessDenied', path: 'x' }));
    await click(find('sc-welcome ds-trigger')!);
    expect(notice()).toBe(errorText(new BackendError({ code: 'accessDenied', path: 'x' })));
    expect(button(texts.closeProject)).toBeNull();
  });

  it('closes the project once the text is saved, and shows the welcome screen', async () => {
    const { backend, find, button, click } = await mount();
    const save = vi.spyOn(find<HTMLScEditorElement>('sc-editor')!, 'save').mockResolvedValue(true);
    await click(button(texts.closeProject));
    expect(save).toHaveBeenCalledOnce();
    expect(find('sc-welcome')).not.toBeNull();
    expect((await backend.settings.read()).lastProject).toBeNull();
  });

  it('keeps the project when the text cannot be saved', async () => {
    const { backend, find, button, click } = await mount();
    vi.spyOn(find<HTMLScEditorElement>('sc-editor')!, 'save').mockResolvedValue(false);
    await click(button(texts.closeProject));
    expect(find('sc-welcome')).toBeNull();
    expect((await backend.settings.read()).lastProject).not.toBeNull();
  });

  it('saves before the window closes, and lets the user choose when it cannot', async () => {
    const { backend, find, settle } = await mount();
    const save = vi.spyOn(find<HTMLScEditorElement>('sc-editor')!, 'save').mockResolvedValue(false);
    backend.controls.cancelNextDialog();
    backend.controls.requestClose();
    await settle();
    expect([save.mock.calls.length, backend.controls.isWindowClosed()]).toEqual([1, false]);
    save.mockRejectedValue(new Error('unexpected'));
    backend.controls.cancelNextDialog();
    backend.controls.requestClose();
    await settle();
    expect(backend.controls.isWindowClosed()).toBe(false);
    save.mockResolvedValue(true);
    backend.controls.requestClose();
    await settle();
    expect(backend.controls.isWindowClosed()).toBe(true);
  });

  it('closes the window from the welcome screen', async () => {
    const { backend, settle } = await closed();
    backend.controls.requestClose();
    await settle();
    expect(backend.controls.isWindowClosed()).toBe(true);
  });

  it('gives new documents and a new text to each project, and keeps the music', async () => {
    const { find, click, button } = await mount();
    const [documents, editor, music] = [find('sc-documents'), find('sc-editor'), find('sc-music')];
    await click(button(texts.closeProject));
    expect(find('sc-music')).toBe(music);
    await click(find('.sc-welcome__project')!);
    expect(find('sc-documents')).not.toBe(documents);
    expect(find('sc-editor')).not.toBe(editor);
    expect(find('sc-music')).toBe(music);
  });

  it('passes what the documents say to the text', async () => {
    const { find } = await mount();
    const editor = find<HTMLScEditorElement>('sc-editor')!;
    const open = vi.spyOn(editor, 'openDocument').mockResolvedValue();
    const moved = vi.spyOn(editor, 'entryMoved').mockResolvedValue();
    const documents = find('sc-documents')!;
    documents.dispatchEvent(new CustomEvent('scOpenDocument', { detail: { path: 'Notes/a.md' } }));
    documents.dispatchEvent(new CustomEvent('scEntryMoved', { detail: { from: 'Notes', to: null } }));
    expect(open).toHaveBeenCalledExactlyOnceWith('Notes/a.md');
    expect(moved).toHaveBeenCalledExactlyOnceWith('Notes', null);
  });

  it('tells the documents which one the text shows', async () => {
    const { find, settle } = await mount();
    find('sc-editor')!.dispatchEvent(new CustomEvent('scCurrentDocument', { detail: 'Notes/a.md' }));
    await settle();
    expect(find<HTMLScDocumentsElement>('sc-documents')!.current).toBe('Notes/a.md');
  });

  it('tells the documents that the text went to a new one', async () => {
    const { find } = await mount();
    const readAgain = vi.spyOn(find<HTMLScDocumentsElement>('sc-documents')!, 'readAgain').mockResolvedValue();
    find('sc-editor')!.dispatchEvent(new CustomEvent('scEntryCreated', { detail: { path: 'Notes/b.md' } }));
    expect(readAgain).toHaveBeenCalledOnce();
  });

  it('gives the documents the means to save before they change a file', async () => {
    const { find } = await mount();
    vi.spyOn(find<HTMLScEditorElement>('sc-editor')!, 'save').mockResolvedValue(false);
    await expect(find<HTMLScDocumentsElement>('sc-documents')!.save()).resolves.toBe(false);
  });

  it('adds up the steps of the arrows of a separator, within the bounds', async () => {
    const { find, settle } = await mount();
    const separator = find<HTMLScSplitterElement>('sc-splitter')!;
    const width = separator.value;
    separator.dispatchEvent(new CustomEvent('scStep', { detail: 16 }));
    separator.dispatchEvent(new CustomEvent('scStep', { detail: 16 }));
    await settle();
    expect(separator.value).toBe(width + 32);
    separator.dispatchEvent(new CustomEvent('scStep', { detail: -1000 }));
    await settle();
    expect(separator.value).toBe(separator.min);
  });

  it('folds and unfolds the panels with their buttons and shortcuts, and keeps it', async () => {
    const { root, backend, panel, button, click, shortcut, find } = await mount();
    expect(button(texts.documents).getAttribute('aria-expanded')).toBe('true');
    await click(button(texts.documents));
    expect(panel('left').hidden).toBe(true);
    expect(button(texts.documents).getAttribute('aria-expanded')).toBe('false');
    expect(panel('right').hidden).toBe(true);
    await shortcut('M');
    expect(panel('right').hidden).toBe(false);
    await shortcut('M');
    expect(panel('right').hidden).toBe(true);
    // Folded, not removed: what plays keeps playing.
    expect(find('sc-music')).not.toBeNull();

    root.remove();
    const again = await mount(backend);
    expect([again.panel('left').hidden, again.panel('right').hidden]).toEqual([true, true]);
    await again.shortcut('D');
    expect(again.panel('left').hidden).toBe(false);
  });

  it('keeps only the text in the focus mode, and brings back what was open', async () => {
    const { root, panel, button, shortcut, press, find, click } = await mount();
    await click(button(texts.focusMode));
    expect(find('header')).toBeNull();
    expect(find('sc-splitter')!.hidden).toBe(true);
    expect([panel('left').hidden, panel('right').hidden]).toEqual([true, true]);
    expect(find('sc-editor')!.getAttribute('class')).toContain('--focus');
    expect(Array.from(root.querySelectorAll('[role="status"]')).at(-1)?.textContent).toBe(texts.focusModeEntered('Ctrl+Maj+F'));

    // No panel to open in the focus mode.
    await shortcut('D');
    expect(panel('left').hidden).toBe(true);

    await press('Escape');
    expect([panel('left').hidden, panel('right').hidden]).toEqual([false, true]);

    await shortcut('F');
    expect(find('header')).toBeNull();
    await click(button(texts.leaveFocusMode));
    expect(find('header')).not.toBeNull();
  });

  it('has no panel nor shortcut on the welcome screen', async () => {
    const { button, shortcut, find } = await closed();
    expect(button(texts.documents)).toBeNull();
    expect(button(texts.focusMode)).toBeNull();
    await shortcut('F');
    expect(find('header')).not.toBeNull();
  });

  it('opens the panels over the text, one at a time, in a narrow window', async () => {
    vi.stubGlobal('innerWidth', 720);
    const { panel, button, click, press, find } = await mount();
    expect([panel('left').hidden, panel('right').hidden]).toEqual([true, true]);
    expect(find('sc-splitter')!.hidden).toBe(true);
    await click(button(texts.documents));
    expect(panel('left').hidden).toBe(false);
    await click(button(texts.music));
    expect([panel('left').hidden, panel('right').hidden]).toEqual([true, false]);
    await press('Escape');
    expect(panel('right').hidden).toBe(true);
    await click(button(texts.documents));
    await click(find('.sc-app__scrim')!);
    expect(panel('left').hidden).toBe(true);
    // Nothing of it is kept: the wide window finds its panels again.
    expect(storage.size).toBe(0);
    vi.stubGlobal('innerWidth', 1280);
    window.dispatchEvent(new Event('resize'));
    await click(button(texts.music));
    expect([panel('left').hidden, panel('right').hidden]).toEqual([false, false]);
  });

  it('has the line of the player in the bar, with or without a project', async () => {
    const { find, button, click } = await mount();
    expect(find('header mp-mini')).not.toBeNull();
    await click(button(texts.closeProject));
    expect(find('header mp-mini')!.getAttribute('target')).toBe(`#${find('mplay3r-app')!.id}`);
  });

  it('says what the player says only while its panel is out of sight, once', async () => {
    const { find, notice, shortcut, settle } = await mount();
    const say = async (detail?: string) => {
      find('sc-music')!.dispatchEvent(new CustomEvent('scMusicFailed', { detail }));
      await settle();
    };
    await say('boom');
    expect(notice()).toBe(texts.trackFailed('boom'));
    // Another track plays.
    await say();
    expect(notice()).toBeUndefined();

    await say('boom');
    await shortcut('M');
    expect(notice()).toBeUndefined();
    await say('boom');
    expect(notice()).toBeUndefined();
    await shortcut('M');
    expect(notice()).toBeUndefined();

    await shortcut('M');
    await shortcut('F');
    await say('boom');
    expect(notice()).toBe(texts.trackFailed('boom'));
    await shortcut('F');
    expect(notice()).toBeUndefined();
  });

  it('keeps its own message in front of the one of the player', async () => {
    const backend = createSimulation();
    backend.controls.failNext({ code: 'diskFailed', detail: 'boom' });
    const { find, notice, settle } = await mount(backend);
    find('sc-music')!.dispatchEvent(new CustomEvent('scMusicFailed', { detail: 'boom' }));
    await settle();
    expect(notice()).toContain(texts.settingsUnread);
    const dismiss = async () => {
      find('ds-alert')!.dispatchEvent(new CustomEvent('alertDismissed'));
      await settle();
    };
    await dismiss();
    expect(notice()).toBe(texts.trackFailed('boom'));
    await dismiss();
    expect(notice()).toBeUndefined();
  });

  it('applies the theme of the settings, and saves the one the user takes', async () => {
    const backend = createSimulation();
    await backend.settings.write({ theme: 'dark', provider: 'ollama' });
    const { find, settle } = await mount(backend);
    expect(themeClasses()).toEqual(['km-theme-dark']);
    const choose = async (theme: string) => {
      find('sc-theme')!.dispatchEvent(new CustomEvent('scThemeChange', { detail: theme }));
      await settle();
    };
    await choose('light');
    expect(themeClasses()).toEqual(['km-theme-light']);
    await choose('system');
    expect(themeClasses()).toEqual([]);
    expect((await backend.settings.read()).preferences).toEqual({ theme: 'system', provider: 'ollama' });
  });

  it('applies the theme even when it cannot be saved, and says so', async () => {
    const { backend, find, notice, settle } = await mount();
    vi.spyOn(backend.settings, 'write').mockRejectedValue(new BackendError({ code: 'diskFailed', detail: 'boom' }));
    find('sc-theme')!.dispatchEvent(new CustomEvent('scThemeChange', { detail: 'dark' }));
    await settle();
    expect(themeClasses()).toEqual(['km-theme-dark']);
    expect(notice()).toContain(texts.themeNotSaved);
  });

  it('keeps the synchronisation under the documents, a new one for each project', async () => {
    const { panel, button, click, find } = await mount();
    const github = find('sc-github')!;
    expect(Array.from(panel('left').children).map(child => child.tagName.toLowerCase())).toEqual(['sc-documents', 'sc-github']);
    await click(button(texts.closeProject));
    expect(find('sc-github')).toBeNull();
    await click(find('.sc-welcome__project')!);
    expect(find('sc-github')).not.toBe(github);
  });

  it('gives the synchronisation the means to save, and passes what it says to the window', async () => {
    const { root, find, settle } = await mount();
    const github = find<HTMLScGithubElement>('sc-github')!;
    vi.spyOn(find<HTMLScEditorElement>('sc-editor')!, 'save').mockResolvedValue(false);
    await expect(github.save()).resolves.toBe(false);
    const readAgain = vi.spyOn(find<HTMLScDocumentsElement>('sc-documents')!, 'readAgain').mockResolvedValue();
    github.dispatchEvent(new CustomEvent('scEntryCreated', { detail: { path: 'Notes/b.md' } }));
    expect(readAgain).toHaveBeenCalledOnce();
    github.dispatchEvent(new CustomEvent('scAnnounce', { detail: texts.github.done }));
    await settle();
    expect(Array.from(root.querySelectorAll('[role="status"]')).map(status => status.textContent)).toContain(texts.github.done);
  });

  it('reads the state of the synchronisation again when the application changes the project itself', async () => {
    const { find } = await mount();
    const refresh = vi.spyOn(find<HTMLScGithubElement>('sc-github')!, 'refresh').mockResolvedValue();
    vi.spyOn(find<HTMLScDocumentsElement>('sc-documents')!, 'readAgain').mockResolvedValue();
    find('sc-documents')!.dispatchEvent(new CustomEvent('scProjectWritten'));
    find('sc-editor')!.dispatchEvent(new CustomEvent('scEntryCreated', { detail: { path: 'Notes/b.md' } }));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('marks the button of the panel when a choice waits out of sight', async () => {
    const { button, click, find, settle } = await mount();
    const documents = () => button(texts.documents);
    const waiting = async (count: number) => {
      find('sc-github')!.dispatchEvent(new CustomEvent('scChoicesWaiting', { detail: count }));
      await settle();
    };
    await waiting(2);
    expect(documents().hasAttribute('data-waiting')).toBe(false);
    await click(documents());
    expect(documents().dataset.waiting).toBe('true');
    expect(documents().getAttribute('aria-description')).toBe(texts.github.waiting(2));

    await click(button(texts.focusMode));
    expect(button(texts.leaveFocusMode).dataset.waiting).toBe('true');
    await waiting(0);
    expect(button(texts.leaveFocusMode).hasAttribute('data-waiting')).toBe(false);
  });
});
