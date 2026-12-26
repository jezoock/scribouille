import { join } from 'node:path';
import { describe, expect } from 'vitest';
import { fr } from '../../src/i18n/fr';
import { scenario, type Application } from './computer';
import { until } from './webdriver';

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

const button = (label: string) => `mp-mini button[aria-label="${label}"]:not(:disabled)`;

describe('the music', () => {
  scenario(
    'is added from a file, played, and found again after a restart',
    async computer => {
      const sound = join(computer.home, 'Musique', 'Pluie.wav');
      await computer.write(sound, makeSound());
      const app = await computer.start();
      await app.click(button(fr.player.play));
      await app.choosePath('Open', sound);
      await until('the track', async () => (await player(app)).titles.length);
      if ((await player(app)).status !== 'playing') await app.click(button(fr.player.play));
      await plays(app);
      await app.click(button(fr.player.pause));
      await until('the pause', async () => (await player(app)).status === 'paused');
      await app.close();

      const again = await computer.start();
      await again.sees('mp-mini', 'Pluie');
      expect((await player(again)).titles).toEqual(['Pluie']);
      await again.click(button(fr.player.play));
      await plays(again);
      await again.close();
    },
    { onLinuxOnly: true },
  );
});
