// Takes the images of the site again (site/images/), from the real page of the application with its simulated shell and the project
// of novel.mjs: `npm run build && npm run screenshots:site`. The CI does not run it: commit what it writes.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';
import { files, saltCleaned, tracks } from './novel.mjs';
import { serve } from './serve.mjs';

const root = join(import.meta.dirname, '..');
const images = join(import.meta.dirname, 'images');
const cabin = 'Chapitres/01 - La cabane.md';
const visit = 'Chapitres/03 - La visite.md';
const salt = 'Chapitres/02 - Le sel gris.md';

// The simulation of the page, with controls that the build does not give.
const bundle = await build({
  root,
  configFile: false,
  logLevel: 'error',
  build: { write: false, minify: false, lib: { entry: join(root, 'src/backend/simulation/simulation.ts'), formats: ['es'], fileName: 'simulation' } },
});
const simulation = bundle[0].output[0].code;

const app = await serve(join(root, 'www'));
const plugins = JSON.parse(await readFile(join(root, 'plugins/dist/list.json'), 'utf8'));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });

/** The application on a new page, with the novel open. */
const open = async ({ colorScheme, width = 1280, height = 800, front = cabin, paths = [cabin, salt], project = true }) => {
  const page = await browser.newPage({ colorScheme, viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  await page.route('**/simulation.js', route => route.fulfill({ contentType: 'text/javascript', body: simulation }));
  await page.route('**/plugins/**', route => route.fulfill({ path: join(root, 'plugins/dist', new URL(route.request().url()).pathname.slice('/plugins/'.length)) }));
  await page.route(app.url, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace('<sc-app></sc-app>', '') });
  });
  await page.goto(app.url);
  await page.evaluate(
    async ({ files, front, paths, plugins, project }) => {
      const { createSimulation } = await import('/simulation.js');
      const backend = createSimulation({ pace: 1 });
      backend.controls.setPlugins(plugins);
      backend.controls.chooseFolder('L’hiver aux salines', files);
      const { id } = await backend.projects.open();
      await backend.git.link(id, 'maelle-ecrit/salines');
      await backend.git.sync(id, () => {});
      await backend.settings.write({ ...(await backend.settings.read()).preferences, provider: 'claude' });
      localStorage.setItem(`sc-tabs:${id}`, JSON.stringify({ paths, front }));
      localStorage.setItem(`sc-expanded:${id}`, JSON.stringify(['Chapitres', 'Notes']));
      if (!project) await backend.projects.close(id);
      window.controls = backend.controls;
      document.body.append(Object.assign(document.createElement('sc-app'), { backend }));
    },
    { files, front, paths, plugins, project },
  );
  await page.waitForSelector(project ? '.km-editor__content h1' : '.sc-welcome__name');
  await page.waitForSelector('mplay3r-app .mp-app__shell', { state: 'attached' });
  await page.evaluate(() => document.fonts.ready);
  return page;
};

/** Tracks of silence, the first one playing. */
const play = page =>
  page.evaluate(async tracks => {
    const wav = seconds => {
      const [rate, header] = [3000, 44];
      const view = new DataView(new ArrayBuffer(header + rate * seconds));
      const text = (offset, value) => [...value].forEach((letter, index) => view.setUint8(offset + index, letter.charCodeAt(0)));
      text(0, 'RIFF');
      view.setUint32(4, header - 8 + rate * seconds, true);
      text(8, 'WAVEfmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, rate, true);
      view.setUint32(28, rate, true);
      view.setUint16(32, 1, true);
      view.setUint16(34, 8, true);
      text(36, 'data');
      view.setUint32(40, rate * seconds, true);
      new Uint8Array(view.buffer, header).fill(128);
      return URL.createObjectURL(new Blob([view], { type: 'audio/wav' }));
    };
    const player = document.querySelector('mplay3r-app');
    await player.addTracks(tracks.map(([title, artist, duration]) => ({ src: wav(duration), title, artist, duration })));
    await player.playTrack(0);
  }, tracks);

/** The caret of the text, which blinks, and the pointer are not in the way. */
const settle = async page => {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(600);
};

const clip = (page, selector) => page.locator(selector).first().boundingBox();

const shots = {
  'ecrire': { take: play },
  'ecrire-etroit': { width: 720, height: 860, take: play },
  'concentration': { front: visit, paths: [visit], height: 640, take: page => page.keyboard.press('Control+Shift+F') },
  'concentration-etroit': { front: visit, paths: [visit], width: 720, height: 700, modes: ['dark'], take: page => page.keyboard.press('Control+Shift+F') },
  'relecture': {
    front: salt,
    width: 900,
    height: 700,
    take: async page => {
      await play(page);
      await page.evaluate(answer => window.controls.scriptNextRun({ answer }), saltCleaned);
      await page.keyboard.press('Control+Shift+K');
      await page.click('[data-action="clean"]');
      await page.click('[data-action="see"]');
      await page.waitForSelector('sc-review-proposal');
    },
  },
  'relecture-choix': {
    front: salt,
    take: async page => {
      await page.keyboard.press('Control+Shift+K');
      await page.waitForSelector('[data-action="clean"]');
      return clip(page, '.sc-review-actions__panel');
    },
  },
  'musique': {
    take: async page => {
      await play(page);
      await page.keyboard.press('Control+Shift+M');
    },
  },
  'lecteur': {
    height: 720,
    take: async page => {
      await play(page);
      await page.keyboard.press('Control+Shift+M');
      await page.waitForTimeout(300);
      return clip(page, '.sc-app__side.--right');
    },
  },
  'accueil': { project: false, height: 760 },
  'documents': {
    height: 640,
    take: page => clip(page, '.sc-app__side.--left'),
  },
  'reglages': {
    take: async page => {
      await page.keyboard.press('Control+Comma');
      await page.waitForSelector('sc-settings-appearance');
      await page.waitForTimeout(300);
      return clip(page, 'sc-settings dialog');
    },
  },
};

/** Chromium also writes the WebP. */
const compress = async png => {
  const page = await browser.newPage();
  const image = await page.evaluate(
    async source => {
      const bitmap = await createImageBitmap(await (await fetch(source)).blob());
      const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
      canvas.getContext('2d', { alpha: false }).drawImage(bitmap, 0, 0);
      return canvas.toDataURL('image/webp', 0.82).split(',')[1];
    },
    `data:image/png;base64,${png.toString('base64')}`,
  );
  await page.close();
  return Buffer.from(image, 'base64');
};

const only = process.argv.slice(2);
for (const [name, { take, modes = ['light', 'dark'], ...options }] of Object.entries(shots)) {
  if (only.length && !only.includes(name)) continue;
  for (const colorScheme of modes) {
    const page = await open({ colorScheme, ...options });
    const area = await take?.(page);
    await settle(page);
    const image = await compress(await page.screenshot(area?.width ? { clip: area } : {}));
    const file = `${name}-${colorScheme === 'light' ? 'clair' : 'sombre'}.webp`;
    await writeFile(join(images, file), image);
    console.log(file, `${Math.round(image.length / 1000)} kB`);
    await page.close();
  }
}
await browser.close();
app.close();
