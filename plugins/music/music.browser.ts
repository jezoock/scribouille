import { beforeEach, describe, expect, it } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { createSimulation } from '../../src/backend/simulation/simulation';
import { fr as texts } from '../../src/i18n/fr';
import { problems } from '../../test/accessibility';
import { officialLoader, officialPlugins } from '../../test/plugins/official';
import { fr } from './fr';
import manifest from './plugin.json';

// The plugin, as `npm run build` made it, in the whole window. Its player is the one of the web without the shell: its files are those of
// the test.

const find = <T extends Element = HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`No element matches ${selector}`);
  return element;
};
const line = (label: string) => find<HTMLButtonElement>(`mp-mini button[aria-label="${label}"]`);
const visible = (selector: string) => document.querySelector<HTMLElement>(selector)?.checkVisibility() ?? false;
const content = () => find('.km-editor__content');
const player = () => find<HTMLMplay3rAppElement>('mplay3r-app');
const state = () => player().getState();
const shortcut = (key: string) => userEvent.keyboard(`{Control>}{Shift>}${key}{/Shift}{/Control}`);
const inText = () => expect.poll(() => document.activeElement === content()).toBe(true);
const status = (expected: string) => expect.poll(async () => (await state()).status).toBe(expected);
const notice = () => (visible('ds-alert') ? find('ds-alert p').textContent : undefined);
const color = (selector: string, property: 'color' | 'backgroundColor') => getComputedStyle(find(selector))[property];

/** Some seconds of silence. */
const wav = (seconds = 30) => {
  const rate = 8000;
  const size = rate * seconds;
  const view = new DataView(new ArrayBuffer(44 + size));
  const text = (offset: number, value: string) => [...value].forEach((letter, index) => view.setUint8(offset + index, letter.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + size, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, 'data');
  view.setUint32(40, size, true);
  new Uint8Array(view.buffer, 44).fill(128);
  return new File([view], 'silence.wav', { type: 'audio/wav' });
};
const silence = () => URL.createObjectURL(wav());

const first = 'Chapitres/01 - Le départ.md';

/** The application with this plugin and its first document, the keyboard in the text, and two tracks. */
const mount = async () => {
  const app = document.createElement('sc-app');
  const backend = createSimulation();
  backend.controls.setPlugins(await officialPlugins('music'));
  Object.assign(app, { backend, pluginLoader: officialLoader });
  localStorage.setItem('sc-expanded:project-1', '["Chapitres"]');
  localStorage.setItem('sc-tabs:project-1', JSON.stringify({ paths: [first], front: first }));
  document.body.replaceChildren(app);
  await customElements.whenDefined('sc-app');
  await app.componentOnReady();
  // The player never holds the window back.
  expect(document.querySelector('mplay3r-app')).toBeNull();
  await expect.poll(() => document.querySelector('.km-editor__content h1')?.textContent).toBe('Le départ');
  await inText();
  await expect.poll(() => document.querySelector('mplay3r-app .mp-app__shell')).not.toBeNull();
  await player().addTracks([
    { src: silence(), title: 'Pluie', artist: 'Ambiances' },
    { src: silence(), title: 'Vent' },
  ]);
};

/** Opens the settings of the application on the section of the plugin. */
const openSettings = async () => {
  await userEvent.click(find('[data-settings]'));
  await userEvent.click(find('#sc-settings-tab-music--sound'));
  await expect.poll(() => visible('music-settings .mp-equalizer__grid')).toBe(true);
};
/** Goes on with Tab until this has the keyboard, as a user without a mouse. */
const tabTo = async (selector: string) => {
  for (let count = 0; count < 20 && !document.activeElement?.matches(selector); count++) await userEvent.keyboard('{Tab}');
  expect(document.activeElement?.matches(selector)).toBe(true);
};

const names = () => find('mp-mini .mp-mini__name').title;

/** Closes the project from the chooser. */
const closeProject = async () => {
  await userEvent.keyboard('{Control>}{Shift>}O{/Shift}{/Control}');
  await userEvent.click(page.getByRole('option', { name: texts.closeProject }));
};

describe('the music', () => {
  beforeEach(mount);

  it('has its name on its panel, on the button that opens it and on its line', async () => {
    const button = find('[data-panel="right"]');
    expect(button.getAttribute('aria-label')).toBe('Musique');
    await userEvent.click(button);
    await expect.poll(() => visible('mplay3r-app')).toBe(true);
    expect(find('.sc-app__side.--right').getAttribute('aria-label')).toBe('Musique');
    expect(document.querySelectorAll('.sc-app__side.--right [role="tab"]')).toHaveLength(0);
    expect(find('.sc-app__bar [role="group"]:has(mp-mini)').getAttribute('aria-label')).toBe('Musique');
  });

  it('plays from the line of the bar, in French, and leaves the keyboard in the text', async () => {
    expect(visible('mplay3r-app')).toBe(false);
    expect(find('mp-mini').getAttribute('aria-label')).toBe(fr.line.player);
    await expect.poll(names).toBe('Pluie — Ambiances');
    await userEvent.click(line(fr.line.play));
    await status('playing');
    await userEvent.click(line(fr.line.next));
    await expect.poll(names).toBe('Vent');
    await userEvent.click(line(fr.line.previous));
    await expect.poll(names).toBe('Pluie — Ambiances');
    await status('playing');
    await expect.poll(() => document.querySelector(`mp-mini button[aria-label="${fr.line.pause}"]`)).not.toBeNull();
    await userEvent.click(line(fr.line.pause));
    await status('paused');
    await inText();
  });

  it('never gets a key typed in the text, and never moves the text with its own', async () => {
    await player().playTrack(0);
    await status('playing');
    const before = await state();
    await userEvent.keyboard('{Home} zxcvbsrm{ArrowUp}{ArrowDown}{ArrowLeft}{ArrowRight}');
    expect(content().textContent).toContain(' zxcvbsrm');
    const { status: playing, currentTrack, volume, muted, shuffle, repeat } = await state();
    expect([playing, currentTrack?.id, volume, muted, shuffle, repeat]).toEqual(['playing', before.currentTrack?.id, before.volume, before.muted, before.shuffle, before.repeat]);

    await shortcut('M');
    await expect.poll(() => visible('mplay3r-app')).toBe(true);
    const text = content().textContent;
    const scroll = find('.sc-app__page').scrollTop;
    find('mplay3r-app .mp-header__settings').focus();
    await userEvent.keyboard('m{ArrowDown}b');
    await expect.poll(async () => (await state()).currentTrack?.title).toBe('Vent');
    expect((await state()).volume).toBeCloseTo(before.volume - 0.05);
    expect([content().textContent, find('.sc-app__page').scrollTop]).toEqual([text, scroll]);
  });

  it('goes on in the focus mode, with a folded panel, without a project and in another one', async () => {
    await userEvent.click(line(fr.line.play));
    await status('playing');
    const element = player();
    /** It plays, on the same player, and its position advances. */
    const goesOn = async () => {
      expect(player()).toBe(element);
      const { currentTime } = await state();
      await expect.poll(async () => (await state()).currentTime).toBeGreaterThan(currentTime);
      expect((await state()).status).toBe('playing');
    };
    await shortcut('M');
    await shortcut('M');
    await goesOn();
    await shortcut('F');
    await expect.poll(() => visible('mp-mini')).toBe(false);
    await goesOn();
    await player().next();
    await shortcut('F');
    // The line comes back with what plays.
    await expect.poll(() => visible(`mp-mini button[aria-label="${fr.line.pause}"]`)).toBe(true);
    expect(names()).toBe('Vent');
    await closeProject();
    await expect.poll(() => visible('sc-welcome')).toBe(true);
    await goesOn();
    expect(names()).toBe('Vent');
    await userEvent.click(find('.sc-welcome__project'));
    await expect.poll(() => visible('.sc-app__workspace')).toBe(true);
    await goesOn();
  });

  it('says that a track cannot be played, in the window or in its panel, without taking the keyboard', async () => {
    await player().addTracks([{ src: 'data:audio/wav;base64,AAAA', title: 'Cassé' }]);
    await player().playTrack(2);
    await expect.poll(notice).toMatch(/^Le morceau n’a pas pu être lu/);
    await inText();
    await userEvent.click(line(fr.line.previous));
    await expect.poll(notice).toBeUndefined();

    // In the focus mode too, and the user closes it.
    await shortcut('F');
    await player().playTrack(2);
    await expect.poll(notice).toMatch(fr.trackFailed(''));
    await userEvent.click(find(`button[aria-label="${texts.dismiss}"]`));
    await expect.poll(notice).toBeUndefined();
    await shortcut('F');

    await shortcut('M');
    await player().playTrack(2);
    await expect.poll(() => visible('mplay3r-app .ds-toaster.--shown')).toBe(true);
    expect(notice()).toBeUndefined();
  });

  it('takes the colors of the application, and its button opens the settings of the application on the sound', async () => {
    await shortcut('M');
    await player().playTrack(0);
    const ink = () => [color('.mp-transport__title', 'color'), color('mp-mini', 'color')];
    await expect.poll(ink).toEqual(['rgb(43, 39, 33)', 'rgb(43, 39, 33)']);
    await commands.emulateColorScheme('dark');
    await expect.poll(ink).toEqual(['rgb(228, 221, 207)', 'rgb(228, 221, 207)']);

    const settings = () => find('mplay3r-app .mp-header__settings');
    await userEvent.click(settings());
    await expect.poll(() => visible('music-settings mp-equalizer')).toBe(true);
    expect(find('sc-settings [role="tab"][aria-selected="true"]').textContent).toBe('Son');
    expect([...document.querySelectorAll('dialog')].map(dialog => dialog.closest('sc-settings') !== null)).toEqual([true]);
    expect(color('sc-settings dialog', 'backgroundColor')).toBe('rgb(29, 27, 24)');
    // The keyboard of the window is out of reach.
    await shortcut('F');
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('sc-settings')).toBeNull();
    expect(visible('header')).toBe(true);
    await expect.poll(() => document.activeElement?.closest('.mp-header__settings')).toBeTruthy();
  });

  it('takes the files dropped on it, and lets the documents move in the tree', async () => {
    await shortcut('M');
    const files = new DataTransfer();
    files.items.add(wav());
    const drag = (type: string, target: Element) => target.dispatchEvent(new DragEvent(type, { dataTransfer: files, bubbles: true, cancelable: true }));
    drag('dragenter', player());
    drag('dragover', player());
    drag('drop', player());
    await expect.poll(async () => (await state()).tracks.length).toBe(3);

    const node = (path: string) => `.ds-tree__item[data-key="${path}"]`;
    await commands.dragOnto(`${node(first)} .ds-tree__label`, `${node('Notes')} .ds-tree__label`);
    await expect.poll(() => [...document.querySelectorAll<HTMLElement>('[role="tab"][title]')].map(tab => tab.title)).toEqual(['Notes/01 - Le départ.md']);
    expect([(await state()).tracks.length, document.querySelector('.mp-app__drop-overlay')]).toEqual([3, null]);

    // And over the player, a document does nothing.
    await commands.dragOnto(`${node('Chapitres')} > .ds-tree__row .ds-tree__label`, 'mplay3r-app .mp-transport__title');
    expect((await state()).tracks.length).toBe(3);
    expect(document.querySelector(node('Chapitres'))).not.toBeNull();
  });

  it.each([
    [240, 1280],
    [320, 1280],
    [480, 1600],
  ])('fits in a panel of %i pixels, and its line in a window of %i', async (width, viewport) => {
    await page.viewport(viewport, 800);
    await player().addTracks([{ src: silence(), title: 'Un titre vraiment très long, enregistré en public, version remasterisée, avec le prélude et l’épilogue' }]);
    const before = line(fr.line.next).getBoundingClientRect().left;
    await player().playTrack(2);
    await expect.poll(names).toMatch(/^Un titre/);
    expect(line(fr.line.next).getBoundingClientRect().left).toBe(before);
    await shortcut('M');
    await expect.poll(() => visible('mplay3r-app')).toBe(true);
    find('sc-splitter.--right').focus();
    await userEvent.keyboard(width === 480 ? '{End}' : '{Home}');
    if (width === 320) await userEvent.keyboard('{ArrowLeft}'.repeat(5));
    const side = find('.sc-app__side.--right');
    await expect.poll(() => side.getBoundingClientRect().width).toBe(width);
    expect(side.scrollWidth).toBeLessThanOrEqual(side.clientWidth);
  });

  it('has its settings: they change the player, and show what it has', async () => {
    await openSettings();
    const before = (await state()).volume;
    await tabTo('#music-settings-volume');
    await userEvent.keyboard('{ArrowLeft}');
    await expect.poll(async () => (await state()).volume).toBeCloseTo(before - 0.01);
    await tabTo('#music-settings-speed');
    await userEvent.keyboard('{ArrowRight}');
    await expect.poll(async () => (await state()).playbackRate).toBeCloseTo(1.05);
    await tabTo('[name="music-settings-time"]');
    await userEvent.keyboard('{ArrowRight}');
    await expect.poll(async () => (await state()).showRemaining).toBe(true);
    await expect.poll(() => find<HTMLInputElement>('[name="music-settings-time"][value="remaining"]').checked).toBe(true);
    await tabTo('music-settings .mp-equalizer__grid input');
    await userEvent.keyboard('{ArrowUp}');
    await expect.poll(async () => (await state()).equalizer.preamp).toBeGreaterThan(0);

    // The other way.
    await player().setVolume(0.3);
    await player().setPlaybackRate(1.5);
    await player().setEqBand(0, 6);
    await expect.poll(() => ['volume', 'speed'].map(name => find<HTMLInputElement>(`#music-settings-${name}`).value)).toEqual(['30', '1.5']);
    await expect.poll(() => [...document.querySelectorAll<HTMLInputElement>('music-settings .mp-equalizer__grid input')].map(input => Number(input.value))[1]).toBe(6);
    await player().toggleMute();
    await expect.poll(() => find<HTMLInputElement>('#music-settings-volume').value).toBe('0');
  });

  it.each([
    [1280, 800],
    [720, 480],
    [360, 640],
  ])('has settings that fit in a window of %i by %i pixels', async (width, height) => {
    await page.viewport(width, height);
    await openSettings();
    const dialog = find('sc-settings dialog');
    const panel = find('.sc-settings__panel:not([hidden])');
    for (const element of [dialog, panel, ...panel.querySelectorAll('.mp-equalizer, .mp-equalizer__grid')]) {
      expect(element.scrollWidth, element.className).toBeLessThanOrEqual(element.clientWidth);
    }
  });

  it('has its keys in the settings, those of the manifest, and they do what is said once the keyboard is in its panel', async () => {
    const [{ shortcuts }] = manifest.panels;
    /** Presses the key of this name in the manifest, on a button of the player. */
    const run = async (id: string, on = 'mplay3r-app .mp-header__settings') => {
      find(on).focus();
      const { keys } = shortcuts.find(shortcut => shortcut.id === id)!;
      await userEvent.keyboard(keys === 'Space' ? ' ' : keys.length > 1 ? `{${keys}}` : keys);
      pressed.add(id);
    };
    const pressed = new Set<string>();
    const value = async <Name extends keyof Awaited<ReturnType<typeof state>>>(name: Name) => (await state())[name];
    const title = (expected: string) => expect.poll(async () => (await state()).currentTrack?.title).toBe(expected);
    await shortcut('M');
    await expect.poll(() => visible('mplay3r-app')).toBe(true);
    const before = await state();
    await run('mute');
    await expect.poll(() => value('muted')).toBe(!before.muted);
    await run('mute');
    await run('down');
    await expect.poll(() => value('volume')).toBeCloseTo(before.volume - 0.05);
    await run('up');
    await expect.poll(() => value('volume')).toBeCloseTo(before.volume);
    await run('shuffle');
    await expect.poll(() => value('shuffle')).toBe(!before.shuffle);
    if (await value('shuffle')) await run('shuffle');
    await run('repeat');
    await expect.poll(() => value('repeat')).not.toBe(before.repeat);
    await run('play');
    await status('playing');
    await run('next');
    await title('Vent');
    await run('previous');
    await title('Pluie');
    await status('playing');
    await run('toggle-c');
    await status('paused');
    await run('forward');
    await expect.poll(() => value('currentTime')).toBeGreaterThanOrEqual(5);
    await run('back');
    await expect.poll(() => value('currentTime')).toBeLessThan(5);
    await run('stop');
    await status('stopped');
    // On what is not a button.
    find('mplay3r-app .mp-app__shell').tabIndex = -1;
    await run('toggle', 'mplay3r-app .mp-app__shell');
    await status('playing');
    expect([...pressed].sort()).toEqual(shortcuts.map(({ id }) => id).sort());

    await userEvent.click(find('[data-settings]'));
    await userEvent.click(find('#sc-settings-tab-shortcuts'));
    const group = [...document.querySelectorAll('.sc-settings__section:has(.sc-settings__shortcuts)')].at(-1)!;
    expect(group.querySelector('h3')!.textContent).toBe('Musique');
    expect([...group.querySelectorAll('dt')].map(({ textContent }) => textContent)).toEqual([...new Set(shortcuts.map(({ label }) => label))]);
  });

  it('goes from button to button in its panel, hidden at the start', async () => {
    // A tooltip drawn in a hidden panel takes the place of its button, then loses the keyboard: a defect of dot-stash 0.6.0.
    await page.viewport(720, 800);
    await userEvent.click(find('[data-panel="right"]'));
    const side = find('.sc-app__side.--right');
    await expect.poll(() => document.activeElement === side).toBe(true);
    for (let count = 0; count < 12; count++) {
      await userEvent.keyboard('{Tab}');
      expect(side.contains(document.activeElement)).toBe(true);
      expect(document.activeElement!.matches('.ds-tooltip')).toBe(false);
    }
  });

  describe.each([1280, 720])('keeps the rules of accessibility in a window of %i pixels', width => {
    const known = {
      // The player says in other words what its short labels are ("EQ", "Toggle equalizer").
      'label-content-name-mismatch': 'mplay3r-app *',
      // dot-stash 0.6.0 puts what it reads out in the list itself.
      'aria-required-children': '.mp-playlist__list',
    };

    it.each<[string, () => Promise<unknown>]>([
      ['its line', async () => player().playTrack(0)],
      ['its panel', async () => shortcut('M')],
      ['its settings', () => openSettings()],
      [
        'its message',
        async () => {
          await player().addTracks([{ src: 'data:audio/wav;base64,AAAA', title: 'Cassé' }]);
          await player().playTrack(2);
          await expect.poll(notice).toBeTruthy();
        },
      ],
    ])('%s', async (_name, reach) => {
      await page.viewport(width, 800);
      await reach();
      await commands.restMouse();
      expect(await problems('light', known)).toEqual([]);
      expect(await problems('dark', known)).toEqual([]);
    });
  });
});
