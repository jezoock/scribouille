// TRIAL (T26): see docs/plugins.md.
import { rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { describe, expect } from 'vitest';
import { scenario, type Application, type Computer } from './computer';
import { installPlugin } from './plugin/build';

declare global {
  interface Window {
    /** When the plugin of the trial was started and stopped. */
    essai?: string[];
    __TAURI_INTERNALS__: { invoke(command: string): Promise<unknown> };
  }
}

const folder = (computer: Computer) => join(dirname(computer.settingsFile), 'plugins/essai');

const prepare = async (computer: Computer) => {
  await computer.write(computer.project('Roman', 'Notes.md'), '# Notes\n\nIl pleut.\n');
  await computer.write(computer.project('Roman', 'Film.fountain'), 'INT. GARE - NUIT\n\nLe train entre en gare.\n');
  await computer.hasOpened(computer.project('Roman'));
};

/** What the page gets at an address: its type and its first characters, or why it cannot be read. */
const get = (app: Application, address: string) =>
  app.run(
    url =>
      fetch(url).then(
        async answer => `${answer.status} ${answer.headers.get('content-type')} ${(await answer.text()).slice(0, 15).toLowerCase()}`,
        error => String(error),
      ),
    address,
  );

/** Written as a text: Vitest would change the `import()` of a function. */
const importIt = Object.assign((_: string) => Promise.resolve(''), { toString: () => `url => import(url).then(module => 'loaded ' + module.default, () => 'refused')` });
const load = (app: Application, address: string) => app.run(importIt, address);

const call = (app: Application, command: string) =>
  app.run(
    name =>
      window.__TAURI_INTERNALS__.invoke(name).then(
        () => 'done',
        error => JSON.stringify(error),
      ),
    command,
  );

describe('a plugin on the disk', () => {
  scenario('gives a text type, that is written as those of the application', async computer => {
    await prepare(computer);
    await installPlugin(folder(computer));
    const app = await computer.start();
    await app.click('.sc-welcome__project', 'Roman');
    await app.sees('.ds-tree__label', 'Notes');
    expect(await app.run(() => window.essai ?? 'not started')).toBe('not started');

    await app.open('Film');
    expect(await app.run(() => window.essai)).toEqual(['start']);
    await app.sees('sc-document:not([hidden]) .km-editor--screenplay');
    await app.sees('sc-document:not([hidden]) km-toolbar');
    const titles = await app.run(() =>
      [...document.querySelectorAll('sc-document:not([hidden]) km-toolbar button')].map(button => button.getAttribute('aria-label') ?? button.textContent!.trim()),
    );
    console.log('toolbar', titles);
    await app.press('Control+End');
    await app.press('Enter');
    await app.type('Jeanne descend.');
    const film = computer.project('Roman', 'Film.fountain');
    await expect.poll(() => computer.read(film)).toBe('INT. GARE - NUIT\n\nLe train entre en gare.\n\nJeanne descend.\n');
    await app.press('Control+Z');
    await expect.poll(() => computer.read(film)).not.toContain('Jeanne descend.');
    const converted = await app.run(async () => {
      const editor = document.querySelector<HTMLKmEditorElement>('sc-document:not([hidden]) km-editor')!;
      const report = await editor.convertTo('markdown', { dryRun: true });
      return report.losses.length;
    });
    console.log('losses to Markdown', converted);
    await app.close();
  });

  scenario('gives a view in the place of the tree and the text, and stops without a restart', async computer => {
    await prepare(computer);
    await installPlugin(folder(computer));
    const app = await computer.start();
    await app.click('.sc-welcome__project', 'Roman');
    await app.open('Film');

    await app.click('[data-view="list"]');
    await app.sees('essai-card', 'Film.fountain');
    await app.seesNo('.ds-tree__label');
    const look = await app.run(() => {
      const style = (selector: string) => getComputedStyle(document.querySelector(selector)!);
      return {
        surface: style('.essai-list').backgroundColor,
        page: getComputedStyle(document.body).backgroundColor,
        border: style('.essai-card').borderTopWidth,
        icon:
          getComputedStyle(document.querySelector('essai-card .ds-icon')!, '::before').maskImage.length +
          getComputedStyle(document.querySelector('essai-card .ds-icon')!, '::before').webkitMaskImage.length,
      };
    });
    console.log('look', look);
    // Its stylesheet, with the tokens of the theme, and the style of its component, with the nonce.
    expect(look.surface).not.toBe('rgba(0, 0, 0, 0)');
    expect(look.border).toBe('1px');

    // A document written in its card, in the editor of the application.
    await app.click('essai-card .km-editor__content');
    await app.press('Control+End');
    await app.type(' Encore.');
    await app.click('essai-card button', 'Film.fountain');
    await app.canWrite('Film');
    await expect.poll(() => computer.read(computer.project('Roman', 'Notes.md'))).toBe('# Notes\n\nIl pleut. Encore.\n');
    await app.seesNo('essai-card');
    await app.open('Notes');
    // Not when the document was already open in a tab: `project-changed` does not tell what the page itself writes.
    expect(await app.writtenText()).toContain('Il pleut. Encore.');

    await app.click('[data-view="list"]');
    await app.sees('essai-card');
    await app.run(() => (document.querySelector('sc-app') as unknown as { stopPlugins(): Promise<void> }).stopPlugins());
    await app.seesNo('essai-card');
    expect(await app.run(() => document.querySelectorAll('link[href^="/plugins/"]').length)).toBe(0);
    await app.click('[data-view="list"]');
    await app.sees('essai-card');
    expect(await app.run(() => window.essai)).toEqual(['start', 'stop', 'start']);
    await app.close();
  });

  scenario('is updated, then removed, when the page loads again', async computer => {
    await prepare(computer);
    await installPlugin(folder(computer));
    const app = await computer.start();
    await app.click('.sc-welcome__project', 'Roman');
    await app.open('Notes');
    await app.click('[data-view="list"]');
    await app.sees('essai-card');
    // What the application will do after an update: it has saved everything, and the project opens again by itself.
    const reload = async () => {
      await app.run(() => location.reload());
      await app.until('the new page', () => !('problems' in window) && document.readyState === 'complete');
      await app.ready();
    };
    await installPlugin(folder(computer), { version: '1.1.0' });
    await reload();
    await app.click('[data-view="list"]');
    await app.sees('essai-card');
    expect(await app.run(() => [...document.querySelectorAll('link[href^="/plugins/"]')].map(link => link.getAttribute('href')))).toEqual(['/plugins/essai/1.1.0/style.css']);

    await rm(folder(computer), { recursive: true });
    await reload();
    await app.canWrite('Notes');
    await app.seesNo('[data-view="list"]');
    await app.close();
  });

  scenario('serves its own files only, and wakes up only what it asks for', async computer => {
    await prepare(computer);
    await installPlugin(folder(computer));
    const app = await computer.start();
    await app.sees('.sc-welcome__name');
    const base = '/plugins/essai/1.0.0';
    expect(await get(app, `${base}/main.js`)).toMatch(/^200 text\/javascript \/\* global/);
    expect(await get(app, `${base}/style.css`)).toMatch(/^200 text\/css/);
    const others = [
      `${base}/changed.js`,
      `${base}/unlisted.js`,
      `${base}/plugin.json`,
      `${base}/../../../settings.json`,
      `${base}/%2e%2e/%2e%2e/%2e%2e/settings.json`,
      `${base}/..%2f..%2f..%2fsettings.json`,
      `${base}/..%5c..%5c..%5csettings.json`,
      '/plugins/essai/0.9.0/main.js',
    ];
    for (const address of others) {
      const answer = await get(app, address);
      console.log(address, '→', answer);
      expect(answer, address).not.toMatch(/export default|version|^200 (application\/json|text\/javascript) (?!<!doctype)/);
      expect(await load(app, address), address).toBe('refused');
    }

    expect(await call(app, 'llm_providers')).toContain('sleeps');
    expect(await call(app, 'plugin:mplay3r|get_app_info')).toContain('sleeps');
    expect(await call(app, 'project_recent')).toBe('done');
    await app.run(() => (window.problems = []));
    await app.close();

    await installPlugin(folder(computer), { needs: ['llm', 'mplay3r'], version: '1.1.0' });
    const again = await computer.start();
    await again.sees('.sc-welcome__name');
    expect(await get(again, '/plugins/essai/1.1.0/main.js')).toMatch(/^200 text\/javascript/);
    expect(await call(again, 'llm_providers')).toBe('done');
    expect(await call(again, 'plugin:mplay3r|get_app_info')).toBe('done');
    await again.run(() => (window.problems = []));
    await again.close();
  });

  scenario('cannot reach the network, not even with a worker', async computer => {
    await prepare(computer);
    await installPlugin(folder(computer));
    let received = 0;
    const server = createServer(socket => {
      received++;
      socket.on('error', () => undefined);
      socket.end('HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
      const app = await computer.start();
      const fromPage = await get(app, address);
      const fromWorker = () =>
        app.run(
          url =>
            new Promise<string>(resolve => {
              try {
                const worker = new Worker('/plugins/essai/1.0.0/worker.js');
                worker.onmessage = ({ data }) => resolve(data);
                worker.onerror = () => resolve('refused');
                worker.postMessage(url);
                setTimeout(() => resolve('nothing'), 5000);
              } catch (error) {
                resolve(String(error));
              }
            }),
          address,
        );
      console.log('page', fromPage, received);
      expect(received).toBe(0);
      console.log('worker', await fromWorker(), received);
      const fromFrame = () =>
        app.run(
          url =>
            new Promise<string>(resolve => {
              document.body.append(Object.assign(document.createElement('iframe'), { src: `/plugins/essai/1.0.0/image.svg#${url}` }));
              setTimeout(() => resolve(document.title), 2000);
            }),
          address,
        );
      console.log('frame', await fromFrame(), received);
      const before = received;
      // The same page with one more line in its policy.
      await app.run(() =>
        document.head.append(Object.assign(document.createElement('meta'), { httpEquiv: 'Content-Security-Policy', content: "worker-src 'none'; frame-src 'none'" })),
      );
      console.log('worker, with worker-src none', await fromWorker(), received);
      await app.run(() => {
        document.title = 'nothing';
        document.querySelectorAll('iframe').forEach(frame => frame.remove());
      });
      console.log('frame, with frame-src none', await fromFrame(), received);
      expect(received).toBe(before);
      await app.run(() => (window.problems = []));
      await app.close();
    } finally {
      server.close();
    }
  });
});
