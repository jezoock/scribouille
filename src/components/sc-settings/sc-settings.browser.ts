import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import type { Simulation } from '../../backend/simulation/simulation';
import { fr } from '../../i18n/fr';
import { documentKeys, playerKeys, screenplayKeys } from './shortcut-list';
import { settingsTabs, type SettingsTab } from './tabs';

const first = 'Chapitres/01 - Le départ.md';

let backend: Simulation;

const query = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const find = <T extends Element = HTMLElement>(selector: string): T => {
  const element = query<T>(selector);
  if (!element) throw new Error(`No element matches ${selector}`);
  return element;
};
const content = () => find('.km-editor__content');
const dialog = () => query<HTMLDialogElement>('sc-settings dialog');
const type = (keys: string) => userEvent.keyboard(keys);
const shortcut = () => type('{Control>},{/Control}');
const hasFocus = (selector: string) => expect.poll(() => document.activeElement?.matches(selector) ?? false).toBe(true);
const textHasFocus = () => expect.poll(() => document.activeElement === content()).toBe(true);
const isOpen = async () => {
  await expect.poll(() => dialog()?.matches(':modal') ?? false).toBe(true);
  await hasFocus('sc-settings [role="tab"][aria-selected="true"]');
};
const isClosed = () => expect.poll(dialog).toBeNull();
const preferences = async () => (await backend.settings.read()).preferences;
const command = async () => (await backend.settings.read()).customCommand;
/** The tab that is shown. */
const current = () => query('sc-settings [role="tab"][aria-selected="true"]')?.id.replace('sc-settings-tab-', '');
/** With the keyboard, from the tabs. */
const go = async (tab: SettingsTab) => {
  for (let count = 0; count < settingsTabs.length && current() !== tab; count++) await type('{ArrowDown}');
  await hasFocus(`#sc-settings-tab-${tab}`);
  expect(find(`#sc-settings-panel-${tab}`).checkVisibility()).toBe(true);
};
const player = () => find<HTMLMplay3rAppElement>('#sc-player');
/** Goes on with Tab until this has the keyboard, as a user without a mouse. */
const tabTo = async (selector: string) => {
  for (let count = 0; count < 20 && !document.activeElement?.matches(selector); count++) await type('{Tab}');
  expect(document.activeElement?.matches(selector)).toBe(true);
};

beforeEach(async () => {
  const app = document.createElement('sc-app');
  // Its project is the first one of the simulation.
  localStorage.setItem('sc-tabs:project-1', JSON.stringify({ paths: [first], front: first }));
  document.body.replaceChildren(app);
  await expect.poll(() => query('.km-editor__content h1')?.textContent).toBe('Le départ');
  backend = app.backend as Simulation;
  await textHasFocus();
});

afterEach(() => page.viewport(1280, 800));

/** Closes the project from the chooser. */
const closeProject = async () => {
  await userEvent.keyboard('{Control>}{Shift>}O{/Shift}{/Control}');
  await userEvent.click(page.getByRole('option', { name: fr.closeProject }));
};

describe('sc-settings', () => {
  it.each([
    ['Escape', () => type('{Escape}')],
    ['the button', () => userEvent.click(find('sc-settings [data-answer="cancel"]'))],
    ['a click beside', () => userEvent.click(find('sc-settings dialog'), { position: { x: -40, y: 20 }, force: true })],
  ])('opens with the shortcut, closes with %s, and gives the text back with its selection', async (_name, close) => {
    await type('{Control>}{Home}{/Control}{Shift>}{ArrowRight}{ArrowRight}{/Shift}');
    expect(getSelection()!.toString()).toBe('Le');
    await shortcut();
    await isOpen();
    await close();
    await isClosed();
    await textHasFocus();
    await expect.poll(() => getSelection()!.toString()).toBe('Le');
    await type('Un');
    expect(find('.km-editor__content h1').textContent).toBe('Un départ');
  });

  it('opens with its button, that the mouse or the keyboard takes', async () => {
    await userEvent.click(find('[data-settings]'));
    await isOpen();
    await type('{Escape}');
    await textHasFocus();
    find('[data-settings]').focus();
    await type('{Enter}');
    await isOpen();
    await type('{Escape}');
    await hasFocus('[data-settings]');
  });

  it('opens in the focus mode, which goes on', async () => {
    await type('{Control>}{Shift>}F{/Shift}{/Control}');
    await expect.poll(() => query('header')).toBeNull();
    await shortcut();
    await isOpen();
    await type('{Escape}');
    await textHasFocus();
    expect(query('header')).toBeNull();
  });

  it('opens without a project', async () => {
    await closeProject();
    await hasFocus('sc-welcome ds-trigger');
    await shortcut();
    await isOpen();
    await type('{Escape}');
    await hasFocus('sc-welcome ds-trigger');
  });

  it('takes the place of the choice of a review, and gives the text back', async () => {
    await type('{Control>}{Shift>}K{/Shift}{/Control}');
    await hasFocus('sc-review-actions *');
    await shortcut();
    await isOpen();
    await expect.poll(() => query('sc-review-actions')).toBeNull();
    await type('{Escape}');
    await textHasFocus();
  });

  it('does everything with the keyboard alone', async () => {
    await shortcut();
    await isOpen();
    await type('{Tab}');
    // The panel, then what is in it.
    await hasFocus('#sc-settings-panel-appearance');
    await type('{Tab}');
    await hasFocus('[name="sc-settings-theme"]:checked');
    await type('{ArrowRight}');
    await expect.poll(() => document.documentElement.classList.contains('km-theme-light')).toBe(true);
    await expect.poll(async () => (await preferences()).theme).toBe('light');
    await userEvent.keyboard('{Shift>}{Tab}{Tab}{/Shift}');
    await hasFocus('#sc-settings-tab-appearance');
    await go('ai');
    await tabTo('[data-program="ollama"]');
    await type('{Enter}');
    await expect.poll(async () => (await preferences()).provider).toBe('ollama');
    await expect.poll(() => find('[data-program="ollama"]').getAttribute('aria-current')).toBe('true');
    await hasFocus('[data-program="ollama"]');

    await tabTo('[data-action="command"]');
    await type('{Enter}');
    await hasFocus('textarea');
    // The comma is one of the text here, and a new line does not send anything.
    await type('--model{Enter}un, deux{Enter}');
    await tabTo('[data-action="program"]');
    backend.controls.cancelNextDialog();
    await type('{Enter}');
    await expect.poll(async () => (await preferences()).provider).toBe('ollama');
    await hasFocus('[data-action="program"]');
    expect(await command()).toBeNull();
    await type('{Enter}');
    await hasFocus('[data-action="command"]');
    expect((await command())?.arguments).toEqual(['--model', 'un, deux']);
    await expect.poll(() => find('[data-program="custom"]').getAttribute('aria-current')).toBe('true');

    // To replace it, from the arguments there are.
    await type('{Enter}');
    await hasFocus('textarea');
    expect(find<HTMLTextAreaElement>('textarea').value).toBe('--model\nun, deux');
    await type('{Escape}');
    await textHasFocus();

    // The panel of the review has it at once.
    await type('{Control>}{Shift>}K{/Shift}{/Control}');
    await expect.poll(() => query('sc-review-actions')?.textContent).toContain(fr.review.with('custom'));
  });

  it('stays there when a selection in the arguments ends beside it', async () => {
    await shortcut();
    await isOpen();
    await go('ai');
    await userEvent.click(find('[data-action="command"]'));
    await hasFocus('textarea');
    await type('--quiet');
    await commands.drag('sc-settings textarea', 560);
    expect(dialog()).not.toBeNull();
    expect(find<HTMLTextAreaElement>('textarea').value).toBe('--quiet');
  });

  it.each([
    [720, 480],
    [360, 240],
  ])('fits in a window of %i by %i pixels, with a long command', async (width, height) => {
    await page.viewport(width, height);
    backend.settings.chooseCommand = async () => null;
    const { read } = backend.settings;
    const long = { program: `/home/moi/${'un-dossier/'.repeat(12)}mon-llm`, arguments: ['--system', 'x'.repeat(200), ' une  phrase '] };
    backend.settings.read = async () => ({ ...(await read()), customCommand: long });
    await shortcut();
    await isOpen();
    await go('ai');
    await expect.poll(() => query('sc-settings-ai dl')?.textContent).toContain(long.program);
    await userEvent.click(find('[data-action="command"]'));
    await hasFocus('textarea');
    const { left, right, top, bottom } = dialog()!.getBoundingClientRect();
    expect([left >= 0, right <= width, top >= 0, bottom <= height]).toEqual([true, true, true, true]);
    expect(dialog()!.scrollWidth).toBeLessThanOrEqual(dialog()!.clientWidth);
    // The spaces are kept.
    expect(find('sc-settings-ai dd:last-child').innerText).toBe(' une  phrase ');
    await userEvent.click(find('sc-settings [data-answer="cancel"]'));
    await isClosed();
  });

  it('goes through its tabs with the arrows, and opens again on the one seen last', async () => {
    await shortcut();
    await isOpen();
    expect(current()).toBe('appearance');
    await type('{End}');
    expect(current()).toBe('shortcuts');
    await type('{ArrowRight}');
    expect(current()).toBe('appearance');
    await type('{ArrowUp}{ArrowLeft}{ArrowLeft}');
    await hasFocus('#sc-settings-tab-data');
    await type('{Home}');
    await go('data');
    await type('{Escape}');
    await textHasFocus();
    await shortcut();
    await isOpen();
    expect(current()).toBe('data');
  });

  it('gives its size and its font to the text at once, and keeps them', async () => {
    const look = () => {
      const { fontSize, fontFamily } = getComputedStyle(find('.km-editor__content p'));
      return [parseFloat(fontSize), fontFamily.split(',').pop()!.trim()];
    };
    expect(look()).toEqual([19, 'serif']);
    await shortcut();
    await isOpen();
    await tabTo('[name="sc-settings-textSize"]');
    await type('{ArrowRight}');
    await tabTo('[name="sc-settings-textFont"]');
    await type('{ArrowRight}{ArrowRight}');
    await expect.poll(look).toEqual([22, 'monospace']);
    await expect.poll(preferences).toEqual({ theme: 'system', textSize: 'large', textFont: 'typewriter', provider: null });
  });

  it('gives the sound to the player, and shows what the player has', async () => {
    await shortcut();
    await isOpen();
    await go('sound');
    await expect.poll(() => query('#sc-settings-volume')).not.toBeNull();
    const before = (await player().getState()).volume;
    await tabTo('#sc-settings-volume');
    await type('{ArrowLeft}');
    await expect.poll(async () => (await player().getState()).volume).toBeCloseTo(before - 0.01);
    await tabTo('#sc-settings-speed');
    await type('{ArrowRight}');
    await expect.poll(async () => (await player().getState()).playbackRate).toBeCloseTo(1.05);
    await tabTo('[name="sc-settings-time"]');
    await type('{ArrowRight}');
    await expect.poll(async () => (await player().getState()).showRemaining).toBe(true);
    await expect.poll(() => find<HTMLInputElement>('[name="sc-settings-time"][value="remaining"]').checked).toBe(true);
    await tabTo('sc-settings-sound .mp-equalizer__grid input');
    await type('{ArrowUp}');
    await expect.poll(async () => (await player().getState()).equalizer.preamp).toBeGreaterThan(0);

    // The other way.
    await player().setVolume(0.3);
    await player().setPlaybackRate(1.5);
    await player().setEqBand(0, 6);
    await expect.poll(() => ['volume', 'speed'].map(name => find<HTMLInputElement>(`#sc-settings-${name}`).value)).toEqual(['30', '1.5']);
    await expect.poll(() => [...document.querySelectorAll<HTMLInputElement>('sc-settings-sound .mp-equalizer__grid input')].map(input => Number(input.value))[1]).toBe(6);
    await player().toggleMute();
    await expect.poll(() => find<HTMLInputElement>('#sc-settings-volume').value).toBe('0');
  });

  it('links the project over itself, and the left panel shows it at once', async () => {
    await shortcut();
    await isOpen();
    await go('data');
    await expect.poll(() => query('sc-settings-data [data-action="link"]')).not.toBeNull();
    await tabTo('[data-action="link"], [data-action="link"] *');
    await type('{Enter}');
    await hasFocus('sc-github-link input');
    await type('moi/roman{Enter}');
    await expect.poll(() => query('sc-github-link')).toBeNull();
    await hasFocus('[data-action="link"], [data-action="link"] *');
    await expect.poll(() => find('sc-settings-data dd').textContent).toBe('moi/roman');
    await expect.poll(() => find('sc-github').textContent).toContain(fr.github.sync);
    expect(find('sc-github').textContent).not.toContain(fr.github.offer);

    // Escape closes the form, and not the settings under it.
    await type('{Enter}');
    await hasFocus('sc-github-link input');
    await type('{Escape}');
    await expect.poll(() => query('sc-github-link')).toBeNull();
    expect(dialog()).not.toBeNull();
    await userEvent.click(dialog()!, { position: { x: -40, y: 20 }, force: true });
    await isClosed();
  });

  it('installs, turns off and removes a plugin with the keyboard, and says so once the page is there again', async () => {
    const plugins = fr.settings.plugins;
    const [name, id] = ['Colonnes', 'columns'];
    backend.controls.setCatalogue([{ id, version: '1.0.0', name, description: 'Des colonnes.', size: 12000, needs: [], refusal: null }]);
    /** The page loads again: the application starts, with the same backend. */
    let loads = 0;
    const reload = () => {
      loads++;
      const app = document.createElement('sc-app');
      Object.assign(app, { backend, reload });
      document.body.replaceChildren(app);
    };
    Object.assign(find('sc-app'), { reload });
    const isDone = async (news: string, count: number) => {
      await expect.poll(() => query('.sc-settings-plugins__news')?.textContent).toBe(news);
      expect(loads).toBe(count);
      await isOpen();
      expect(current()).toBe('plugins');
    };
    const action = (action: string) => `[data-plugin="${id}"] [data-action="${action}"], [data-plugin="${id}"] [data-action="${action}"] *`;
    const states = async () => (await backend.plugins.list()).map(({ state }) => state.kind);

    await type('Un ');
    await shortcut();
    await isOpen();
    await go('plugins');
    await tabTo('[data-action="catalogue"], [data-action="catalogue"] *');
    await type('{Enter}');
    await expect.poll(() => query(action('install'))).not.toBeNull();
    // The button is still there, with the keyboard.
    await tabTo(action('install'));
    await type('{Enter}');
    await isDone(plugins.wasInstalled(name, '1.0.0'), 1);
    expect(new TextDecoder().decode(backend.controls.readFile(first))).toContain('Un ');
    await expect.poll(() => query('.km-editor__content h1')?.textContent).toContain('Un ');

    await tabTo('[role="switch"]');
    await type(' ');
    await isDone(plugins.wasTurned(name, false), 2);
    expect(await states()).toEqual(['off']);

    await tabTo(action('remove'));
    await type('{Enter}');
    await hasFocus('sc-settings-plugins [data-answer="cancel"], sc-settings-plugins [data-answer="cancel"] *');
    // Escape closes the question, and not the settings under it.
    await type('{Escape}');
    await expect.poll(() => query('sc-settings-plugins dialog')).toBeNull();
    await hasFocus(action('remove'));
    expect(dialog()).not.toBeNull();
    await type('{Enter}');
    await tabTo('sc-settings-plugins [data-answer="confirm"], sc-settings-plugins [data-answer="confirm"] *');
    await type('{Enter}');
    await isDone(plugins.wasRemoved(name), 3);
    expect(await states()).toEqual([]);
    await type('{Escape}');
    await textHasFocus();
  });

  it('keeps the keyboard on the button of a change that is refused', async () => {
    const [name, id] = ['Colonnes', 'columns'];
    backend.controls.setCatalogue([{ id, version: '1.0.0', name, description: 'Des colonnes.', size: 12000, needs: [], refusal: null }]);
    await backend.plugins.catalogue();
    await backend.plugins.install(id, '1.0.0');
    await shortcut();
    await isOpen();
    await go('plugins');
    await tabTo('[role="switch"]');
    backend.controls.failNext({ code: 'gitBusy' });
    await type('{Enter}');
    await expect.poll(() => query(`[data-failure="installed-${id}"]`)?.textContent).toContain(fr.settings.plugins.notChanged);
    await hasFocus('[role="switch"]');
    expect(query('[role="switch"]')?.getAttribute('aria-checked')).toBe('true');
    await type('{Escape}');
    await isClosed();
  });

  it.each([
    [1280, 800],
    [720, 480],
    [360, 640],
  ])('has the same place for every tab in a window of %i by %i pixels, and only its panel scrolls', async (width, height) => {
    await page.viewport(width, height);
    await shortcut();
    await isOpen();
    const places: string[] = [];
    for (const tab of settingsTabs) {
      await go(tab);
      if (tab === 'sound') await expect.poll(() => query('sc-settings-sound .mp-equalizer__grid')).not.toBeNull();
      const { left, right, top, bottom } = dialog()!.getBoundingClientRect();
      expect([left >= 0, right <= width, top >= 0, bottom <= height]).toEqual([true, true, true, true]);
      places.push([left, right, top, bottom].join());
      const panel = find(`#sc-settings-panel-${tab}`);
      for (const element of [dialog()!, panel, find('.sc-settings__tabs'), ...panel.querySelectorAll('.mp-equalizer, .mp-equalizer__grid')]) {
        expect(element.scrollWidth, `${tab}: ${element.className}`).toBeLessThanOrEqual(element.clientWidth);
      }
      expect(dialog()!.scrollHeight).toBeLessThanOrEqual(dialog()!.clientHeight);
      panel.scrollTop = panel.scrollHeight;
      const close = find('sc-settings [data-answer="cancel"]').getBoundingClientRect();
      expect(document.elementFromPoint(close.left + close.width / 2, close.top + close.height / 2)?.closest('[data-answer="cancel"]')).toBeTruthy();
    }
    expect(new Set(places).size).toBe(1);
    expect(find('sc-settings [role="tablist"]').getAttribute('aria-orientation')).toBe(width < 640 ? 'horizontal' : 'vertical');
  });
});

/** The keys of the keyboard for a shortcut of the list. */
const press = (chord: string) => {
  const parts = chord.split('-');
  const key = parts.pop()!;
  const names: Record<string, string> = { Mod: 'Control', Alt: 'Alt', Shift: 'Shift' };
  const held = parts.map(part => names[part]);
  return type([...held.map(name => `{${name}>}`), key === 'Space' ? ' ' : key.length > 1 ? `{${key}}` : key, ...held.reverse().map(name => `{/${name}}`)].join(''));
};

// Those of the libraries, as the settings list them. Those of the application have tests where they are.
describe('the shortcuts of the list', () => {
  const selectLine = () => type('{Home}{Shift>}{End}{/Shift}');

  it('undoes, does again and selects everything', async () => {
    await type('{Control>}{Home}{/Control}Un ');
    const typed = content().textContent;
    await press('Mod-z');
    await expect.poll(() => content().textContent).not.toBe(typed);
    await press('Mod-Shift-z');
    await expect.poll(() => content().textContent).toBe(typed);
    await press('Mod-z');
    await press('Mod-y');
    await expect.poll(() => content().textContent).toBe(typed);
    await press('Mod-a');
    expect(getSelection()!.toString().length).toBeGreaterThan(100);
  });

  it.each<[keyof typeof documentKeys, string]>([
    ['bold', 'strong'],
    ['italic', 'em'],
    ['strike', 's, del'],
    ['code', 'code'],
    ['heading-2', 'h2'],
    ['heading-3', 'h3'],
    ['bullet-list', 'ul'],
    ['ordered-list', 'ol'],
    ['blockquote', 'blockquote'],
    ['code-block', 'pre'],
    ['hard-break', 'br:not(.ProseMirror-trailingBreak)'],
  ])('formats a document: %s', async (name, selector) => {
    await type('{Control>}{Home}{/Control}{End}{Enter}Mot');
    if (name !== 'hard-break') await selectLine();
    const count = () => content().querySelectorAll(selector).length;
    const before = count();
    await press(documentKeys[name][0]);
    await expect.poll(count).toBeGreaterThan(before);
  });

  it('formats a document: paragraph, links, tasks and levels of a list', async () => {
    const has = (selector: string, expected: boolean) => expect.poll(() => content().querySelector(selector) !== null).toBe(expected);
    await type('{Control>}{Home}{/Control}');
    await press(documentKeys.paragraph[0]);
    await has('h1', false);
    await press(documentKeys['heading-1'][0]);
    await has('h1', true);
    await type('{Control>}{End}{/Control}{Enter}');
    await press(documentKeys['task-list-item'][0]);
    await has('input[type="checkbox"]', true);
    await type('Un');
    await press(documentKeys['toggle-task'][0]);
    await has('input[type="checkbox"]:checked', true);
    await type('{Enter}Deux');
    await press(documentKeys['sink-list-item'][0]);
    await has('li li', true);
    await press(documentKeys['lift-list-item'][0]);
    await has('li li', false);
    await selectLine();
    await press(documentKeys.link[0]);
    // The library asks for the address.
    await expect.poll(() => document.activeElement?.matches('input')).toBe(true);
    await type('https://exemple.fr{Enter}');
    await has('a', true);
    await textHasFocus();
    await press(documentKeys.unlink[0]);
    await has('a', false);
  });

  it('formats a screenplay', async () => {
    const path = 'Scénario/La gare.fountain';
    localStorage.setItem('sc-tabs:project-1', JSON.stringify({ paths: [path], front: path }));
    document.body.replaceChildren(document.createElement('sc-app'));
    await expect.poll(() => query('.km-screenplay__scene-heading')).not.toBeNull();
    await textHasFocus();
    await type('{Control>}{End}{/Control}{Enter}Mot');
    const line = () => {
      const { anchorNode } = getSelection()!;
      return (anchorNode instanceof Element ? anchorNode : anchorNode!.parentElement)!.closest('p')!;
    };
    for (const name of ['action', 'scene-heading', 'character', 'dialogue', 'parenthetical', 'transition'] as const) {
      await press(screenplayKeys[name][0]);
      await expect.poll(() => line().className).toContain(`km-screenplay__${name}`);
    }
    await press(screenplayKeys.action[0]);
    await selectLine();
    for (const [name, tag] of [
      ['bold', 'strong'],
      ['italic', 'em'],
      ['underline', 'u'],
    ] as const) {
      await press(screenplayKeys[name][0]);
      await expect.poll(() => line().querySelector(tag)).not.toBeNull();
    }
    await type('{End}');
    await press(screenplayKeys['hard-break'][0]);
    await expect.poll(() => line().querySelector('br:not(.ProseMirror-trailingBreak)')).not.toBeNull();
  });

  it('drives the player, once the keyboard is in its panel', async () => {
    await type('{Control>}{Shift>}M{/Shift}{/Control}');
    await expect.poll(() => find('#sc-player').checkVisibility()).toBe(true);
    const element = player();
    const run = async (name: keyof typeof playerKeys, index = 0) => {
      find('#sc-player .mp-header__settings').focus();
      await press(playerKeys[name][index]);
    };
    const before = await element.getState();
    await run('mute');
    await expect.poll(async () => (await element.getState()).muted).toBe(!before.muted);
    await run('mute');
    await run('volume', 0);
    await expect.poll(async () => (await element.getState()).volume).toBeCloseTo(before.volume - 0.05);
    await run('volume', 1);
    await expect.poll(async () => (await element.getState()).volume).toBeCloseTo(before.volume);
    await run('shuffle');
    await expect.poll(async () => (await element.getState()).shuffle).toBe(!before.shuffle);
    await run('repeat');
    await expect.poll(async () => (await element.getState()).repeat).not.toBe(before.repeat);

    const silence = () => {
      const bytes = new Uint8Array(44 + 8000 * 30).fill(128);
      const view = new DataView(bytes.buffer);
      const words: [number, string | number, number?][] = [
        [0, 'RIFF'],
        [4, bytes.length - 8, 4],
        [8, 'WAVEfmt '],
        [16, 16, 4],
        [20, 1, 2],
        [22, 1, 2],
        [24, 8000, 4],
        [28, 8000, 4],
        [32, 1, 2],
        [34, 8, 2],
        [36, 'data'],
        [40, 240000, 4],
      ];
      for (const [at, value, size] of words) {
        if (typeof value === 'string') bytes.set(new TextEncoder().encode(value), at);
        else if (size === 4) view.setUint32(at, value, true);
        else view.setUint16(at, value, true);
      }
      return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
    };
    if ((await element.getState()).shuffle) await element.toggleShuffle();
    await element.addTracks(['Pluie', 'Vent'].map(title => ({ src: silence(), title })));
    const status = (expected: string) => expect.poll(async () => (await element.getState()).status).toBe(expected);
    const title = (expected: string) => expect.poll(async () => (await element.getState()).currentTrack?.title).toBe(expected);
    await run('play');
    await status('playing');
    await run('next');
    await title('Vent');
    await run('previous');
    await title('Pluie');
    await status('playing');
    await run('toggle', 1);
    await status('paused');
    await run('seek', 1);
    await expect.poll(async () => (await element.getState()).currentTime).toBeGreaterThanOrEqual(5);
    await run('seek', 0);
    await expect.poll(async () => (await element.getState()).currentTime).toBeLessThan(5);
    await run('stop');
    await status('stopped');
    // Space, on what is not a button.
    const list = find('#sc-player .mp-app__shell');
    list.tabIndex = -1;
    list.focus();
    await press(playerKeys.toggle[0]);
    await status('playing');
  });
});
