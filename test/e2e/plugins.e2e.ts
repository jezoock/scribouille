import { execFile } from 'node:child_process';
import { cp, readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import type { Plugin } from '../../src/backend/generated';
import { fr } from '../../src/i18n/fr';
import { buildPlugin, catalogue, sampleFolder, sha256, writeInstalled, writePlugin } from '../plugins/tools';
import { binary, scenario, type Application, type Computer } from './computer';
import { until, type Driver } from './webdriver';

declare global {
  interface Window {
    sampleVersion?: string;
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

/** The code of a plugin that notes where the keyboard goes before the test can listen, for the report of a failure. */
const witness = `
  const name = element => element?.localName ? element.localName + '.' + element.className : String(element);
  export const activate = api => {
    api.registerBar('line', { mount: () => {} });
    const notes = (window.witness = []);
    const note = what => notes.push([Math.round(performance.now()), what, 'keyboard on ' + name(document.activeElement), document.hasFocus(), document.visibilityState, innerWidth + 'x' + innerHeight].join(', '));
    note('start');
    for (const type of ['focusin', 'focusout', 'visibilitychange']) document.addEventListener(type, event => note(type + ' ' + name(event.target)), true);
    for (const type of ['focus', 'blur', 'resize']) window.addEventListener(type, event => event.target === window && note(type + ' of the window'));
  };
`;

/** Loads the page again with a note of all that happens to the keyboard, from its first moment. Edge WebDriver only. */
const diagnose = async (app: Application) => {
  const source = `(() => {
    const name = element => element?.localName ? element.localName + '#' + element.id + '.' + element.className : String(element);
    const notes = (window.startNotes = []);
    const note = what => notes.push(Math.round(performance.now()) + ' ' + what + ' | keyboard on ' + name(document.activeElement) + ' | ' + document.hasFocus() + ' ' + document.visibilityState + ' ' + document.readyState + ' ' + innerWidth + 'x' + innerHeight);
    note('page');
    for (const type of ['focusin', 'focusout', 'visibilitychange', 'readystatechange']) document.addEventListener(type, event => note(type + ' ' + name(event.target)), true);
    for (const type of ['focus', 'blur', 'resize', 'load']) window.addEventListener(type, event => (event.target === window || type === 'load' && event.target === document) && note(type + ' of the window'), true);
    for (const method of ['focus', 'blur']) {
      const real = HTMLElement.prototype[method];
      HTMLElement.prototype[method] = function (...options) {
        const { visibility, display } = getComputedStyle(this);
        note('before ' + method + '() ' + name(this) + ' connected ' + this.isConnected + ' ' + visibility + ' ' + display);
        real.apply(this, options);
        note('after ' + method + '()');
      };
    }
  })()`;
  try {
    await (app as unknown as { driver: Driver }).driver.send('POST', '/ms/cdp/execute', { cmd: 'Page.addScriptToEvaluateOnNewDocument', params: { source } });
    await app.reloads(() => app.run(() => void setTimeout(() => location.reload(), 100)));
    await new Promise(done => setTimeout(done, 2000));
    return (await app.run(() => (window as unknown as { startNotes: string[] }).startNotes)).join('\n');
  } catch (error) {
    return String(error);
  }
};

const showCards = 'Control+Shift+L';
/** The keyboard is on the card of the plugin, in its view. */
const onTheCard = (app: Application) => app.until('the keyboard on the card', () => !!document.activeElement?.closest('sample-card') && document.activeElement.checkVisibility());

const statesOf = async (app: Application) => {
  const plugins = await app.run(() => window.__TAURI_INTERNALS__.invoke('plugin_list') as Promise<Plugin[]>);
  return Object.fromEntries(plugins.map(({ id, state }) => [id, state.kind === 'refused' ? state.reason : state.kind]));
};

/** Gives the files of a catalogue as GitHub does, and what was asked. */
const serve = async (computer: Computer, folder: string) => {
  const requests: string[] = [];
  const server = createHttpServer((request, answer) => {
    requests.push(request.url!);
    readFile(join(folder, request.url!)).then(
      content => answer.end(content),
      () => answer.writeHead(404).end(),
    );
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  computer.environment.SCRIBOUILLE_TEST_CATALOGUE = String((server.address() as AddressInfo).port);
  return {
    /** What was asked since the last look. */
    requests: () => requests.splice(0),
    end: () =>
      new Promise<unknown>(done => {
        server.close(done);
        server.closeAllConnections();
      }),
  };
};

const texts = fr.settings.plugins;
const theirs = (action: string) => `sc-settings-plugins [data-plugin="sample"] ${action}`;

const openSettings = async (app: Application) => {
  await app.click('[data-settings]');
  await app.click('#sc-settings-tab-plugins');
};

/** Changes something, and sees what the settings say of it once the page is there again. */
const changes = async (app: Application, news: string, act: () => Promise<void>) => {
  await app.reloads(act);
  await app.sees('.sc-settings-plugins__news', news);
  await app.press('Escape');
  await app.seesNo('sc-settings dialog');
};

describe('the plugins', () => {
  scenario('add a type of document, that is written as those of the application', async computer => {
    await prepare(computer, { 'Notes.md': 'Il pleut.\n', 'Film.sample': 'INT. GARE - NUIT\n\nLe train entre en gare.\n' });
    await buildPlugin(sampleFolder, computer.pluginsFolder);
    await writePlugin(computer.pluginsFolder, 'idle', { 'main.js': 'export const activate = () => {};', 'style.css': '' }, { ...textTypes('idle'), styles: ['style.css'] });
    await writeInstalled(computer.pluginsFolder, 'idle', 'sample');
    const app = await computer.start();
    // The other one has a line in the bar, which is there before a project.
    await app.sees('.sc-app__line', 'Essai en cours');
    await app.click('.sc-welcome__project', 'Roman');
    await app.open('Notes');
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
    await writePlugin(computer.pluginsFolder, 'early', { 'main.js': witness }, { bar: [{ id: 'line', label: 'Témoin' }] });
    await writeInstalled(computer.pluginsFolder, 'early', 'sample');
    const again = await computer.start();
    const failure = await onTheCard(again).then(
      () => undefined,
      (error: unknown) => error,
    );
    console.info(`The keyboard at this start:\n${(await again.run(() => window.witness!)).join('\n')}\nand when the page loads again:\n${await diagnose(again)}`);
    if (failure) throw failure;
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

  scenario('that stop the page at the start are left out of the next one, and are there again after', async computer => {
    await prepare(computer, { 'Notes.md': 'Il pleut.\n' });
    await buildPlugin(sampleFolder, computer.pluginsFolder);
    await writeInstalled(computer.pluginsFolder, 'sample');
    const first = await computer.start();
    await first.sees('.sc-app__line', 'Essai en cours');
    const mark = (await first.run(() => localStorage.getItem('sc-start')))!;
    // As a plugin that never gives the page back. The user then waits, and ends the application.
    await first.run(
      () =>
        void setTimeout(() => {
          for (;;);
        }, 100),
    );
    await until('the mark of the start on the disk', () => computer.keeps(mark));
    await first.kill();

    const safe = await computer.start();
    await safe.sees('.sc-app__notice', fr.startedWithoutPlugins);
    await openSettings(safe);
    await safe.sees(theirs('[role="switch"]'), fr.settings.plugins.on);
    await safe.press('Escape');
    await safe.click('.sc-welcome__project', 'Roman');
    await safe.open('Notes');
    await safe.press('Control+End');
    await safe.type(' Encore.');
    await expect.poll(() => computer.read(computer.project('Roman', 'Notes.md'))).toBe('Il pleut. Encore.\n');
    await safe.seesNo('.sc-app__line');
    await safe.close();

    const usual = await computer.start();
    await usual.sees('.sc-app__line', 'Essai en cours');
    await usual.seesNo('.sc-app__notice');
    await usual.close();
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

  scenario('are installed from the catalogue, updated, turned off and removed, and the documents stay', async computer => {
    const [film, notes] = ['Film.sample', 'Notes.md'].map(file => computer.project('Roman', file));
    await prepare(computer, { 'Notes.md': 'Il pleut.\n', 'Film.sample': 'INT. GARE - NUIT\n' });
    const folder = join(computer.outside, 'catalogue');
    await catalogue('build', folder, { from: dirname(sampleFolder) });
    await catalogue('sign', folder);
    const github = await serve(computer, folder);
    try {
      let app = await openProject(computer);
      await app.sees('.ds-tree__label', 'Film.sample');
      await app.open('Notes');
      await app.press('Control+End');
      await app.type(' Encore.');
      await openSettings(app);
      await app.sees('sc-settings-plugins', texts.none);
      expect(github.requests()).toEqual([]);
      await app.click('sc-settings-plugins [data-action="catalogue"]');
      await app.sees(theirs('p'), 'Il peut aussi lancer votre programme d’IA sur cet ordinateur.');
      expect(github.requests()).toEqual(['/catalogue.json']);
      await changes(app, texts.wasInstalled('Essai', '1.0.0'), () => app.click(theirs('[data-action="install"]')));
      expect(github.requests().sort()).toEqual(['main.js', 'plugin.json', 'plugin.json.sig', 'style.css'].map(file => `/sample/1.0.0/${file}`));
      expect(await computer.read(notes)).toBe('Il pleut. Encore.\n');

      // What it adds is there, without another start of the application.
      await app.press(showCards);
      await onTheCard(app);
      await app.press(showCards);
      await app.canWrite('Notes');

      await app.open('Film');
      await app.sees('sc-document:not([hidden]) .km-editor--sample');
      await app.press('Control+End');
      await app.press('Enter');
      await app.type('Jeanne descend.');
      const written = 'INT. GARE - NUIT\n\nJeanne descend.\n';
      await expect.poll(() => computer.read(film)).toBe(written);

      // A new version, that says which one it is.
      const [first, next] = ['1.0.0', '1.1.0'].map(version => join(folder, 'sample', version));
      await cp(first, next, { recursive: true, filter: source => !source.endsWith('.sig') });
      const main = `window.sampleVersion = '1.1.0'; ${await readFile(join(first, 'main.js'), 'utf8')}`;
      await writeFile(join(next, 'main.js'), main);
      const manifest = JSON.parse(await readFile(join(next, 'plugin.json'), 'utf8')) as { files: Record<string, string> };
      await writeFile(join(next, 'plugin.json'), JSON.stringify({ ...manifest, version: '1.1.0', files: { ...manifest.files, 'main.js': sha256(main) } }));
      await catalogue('sign', folder);
      await openSettings(app);
      await app.click('sc-settings-plugins [data-action="catalogue"]');
      await changes(app, texts.wasInstalled('Essai', '1.1.0'), () => app.click(theirs('[data-action="install"]'), texts.update));
      await app.sees('sc-document:not([hidden]) .km-editor--sample');
      expect(await app.run(() => window.sampleVersion)).toBe('1.1.0');
      // A page that loads again is not a start that never ended.
      await app.seesNo('.sc-app__notice');

      // From its view, and from its own settings.
      await app.press(showCards);
      await onTheCard(app);
      await app.click('[data-settings]');
      await app.click('.sc-settings__tabs [role="tab"]', 'Essai');
      await app.sees('.sample-button', 'Oublier les notes');
      await app.press('Escape');
      await app.seesNo('sc-settings');
      await openSettings(app);
      await changes(app, texts.wasTurned('Essai', false), () => app.click(theirs('[role="switch"]')));
      await app.sees('.ds-tree__label', 'Film.sample');
      expect(await app.run(() => window.sample ?? 'not started')).toBe('not started');
      await app.seesNo('.sc-app__views');
      await app.close();

      // It stays so, and the old version goes.
      github.requests();
      app = await computer.start();
      await app.sees('.ds-tree__label', 'Film.sample');
      expect(await statesOf(app)).toEqual({ sample: 'off' });
      expect(await readdir(join(computer.pluginsFolder, 'sample'))).toEqual(['1.1.0']);
      await openSettings(app);
      await app.click(theirs('[data-action="remove"]'));
      await app.sees('sc-settings-plugins dialog', texts.removeKeeps);
      await changes(app, texts.wasRemoved('Essai'), () => app.click('sc-settings-plugins [data-answer="confirm"]'));
      expect(await statesOf(app)).toEqual({});
      expect(await readdir(computer.pluginsFolder)).toEqual(['installed.json']);
      expect(await computer.read(film)).toBe(written);
      expect(await computer.read(notes)).toBe('Il pleut. Encore.\n');
      expect(github.requests()).toEqual([]);
      await app.close();
    } finally {
      await github.end();
    }
  });

  scenario('are not installed when a file or the catalogue was changed on its way', async computer => {
    await prepare(computer, { 'Notes.md': 'Il pleut.\n' });
    const folder = join(computer.outside, 'catalogue');
    const plugin = await writePlugin(folder, 'sample', { 'main.js': 'export const activate = () => {};' }, textTypes('sample'));
    await catalogue('sign', folder);
    const github = await serve(computer, folder);
    try {
      const app = await openProject(computer);
      await openSettings(app);
      await app.click('sc-settings-plugins [data-action="catalogue"]');
      // Of the same length.
      await writeFile(join(plugin, 'main.js'), 'export const activate = () => [];');
      await app.click(theirs('[data-action="install"]'));
      await app.sees(theirs('[role="alert"]'), texts.refused({ code: 'file', path: 'main.js' }));
      await app.sees(theirs('[role="alert"]'), texts.notChanged);
      expect(await statesOf(app)).toEqual({});

      const file = join(folder, 'catalogue.json');
      await writeFile(file, (await readFile(file, 'utf8')).replace('Un essai', 'Un autre'));
      await app.click('sc-settings-plugins [data-action="catalogue"]');
      await app.sees('sc-settings-plugins [role="alert"]', fr.errors.catalogueInvalid({ code: 'catalogueInvalid' }));
      await github.end();
      await app.click('sc-settings-plugins [data-action="catalogue"]');
      await app.sees('sc-settings-plugins [role="alert"]', fr.errors.gitOffline({ code: 'gitOffline' }));
      await app.close();
      expect((await readdir(computer.pluginsFolder)).filter(name => name !== 'installed.json')).toEqual([]);
    } finally {
      await github.end();
    }
  });

  // The other way round, `desktop:release` checks that the application of a release does not have it.
  it('are here with a key and a catalogue that `scripts/release-keys.mjs` finds in the application', async () => {
    const script = resolve(import.meta.dirname, '../../scripts/release-keys.mjs');
    await expect(promisify(execFile)(process.execPath, [script, binary])).rejects.toThrow('accepts the key of the tests and the catalogue of the tests');
  });
});
