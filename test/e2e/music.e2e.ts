import { dirname, join } from 'node:path';
import { describe, expect } from 'vitest';
import { fr as music } from '../../plugins/music/fr';
import { fr } from '../../src/i18n/fr';
import { installOfficial } from '../plugins/tools';
import { scenario, type Application, type Computer } from './computer';
import { until } from './webdriver';

declare global {
  interface Window {
    __TAURI_INTERNALS__: { invoke(command: string, parameters?: unknown): Promise<unknown> };
  }
}

/** Eight seconds of a low note, 8,000 samples of 8 bits a second. */
const makeSound = () => {
  const rate = 8000;
  const samples = Uint8Array.from({ length: rate * 8 }, (_, index) => 128 + Math.round(20 * Math.sin(index / 6)));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]);
};

/** What the player has on the disk, in the folder of the settings. */
const saved = (computer: Computer) => {
  const [state, chosen] = ['state.json', 'authorized-paths.json'].map(file => join(dirname(computer.settingsFile), 'mplay3r', file));
  return { state, chosen };
};

/** A track in `state.json`, as the player writes it. The player looks for its file again at each start. */
const savedTrack = (path: string) => ({ title: 'Pluie', format: 'WAV', filePath: path });

const player = (app: Application) =>
  app.run(async () => {
    const { status, currentTime, tracks } = await document.querySelector('mplay3r-app')!.getState();
    return { status, currentTime, titles: tracks.map(({ title }) => title) };
  });

const plays = async (app: Application) => {
  await until('the music that plays', async () => {
    const { status, currentTime } = await player(app);
    return status === 'playing' && currentTime > 0.2;
  });
};

/** Nothing of the plugin is in the page. */
const isGone = (app: Application) => app.until('a page without the player', () => !document.querySelector('mp-mini, mplay3r-app, .sc-app__line, [data-panel="right"], .--right'));

const ask = (app: Application, command: string) =>
  app.run(
    name =>
      window.__TAURI_INTERNALS__.invoke(`plugin:mplay3r|${name}`).then(
        () => 'answered',
        reason => reason as unknown,
      ),
    command,
  );

const button = (label: string) => `mp-mini button[aria-label="${label}"]:not(:disabled)`;

describe('the music', () => {
  scenario(
    'is added from a file, played, and found again after a restart',
    async computer => {
      const sound = join(computer.home, 'Musique', 'Pluie.wav');
      await computer.write(sound, makeSound());
      await installOfficial(computer.pluginsFolder, 'music');
      const app = await computer.start();
      await app.click(button(music.line.play));
      await app.choosePath('Open', sound);
      await until('the track', async () => (await player(app)).titles.length);
      if ((await player(app)).status !== 'playing') await app.click(button(music.line.play));
      await plays(app);
      await app.click(button(music.line.pause));
      await until('the pause', async () => (await player(app)).status === 'paused');
      await app.close();
      // The next scenario starts from there.
      expect(JSON.parse(await computer.read(saved(computer).state))).toMatchObject({ savedTracks: [savedTrack(sound)] });
      expect(JSON.parse(await computer.read(saved(computer).chosen))).toEqual({ paths: [sound] });

      const again = await computer.start();
      await again.sees('mp-mini', 'Pluie');
      expect((await player(again)).titles).toEqual(['Pluie']);
      await again.click(button(music.line.play));
      await plays(again);
      await again.close();
    },
    { onLinuxOnly: true },
  );

  scenario('that the player has already plays from the bar, is found again, and goes with its plugin turned off', async computer => {
    const sound = join(computer.home, 'Musique', 'Pluie.wav');
    await computer.write(sound, makeSound());
    await computer.write(saved(computer).state, JSON.stringify({ savedTracks: [{ id: 'pluie', src: '', ...savedTrack(sound) }] }));
    await computer.write(saved(computer).chosen, JSON.stringify({ paths: [sound] }));
    await installOfficial(computer.pluginsFolder, 'music');
    const app = await computer.start();
    await app.sees('mp-mini', 'Pluie');
    await app.click(button(music.line.play));
    await plays(app);
    await app.click(button(music.line.pause));
    await until('the pause', async () => (await player(app)).status === 'paused');
    await app.close();

    const again = await computer.start();
    await again.sees('mp-mini', 'Pluie');
    expect((await player(again)).titles).toEqual(['Pluie']);
    expect(await ask(again, 'load_persisted_state')).toBe('answered');

    await again.click('[data-settings]');
    await again.click('#sc-settings-tab-plugins');
    await again.reloads(() => again.click('sc-settings-plugins [data-plugin="music"] [role="switch"]'));
    await again.sees('.sc-settings-plugins__news', fr.settings.plugins.wasTurned('Musique', false));
    await isGone(again);
    expect(await ask(again, 'load_persisted_state')).toEqual({ code: 'asleep', need: 'music' });
    await again.close();

    // Nor at the next start. What the player had waits for it.
    const without = await computer.start();
    await isGone(without);
    expect(await ask(without, 'pick_audio_files')).toEqual({ code: 'asleep', need: 'music' });
    await without.close();
    expect(JSON.parse(await computer.read(saved(computer).state))).toMatchObject({ savedTracks: [savedTrack(sound)] });
  });
});
