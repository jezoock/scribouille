import { h, render } from '@stencil/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendError, errorText } from '../../backend/errors';
import { createSimulation, type Simulation } from '../../backend/simulation/simulation';
import { rightSideLoader, withRightSide } from '../../../test/plugins/right-side';
import { fr as texts } from '../../i18n/fr';
import type { PluginApi } from '../../plugins/api';
import '../sc-documents/sc-documents';
import '../sc-editor/sc-editor';
import '../sc-plugin-zone/sc-plugin-zone';
import '../sc-projects/sc-projects';
import '../sc-settings/sc-settings';
import '../sc-settings-appearance/sc-settings-appearance';
import '../sc-splitter/sc-splitter';
import '../sc-welcome/sc-welcome';
import './sc-app';

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
  vi.stubGlobal('innerWidth', 1280);
  document.documentElement.classList.remove('km-theme-light', 'km-theme-dark');
});

const mount = async (backend: Simulation = createSimulation(), given?: (api: PluginApi) => void) => {
  const { root, waitForChanges } = await render(<sc-app backend={backend} pluginLoader={rightSideLoader(given)}></sc-app>);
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
  /** Takes an option of the chooser of the projects, by its id. */
  const choose = async (option: string) => {
    await shortcut('O');
    await click(find(`#sc-projects-${option}`)!);
  };
  return { root, backend, find, panel, button, notice, click, press, shortcut, choose, settle };
};

const closed = async () => {
  const app = await mount();
  await app.choose('close');
  return app;
};

const themeClasses = () => ['km-theme-light', 'km-theme-dark'].filter(name => document.documentElement.classList.contains(name));

describe('sc-app', () => {
  it('opens the last project again, with its documents and its text', async () => {
    const { find, panel } = await mount();
    expect(find('h1')?.textContent).toBe('Le dernier train');
    expect(panel('left').querySelector('sc-documents')).not.toBeNull();
    expect(panel('right')).toBeNull();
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

  it('shows a usable welcome screen when every command fails', async () => {
    const backend = createSimulation();
    const fails = () => Promise.reject(new BackendError({ code: 'internal', detail: 'x' }));
    vi.spyOn(backend.settings, 'read').mockImplementation(fails);
    vi.spyOn(backend.projects, 'recent').mockImplementation(fails);
    const { find, notice } = await mount(backend);
    expect(find('sc-welcome ds-trigger')).not.toBeNull();
    expect(notice()).toContain(errorText({ code: 'internal', detail: 'x' }));
  });

  it('hides the message once the user dismissed it, and shows the next one', async () => {
    const backend = createSimulation();
    backend.controls.failNext({ code: 'diskFailed', detail: 'boom' });
    const { find, notice, click, settle } = await mount(backend);
    expect(notice()).toContain(texts.settingsUnread);
    find('ds-alert')!.dispatchEvent(new CustomEvent('alertDismissed'));
    await settle();
    expect(notice()).toBeUndefined();
    vi.spyOn(backend.projects, 'open').mockRejectedValue(new BackendError({ code: 'accessDenied', path: 'x' }));
    await click(find('sc-welcome ds-trigger')!);
    expect(notice()).toBe(errorText(new BackendError({ code: 'accessDenied', path: 'x' })));
    expect(find('.sc-app__switcher')).toBeNull();
  });

  it('closes the project once the text is saved, and shows the welcome screen', async () => {
    const { backend, find, choose } = await mount();
    const save = vi.spyOn(find<HTMLScEditorElement>('sc-editor')!, 'save').mockResolvedValue(true);
    await choose('close');
    expect(save).toHaveBeenCalledOnce();
    expect(find('sc-welcome')).not.toBeNull();
    expect((await backend.settings.read()).lastProject).toBeNull();
  });

  it('keeps the project when the text cannot be saved', async () => {
    const { backend, find, choose } = await mount();
    vi.spyOn(find<HTMLScEditorElement>('sc-editor')!, 'save').mockResolvedValue(false);
    await choose('close');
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

  it('gives new documents and a new text to each project, and keeps the panel of a plugin', async () => {
    const { find, click, choose, shortcut } = await mount(withRightSide());
    await shortcut('M');
    const [documents, editor, note] = [find('sc-documents'), find('sc-editor'), find('#test-note')];
    expect(note).not.toBeNull();
    await choose('close');
    expect(find('#test-note')).toBe(note);
    await click(find('.sc-welcome__project')!);
    expect(find('sc-documents')).not.toBe(documents);
    expect(find('sc-editor')).not.toBe(editor);
    expect(find('#test-note')).toBe(note);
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
    const { root, backend, panel, button, click, shortcut, find } = await mount(withRightSide());
    expect(button(texts.documents).getAttribute('aria-expanded')).toBe('true');
    await click(button(texts.documents));
    expect(panel('left').hidden).toBe(true);
    expect(button(texts.documents).getAttribute('aria-expanded')).toBe('false');
    expect(panel('right').hidden).toBe(true);
    await shortcut('M');
    expect(panel('right').hidden).toBe(false);
    await shortcut('M');
    expect(panel('right').hidden).toBe(true);
    // Folded, not removed: what plays there keeps playing.
    expect(find('#test-note')).not.toBeNull();

    root.remove();
    const again = await mount(backend);
    expect([again.panel('left').hidden, again.panel('right').hidden]).toEqual([true, true]);
    await again.shortcut('D');
    expect(again.panel('left').hidden).toBe(false);
  });

  it('keeps only the text in the focus mode, and brings back what was open', async () => {
    const { root, panel, button, shortcut, press, find, click } = await mount(withRightSide());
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

  it('has no right side without a plugin that fills it, nor its shortcut, and keeps how it was', async () => {
    const backend = withRightSide();
    const plugins = await backend.plugins.list();
    const { root, shortcut, settle, panel } = await mount(backend);
    await shortcut('M');
    root.querySelector('sc-splitter.--right')!.dispatchEvent(new CustomEvent('scStep', { detail: 32 }));
    await settle();
    const kept = JSON.parse(storage.get('sc-layout')!).right;
    expect([kept.open, panel('right').hidden]).toEqual([true, false]);
    root.remove();

    backend.controls.setPlugins([]);
    const without = await mount(backend);
    expect(without.root.querySelector('.--right, [data-panel="right"]')).toBeNull();
    await without.shortcut('M');
    await without.shortcut('D');
    expect(without.root.querySelector('.--right')).toBeNull();
    expect(JSON.parse(storage.get('sc-layout')!).right).toEqual(kept);
    without.root.remove();

    backend.controls.setPlugins(plugins);
    const again = await mount(backend);
    expect(again.panel('right').hidden).toBe(false);
    expect(again.find<HTMLScSplitterElement>('sc-splitter.--right')!.value).toBe(kept.width);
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
    const { panel, button, click, press, find } = await mount(withRightSide());
    expect([panel('left').hidden, panel('right').hidden]).toEqual([true, true]);
    expect(find('sc-splitter')!.hidden).toBe(true);
    await click(button(texts.documents));
    expect(panel('left').hidden).toBe(false);
    await click(button('Notes'));
    expect([panel('left').hidden, panel('right').hidden]).toEqual([true, false]);
    await press('Escape');
    expect(panel('right').hidden).toBe(true);
    await click(button(texts.documents));
    await click(find('.sc-app__scrim')!);
    expect(panel('left').hidden).toBe(true);
    // Nothing of it is kept: the wide window finds its panels again.
    expect(storage.has('sc-layout')).toBe(false);
    vi.stubGlobal('innerWidth', 1280);
    window.dispatchEvent(new Event('resize'));
    await click(button('Notes'));
    expect([panel('left').hidden, panel('right').hidden]).toEqual([false, false]);
  });

  it('says what a plugin says, until the plugin takes it back or the user closes it', async () => {
    let api!: PluginApi;
    const { notice, shortcut, settle } = await mount(withRightSide(), given => (api = given));
    await shortcut('M');
    const say = async (...said: Parameters<PluginApi['report']>) => {
      const forget = api.report(...said);
      await settle();
      return async () => {
        forget();
        await settle();
      };
    };
    const forgetFirst = await say(undefined, 'Rien ne va.');
    expect(notice()).toBe('Rien ne va.');
    const forgetSecond = await say(new Error('boom'));
    expect(notice()).toBe(`${texts.pluginFailed('Notes')} ${errorText(new Error('boom'))}`);
    // It is no longer the one that is seen.
    await forgetFirst();
    expect(notice()).toContain('boom');
    await forgetSecond();
    expect(notice()).toBeUndefined();
  });

  it('keeps its own message in front of the one of a plugin', async () => {
    let api!: PluginApi;
    const { find, notice, settle, shortcut } = await mount(withRightSide(), given => (api = given));
    await shortcut('M');
    api.report(undefined, 'Rien ne va.');
    await settle();
    expect(notice()).toBe('Rien ne va.');
    find('sc-editor')!.dispatchEvent(new CustomEvent('scError', { detail: { reason: new BackendError({ code: 'diskFailed', detail: 'boom' }) } }));
    await settle();
    expect(notice()).toBe(errorText(new BackendError({ code: 'diskFailed', detail: 'boom' })));
    const dismiss = async () => {
      find('ds-alert')!.dispatchEvent(new CustomEvent('alertDismissed'));
      await settle();
    };
    await dismiss();
    expect(notice()).toBe('Rien ne va.');
    await dismiss();
    expect(notice()).toBeUndefined();
  });

  it('applies the look of the settings, and the one that the settings choose', async () => {
    const backend = createSimulation();
    await backend.settings.write({ theme: 'dark', textSize: 'large', textFont: 'serif', provider: 'ollama' });
    const { find, click, settle } = await mount(backend);
    const text = () => ({ ...document.documentElement.dataset });
    expect([themeClasses(), text()]).toEqual([['km-theme-dark'], { textSize: 'large', textFont: 'serif' }]);
    await click(find('[data-settings]')!);
    const settings = find<HTMLScSettingsElement>('sc-settings')!;
    const { preferences } = settings;
    expect(preferences.theme).toBe('dark');
    settings.apply({ ...preferences, theme: 'light', textFont: 'typewriter' });
    await settle();
    expect([themeClasses(), settings.preferences.theme, text().textFont]).toEqual([['km-theme-light'], 'light', 'typewriter']);
    settings.apply({ ...preferences, theme: 'system' });
    expect(themeClasses()).toEqual([]);
    settings.dispatchEvent(new CustomEvent('scSettingsClose'));
    await settle();
    expect(find('sc-settings')).toBeNull();
  });

  it('saves the texts before a change of the plugins, then starts again on their settings', async () => {
    vi.stubGlobal('sessionStorage', localStorage);
    const { find, click, settle } = await mount();
    const steps: string[] = [];
    const app = find<HTMLScAppElement>('sc-app') ?? (find('sc-editor')!.closest('sc-app') as HTMLScAppElement);
    app.reload = () => steps.push('reload');
    const save = vi.spyOn(find<HTMLScEditorElement>('sc-editor')!, 'save').mockImplementation(async () => steps.push('save') > 0);
    await click(find('[data-settings]')!);
    const { changePlugins } = find<HTMLScSettingsElement>('sc-settings')!;
    expect(await changePlugins(async () => steps.push('change'), 'Fait.')).toBe(true);
    expect(steps).toEqual(['save', 'change', 'reload']);

    // Nothing without the texts, and the page stays when nothing changed.
    save.mockResolvedValue(false);
    expect(await changePlugins(async () => steps.push('change'), 'Fait.')).toBe(false);
    save.mockResolvedValue(true);
    await expect(changePlugins(() => Promise.reject(new Error('no')), 'Fait.')).rejects.toThrow('no');
    expect(steps).toHaveLength(3);
    await settle();

    expect((await mount()).find('[role="tab"][aria-selected="true"]')!.id).toBe('sc-settings-tab-plugins');
  });

  /** The window, whose plugin has started, and what the plugin gets. */
  const withPlugin = async () => {
    let api!: PluginApi;
    const app = await mount(withRightSide(), given => (api = given));
    await app.click(app.button('Notes'));
    return { ...app, api };
  };

  it('has nothing under the documents without a plugin', async () => {
    const { panel } = await mount();
    expect(Array.from(panel('left').children).map(child => child.tagName.toLowerCase())).toEqual(['button', 'sc-documents']);
  });

  it('gives a plugin the means to save, to read a document and to make one', async () => {
    const { api, backend, find, choose } = await withPlugin();
    vi.spyOn(find<HTMLScEditorElement>('sc-editor')!, 'save').mockResolvedValueOnce(false);
    await expect(api.documents.saveAll()).resolves.toBe(false);
    const document = await api.documents.use('Chapitres/01 - Le départ.md');
    expect(document.text).toContain('# Le départ');
    document.release();

    const readAgain = vi.spyOn(find<HTMLScDocumentsElement>('sc-documents')!, 'readAgain').mockResolvedValue();
    await api.entries.create('Notes/b.md', 'Une note.\n');
    expect(new TextDecoder().decode(backend.controls.readFile('Notes/b.md'))).toBe('Une note.\n');
    expect(readAgain).toHaveBeenCalledOnce();
    await expect(api.entries.create('Notes/b.md', '')).rejects.toMatchObject({ details: { code: 'alreadyExists' } });
    expect(readAgain).toHaveBeenCalledOnce();

    await choose('close');
    await expect(api.documents.use('Notes/b.md')).rejects.toMatchObject({ details: { code: 'projectNotOpen' } });
    await expect(api.entries.create('Notes/c.md', '')).rejects.toMatchObject({ details: { code: 'projectNotOpen' } });
  });

  it('tells a plugin what changes in the project, by the application or by another one', async () => {
    const { api, backend, find, settle } = await withPlugin();
    const changed = vi.fn();
    const stop = api.entries.onChange(changed);
    vi.spyOn(find<HTMLScDocumentsElement>('sc-documents')!, 'readAgain').mockResolvedValue();
    find('sc-documents')!.dispatchEvent(new CustomEvent('scProjectWritten'));
    find('sc-editor')!.dispatchEvent(new CustomEvent('scEntryCreated', { detail: { path: 'Notes/b.md' } }));
    expect(changed).toHaveBeenCalledTimes(2);
    backend.controls.writeFile('Notes/c.md', 'x');
    await settle();
    expect(changed).toHaveBeenCalledTimes(3);
    stop();
    find('sc-documents')!.dispatchEvent(new CustomEvent('scProjectWritten'));
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it('marks the button of a side when a panel waits for the user out of sight', async () => {
    const { button, click, find, settle } = await withPlugin();
    const waiting = async (sentence?: string) => {
      find('.sc-app__side.--right sc-plugin-zone')!.dispatchEvent(new CustomEvent('scPanelWaiting', { detail: sentence }));
      await settle();
    };
    const notes = () => button('Notes');
    await waiting('Deux notes attendent.');
    expect(notes().hasAttribute('data-waiting')).toBe(false);
    await click(notes());
    expect(notes().dataset.waiting).toBe('true');
    expect(notes().getAttribute('aria-description')).toBe('Deux notes attendent.');
    expect(button(texts.documents).hasAttribute('data-waiting')).toBe(false);

    await click(button(texts.focusMode));
    expect(button(texts.leaveFocusMode).dataset.waiting).toBe('true');
    await waiting();
    expect(button(texts.leaveFocusMode).hasAttribute('data-waiting')).toBe(false);
  });

  describe('the chooser of the projects', () => {
    /** The sample project, open, and another one in the recent projects. */
    const twoProjects = async () => {
      const backend = createSimulation();
      const [sample] = await backend.projects.recent();
      backend.controls.chooseFolder('Roman', { 'Notes.md': '# Notes\n' });
      const roman = (await backend.projects.open())!;
      await backend.projects.reopen(sample.id);
      storage.set(`sc-tabs:${sample.id}`, JSON.stringify({ paths: ['Notes/Personnages.md'], front: 'Notes/Personnages.md' }));
      const app = await mount(backend);
      const tabs = () => Array.from(app.root.querySelectorAll('[role="tab"]')).map(tab => tab.getAttribute('title'));
      const name = () => app.find('h1')!.textContent;
      return { ...app, sample, roman, tabs, name };
    };

    it('opens from the name above the tree, and from anywhere with its shortcut, also in the focus mode', async () => {
      const { find, click, shortcut, choose } = await twoProjects();
      await click(find('.sc-app__switcher')!);
      expect(find('sc-projects')).not.toBeNull();
      find('sc-projects')!.dispatchEvent(new CustomEvent('scProjectsClose'));
      await choose('close');
      expect(find('sc-welcome')).not.toBeNull();
      // Nothing to choose from there.
      await shortcut('O');
      expect(find('sc-projects')).toBeNull();
      await click(find('.sc-welcome__project')!);
      await shortcut('F');
      await shortcut('O');
      expect(find('sc-projects')).not.toBeNull();
    });

    it('goes to another project without closing, and each one finds its tabs again', async () => {
      const { backend, find, choose, tabs, name, roman, sample } = await twoProjects();
      const close = vi.spyOn(backend.projects, 'close');
      const save = vi.spyOn(find<HTMLScEditorElement>('sc-editor')!, 'save');
      await choose(roman.id);
      expect(save).toHaveBeenCalled();
      expect([name(), tabs()]).toEqual(['Roman', []]);
      expect(find('sc-projects')).toBeNull();
      expect((await backend.settings.read()).lastProject).toBe(roman.id);
      await choose(sample.id);
      expect([name(), tabs()]).toEqual(['Le dernier train', ['Notes/Personnages.md']]);
      expect(close).not.toHaveBeenCalled();
    });

    it('keeps the project when the text cannot be saved', async () => {
      const { backend, find, choose, name, tabs, roman } = await twoProjects();
      const editor = find<HTMLScEditorElement>('sc-editor')!;
      vi.spyOn(editor, 'save').mockResolvedValue(false);
      const reopen = vi.spyOn(backend.projects, 'reopen');
      await choose(roman.id);
      expect(reopen).not.toHaveBeenCalled();
      expect([name(), tabs()]).toEqual(['Le dernier train', ['Notes/Personnages.md']]);
      expect(find('sc-editor')).toBe(editor);
      expect(find('sc-projects')).toBeNull();
    });

    it('keeps the project and its tabs when the folder of the other one is gone, and says why', async () => {
      const { backend, find, choose, notice, tabs, roman } = await twoProjects();
      const [editor, documents] = [find('sc-editor'), find('sc-documents')];
      vi.spyOn(backend.projects, 'reopen').mockRejectedValueOnce(new BackendError({ code: 'projectMissing' }));
      await choose(roman.id);
      expect(notice()).toBe(`${texts.reopenFailed('Roman')} ${errorText(new BackendError({ code: 'projectMissing' }))}`);
      expect([find('sc-editor'), find('sc-documents')]).toEqual([editor, documents]);
      expect(tabs()).toEqual(['Notes/Personnages.md']);
      expect(find('sc-projects')).toBeNull();
    });

    it('has the live documents of one project at a time', async () => {
      const { find, choose, roman } = await twoProjects();
      const { store } = find<HTMLScEditorElement>('sc-editor')!;
      const close = vi.spyOn(store, 'close');
      await choose(roman.id);
      expect(close).toHaveBeenCalledOnce();
      expect(find<HTMLScEditorElement>('sc-editor')!.store).not.toBe(store);
    });

    it('stays when the user gives up in the dialog of the system, and only closes for the folder that is open', async () => {
      const { backend, find, choose, click, name } = await twoProjects();
      const editor = find('sc-editor');
      backend.controls.cancelNextDialog();
      await choose('open');
      expect(find('sc-projects')).not.toBeNull();
      vi.spyOn(backend.projects, 'open').mockImplementation(async () => (await backend.projects.recent())[0]);
      await click(find('#sc-projects-open')!);
      expect(find('sc-projects')).toBeNull();
      expect(find('sc-editor')).toBe(editor);
      expect(name()).toBe('Le dernier train');
    });

    it('does not listen to the zones of the project that was left', async () => {
      const { root, find, choose, settle, roman } = await twoProjects();
      const documents = find('sc-documents')!;
      const editor = find('sc-editor')!;
      await choose(roman.id);
      documents.dispatchEvent(new CustomEvent('scError', { detail: { reason: new BackendError({ code: 'diskFailed', detail: 'x' }) } }));
      editor.dispatchEvent(new CustomEvent('scCurrentDocument', { detail: 'Notes.md' }));
      await settle();
      expect(root.querySelector<HTMLElement>('ds-alert')!.hidden).toBe(true);
      expect(find<HTMLScDocumentsElement>('sc-documents')!.current).toBeUndefined();
    });
  });
});
