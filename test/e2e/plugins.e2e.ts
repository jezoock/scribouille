import { execFile } from 'node:child_process';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import type { Plugin } from '../../src/backend/generated';
import { fr } from '../../src/i18n/fr';
import { buildPlugin, sampleFolder, writeInstalled, writePlugin } from '../plugins/tools';
import { binary, scenario, type Application, type Computer } from './computer';

declare global {
  interface Window {
    __TAURI_INTERNALS__: { invoke(command: string): Promise<unknown> };
  }
}

const textTypes = (name: string) => ({ textTypes: [{ name, extensions: [name], label: name, newLabel: `Nouveau ${name}`, icon: 'doc' }] });

const prepare = async (computer: Computer, files: Record<string, string>) => {
  for (const [file, content] of Object.entries(files)) await computer.write(computer.project('Roman', file), content);
  await computer.hasOpened(computer.project('Roman'));
};

const openProject = async (computer: Computer) => {
  const app = await computer.start();
  await app.click('.sc-welcome__project', 'Roman');
  await app.sees('.ds-tree__label', 'Notes');
  return app;
};

const showCards = 'Control+Shift+L';
/** The keyboard is on the card of the plugin, in its view. */
const onTheCard = (app: Application) => app.until('the keyboard on the card', () => !!document.activeElement?.closest('sample-card') && document.activeElement.checkVisibility());

const statesOf = async (app: Application) => {
  const plugins = await app.run(() => window.__TAURI_INTERNALS__.invoke('plugin_list') as Promise<Plugin[]>);
  return Object.fromEntries(plugins.map(({ id, state }) => [id, state.kind === 'refused' ? state.reason : state.kind]));
};

describe('the plugins', () => {
  scenario('add a type of document, that is written as those of the application', async computer => {
    await prepare(computer, { 'Notes.md': 'Il pleut.\n', 'Film.sample': 'INT. GARE - NUIT\n\nLe train entre en gare.\n' });
    await buildPlugin(sampleFolder, computer.pluginsFolder);
    await writePlugin(computer.pluginsFolder, 'idle', { 'main.js': 'export const activate = () => {};', 'style.css': '' }, { ...textTypes('idle'), styles: ['style.css'] });
    await writeInstalled(computer.pluginsFolder, 'idle', 'sample');
    const app = await openProject(computer);
    await app.open('Notes');
    // The other one has a line in the bar.
    await app.sees('.sc-app__line', 'Essai en cours');
    expect(await app.run(() => document.querySelectorAll('link[href^="/plugins/idle/"]').length)).toBe(0);

    await app.open('Film');
    await app.sees('sc-document:not([hidden]) .km-editor--sample');
    expect(await app.run(() => window.sample!.steps)).toEqual(['start in undefined', 'project Roman']);
    expect(await app.run(() => getComputedStyle(document.querySelector('.km-editor--sample')!).letterSpacing)).toBe('1px');
    await app.press('Control+End');
    await app.press('Enter');
    await app.type('Jeanne descend.');
    const film = computer.project('Roman', 'Film.sample');
    await expect.poll(() => computer.read(film)).toBe('INT. GARE - NUIT\n\nLe train entre en gare.\n\nJeanne descend.\n');

    await app.click('.sc-documents__header [data-action="new"]');
    await app.click('.sc-menu__item', 'Nouvel essai');
    await app.until('the field of the name', () => document.activeElement?.matches('.ds-tree__input'));
    await app.type('Suite');
    await app.press('Enter');
    await app.canWrite('Suite');
    expect(await computer.read(computer.project('Roman', 'Suite.sample'))).toBe('');

    // Its component has the style and the nonce that the policy asks for, and uses an element of the application.
    await app.run(() => document.body.append(document.createElement('sample-card')));
    await app.sees('sample-card button');
    const card = await app.run(() => ({
      border: getComputedStyle(document.querySelector('.sample-card')!).borderTopWidth,
      icon: !!document.querySelector('sample-card .ds-icon'),
      count: window.sample!.count(),
    }));
    expect(card).toEqual({ border: '3px', icon: true, count: 1 });
    await app.close();
  });

  scenario('add a view, panels, a line, a section and a shortcut to the window', async computer => {
    await prepare(computer, { 'Notes.md': 'Il pleut.\n' });
    await buildPlugin(sampleFolder, computer.pluginsFolder);
    await writeInstalled(computer.pluginsFolder, 'sample');
    const notes = computer.project('Roman', 'Notes.md');
    const app = await openProject(computer);
    await app.sees('.sc-app__line', 'Essai en cours');
    await app.sees('.sc-app__under', 'Objectif');
    await app.open('Notes');
    await app.press('Control+End');
    await app.type(' Avant.');

    await app.press(showCards);
    await onTheCard(app);
    await app.seesNo('sc-documents');
    await app.seesNo('sc-editor');
    await app.press('Enter');
    await app.sees('.sample-card', '1');
    await app.press(showCards);
    await app.canWrite('Notes');
    await app.type(' Après.');
    await expect.poll(() => computer.read(notes)).toBe('Il pleut. Avant. Après.\n');
    expect(await app.run(() => window.sample!.steps)).toContain('save');

    await app.press('Control+Shift+M');
    await app.click('.sc-app__side.--right [role="tab"]', 'Notes');
    await app.sees('.sample-p', 'Penser au train de nuit.');
    await app.press('Control+Shift+G');
    await app.until('the shortcut of the plugin', () => window.sample!.steps.includes('hello'));

    await app.click('[data-settings]');
    await app.click('.sc-settings__tabs [role="tab"]', 'Essai');
    await app.click('.sample-button', 'Oublier les notes');
    await app.click('sc-question [data-answer="confirm"]', 'Oublier');
    await app.until('the answer', () => window.sample!.steps.includes('answer true'));
    await app.press('Escape');
    await app.seesNo('sc-settings');

    // Left in its view, the project is found again there.
    await app.click('[data-view="sample--card"]');
    await onTheCard(app);
    await app.close();
    const again = await computer.start();
    await onTheCard(again);
    await again.sees('.sample-p', 'Penser au train de nuit.');
    await again.press(showCards);
    await again.canWrite('Notes');
    await again.press('Control+End');
    await again.type(' Fin.');
    await expect.poll(() => computer.read(notes)).toBe('Il pleut. Avant. Après. Fin.\n');
    await again.close();
  });

  scenario('that fail in their view leave a window where one can write', async computer => {
    await prepare(computer, { 'Notes.md': 'Il pleut.\n' });
    const view = { views: [{ id: 'view', label: 'Cassée', icon: 'list', shortcut: 'Mod-Shift-l' }] };
    const main = `export const activate = api => api.registerView('view', { mount: () => { throw new Error('boom'); } });`;
    await writePlugin(computer.pluginsFolder, 'broken', { 'main.js': main }, view);
    await writeInstalled(computer.pluginsFolder, 'broken');
    const app = await openProject(computer);
    await app.open('Notes');
    await app.press(showCards);
    await app.sees('.sc-app__notice', fr.pluginFailed('Essai broken'));
    await app.sees('.ds-tree__label', 'Notes');
    await app.canWrite('Notes');
    await app.press('Control+End');
    await app.type(' Encore.');
    await expect.poll(() => computer.read(computer.project('Roman', 'Notes.md'))).toBe('Il pleut. Encore.\n');
    await app.close();
  });

  scenario('do not run when they are not signed, or not whole, and the application works', async computer => {
    await prepare(computer, { 'Notes.md': 'Il pleut.\n', 'Un.changed': 'a\n', 'Deux.forged': 'b\n', 'Trois.broken': 'c\n' });
    const plugins = computer.pluginsFolder;
    const main = `window.sample = 'started'; export const activate = () => {};`;
    const changed = await writePlugin(plugins, 'changed', { 'main.js': main }, textTypes('changed'));
    await writeFile(join(changed, 'main.js'), `${main} `);
    const forged = await writePlugin(plugins, 'forged', { 'main.js': main }, textTypes('forged'));
    await writeFile(join(forged, 'plugin.json'), (await readFile(join(forged, 'plugin.json'), 'utf8')).replace('Un essai', 'Un autre'));
    const unsigned = await writePlugin(plugins, 'unsigned', { 'main.js': main });
    await cp(join(changed, 'plugin.json.sig'), join(unsigned, 'plugin.json.sig'));
    // This one is signed, but its code fails.
    await writePlugin(plugins, 'broken', { 'main.js': `export const activate = () => { throw new Error('boom'); };` }, textTypes('broken'));
    await writeInstalled(plugins, 'broken', 'changed', 'forged', 'unsigned');

    const app = await openProject(computer);
    expect(await statesOf(app)).toEqual({ broken: 'ready', changed: { code: 'file', path: 'main.js' }, forged: { code: 'signature' }, unsigned: { code: 'signature' } });
    // Without its plugin, a document is any other file.
    await app.sees('.ds-tree__label', 'Un.changed');
    await app.sees('.ds-tree__label', 'Deux.forged');
    const served = await app.run(async () => {
      const get = async (id: string) => (await (await fetch(`/plugins/${id}/1.0.0/main.js`)).text()).slice(0, 15).toLowerCase();
      return Promise.all(['broken', 'changed', 'forged'].map(get));
    });
    expect(served).toEqual(['export const ac', '<!doctype html>', '<!doctype html>']);

    await app.open('Trois');
    await app.sees('.sc-app', fr.pluginFailed('Essai broken'));
    await app.press('Control+End');
    await app.type(' encore');
    await expect.poll(() => computer.read(computer.project('Roman', 'Trois.broken'))).toBe('c encore\n');
    await app.open('Notes');
    await app.press('Control+End');
    await app.type(' Encore.');
    await expect.poll(() => computer.read(computer.project('Roman', 'Notes.md'))).toBe('Il pleut. Encore.\n');
    expect(await app.run(() => window.sample ?? 'not started')).toBe('not started');
    await app.close();
  });

  scenario('do not reach the network, even through a worker or a frame', async computer => {
    // Chromium (WebView2 included) opens a connection for a frame before it refuses it, and sends nothing through it: see docs/security.md.
    const received: string[] = [];
    const sockets = new Set<Socket>();
    const server = createServer(socket => {
      sockets.add(socket);
      socket.on('error', () => undefined);
      socket.on('data', data => {
        received.push(data.toString('latin1').split('\r\n')[0]);
        socket.end('HTTP/1.1 204 No Content\r\n\r\n');
      });
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    try {
      const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
      await prepare(computer, { 'Notes.md': 'Il pleut.\n' });
      const worker = `onmessage = ({ data }) => fetch(data, { mode: 'no-cors' }).then(() => 'sent', String).then(postMessage);`;
      await writePlugin(computer.pluginsFolder, 'network', { 'main.js': 'export const activate = () => {};', 'worker.js': worker });
      await writeInstalled(computer.pluginsFolder, 'network');
      const app = await openProject(computer);
      expect(await app.run(() => fetch('/plugins/network/1.0.0/worker.js').then(answer => answer.text()))).toBe(worker);

      const answers = await app.run(async url => {
        const inPage = await fetch(url, { mode: 'no-cors' }).then(
          () => 'sent',
          () => 'blocked',
        );
        const inWorker = await new Promise(answer => {
          try {
            const worker = new Worker('/plugins/network/1.0.0/worker.js');
            worker.onmessage = ({ data }) => answer(data);
            worker.onerror = () => answer('blocked');
            worker.postMessage(url);
          } catch {
            answer('blocked');
          }
        });
        const blocked: string[] = [];
        document.addEventListener('securitypolicyviolation', event => blocked.push(event.effectiveDirective));
        for (const src of [url, '/plugins/network/1.0.0/main.js']) {
          const frame = document.createElement('iframe');
          frame.src = src;
          document.body.append(frame);
        }
        await new Promise(done => setTimeout(done, 1000));
        window.problems = [];
        return { inPage, inWorker, frames: blocked };
      }, address);
      expect({ ...answers, received }).toEqual({ inPage: 'blocked', inWorker: 'blocked', frames: ['frame-src', 'frame-src'], received: [] });
      await app.close();
    } finally {
      sockets.forEach(socket => socket.destroy());
      server.close();
    }
  });

  // The other way round, `desktop:release` checks that the application of a release does not have it.
  it('are signed here with a key that `scripts/release-keys.mjs` finds in the application', async () => {
    const script = resolve(import.meta.dirname, '../../scripts/release-keys.mjs');
    await expect(promisify(execFile)(process.execPath, [script, binary])).rejects.toThrow('accepts the key of the tests');
  });
});
