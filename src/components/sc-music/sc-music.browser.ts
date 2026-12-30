import { beforeEach, describe, expect, it } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import type { Simulation } from '../../backend/simulation/simulation';
import { fr as texts } from '../../i18n/fr';

// The player of the page, which is the one of the web without the shell: its files are those of the test.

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

/** The application with its first document, the keyboard in the text, and two tracks. */
const mount = async () => {
  const app = document.createElement('sc-app');
  localStorage.setItem('sc-expanded:p1', '["Chapitres"]');
  document.body.replaceChildren(app);
  await customElements.whenDefined('sc-app');
  await app.componentOnReady();
  // The player never holds the window back.
  expect(document.querySelector('mplay3r-app')).toBeNull();
  await expect.poll(() => document.querySelector(`.ds-tree__item[data-key="Chapitres"]`)).not.toBeNull();
  if (!document.querySelector(`.ds-tree__item[data-key="${first}"]`)) await userEvent.click(find('.ds-tree__item[data-key="Chapitres"] .ds-tree__label'));
  await expect.poll(() => document.querySelector(`.ds-tree__item[data-key="${first}"]`)).not.toBeNull();
  await userEvent.click(find(`.ds-tree__item[data-key="${first}"] .ds-tree__label`));
  await expect.poll(() => document.querySelector('.km-editor__content h1')?.textContent).toBe('Le départ');
  await inText();
  await expect.poll(() => document.querySelector('mplay3r-app .mp-app__shell')).not.toBeNull();
  await player().addTracks([
    { src: silence(), title: 'Pluie', artist: 'Ambiances' },
    { src: silence(), title: 'Vent' },
  ]);
  return app.backend as Simulation;
};

const names = () => find('mp-mini .mp-mini__name').title;

/** Closes the project from the chooser. */
const closeProject = async () => {
  await userEvent.keyboard('{Control>}{Shift>}O{/Shift}{/Control}');
  await userEvent.click(page.getByRole('option', { name: texts.closeProject }));
};

describe('the music', () => {
  beforeEach(mount);

  it('plays from the line of the bar, in French, and leaves the keyboard in the text', async () => {
    expect(visible('mplay3r-app')).toBe(false);
    expect(find('mp-mini').getAttribute('aria-label')).toBe(texts.player.player);
    await expect.poll(names).toBe('Pluie — Ambiances');
    await userEvent.click(line(texts.player.play));
    await status('playing');
    await userEvent.click(line(texts.player.next));
    await expect.poll(names).toBe('Vent');
    await userEvent.click(line(texts.player.previous));
    await expect.poll(names).toBe('Pluie — Ambiances');
    await status('playing');
    await expect.poll(() => document.querySelector(`mp-mini button[aria-label="${texts.player.pause}"]`)).not.toBeNull();
    await userEvent.click(line(texts.player.pause));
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
    await userEvent.click(line(texts.player.play));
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
    await expect.poll(() => visible(`mp-mini button[aria-label="${texts.player.pause}"]`)).toBe(true);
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
    await userEvent.click(line(texts.player.previous));
    await expect.poll(notice).toBeUndefined();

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
    await expect.poll(() => visible('sc-settings-sound mp-equalizer')).toBe(true);
    expect(find('sc-settings [role="tab"][aria-selected="true"]').textContent).toBe(texts.settings.tabs.sound);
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
    const before = line(texts.player.next).getBoundingClientRect().left;
    await player().playTrack(2);
    await expect.poll(names).toMatch(/^Un titre/);
    expect(line(texts.player.next).getBoundingClientRect().left).toBe(before);
    await shortcut('M');
    await expect.poll(() => visible('mplay3r-app')).toBe(true);
    find('sc-splitter.--right').focus();
    await userEvent.keyboard(width === 480 ? '{End}' : '{Home}');
    if (width === 320) await userEvent.keyboard('{ArrowLeft}'.repeat(5));
    const side = find('.sc-app__side.--right');
    await expect.poll(() => side.getBoundingClientRect().width).toBe(width);
    expect(side.scrollWidth).toBeLessThanOrEqual(side.clientWidth);
  });
});
