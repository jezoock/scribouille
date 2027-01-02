import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { promisify } from 'node:util';
import { describe, expect } from 'vitest';
import { fr as texts, programError } from '../../plugins/review/fr';
import { fr } from '../../src/i18n/fr';
import { installOfficial } from '../plugins/tools';
import { isRunning, scenario, type Application, type Computer } from './computer';
import { until } from './webdriver';

const before = "# Le départ\n\nLe train partait à six heures...  Jeanne regardait l'horloge.\n\nLa nuit tombait  sur l'eau.\n";
const after = "# Le départ\n\nLe train partait à six heures… Jeanne regardait l'horloge.\n\nLa nuit tombait sur l'eau.\n";

/** `settings`: what the first version of the application also wrote. */
const start = async (computer: Computer, settings = {}) => {
  const file = computer.project('Roman', 'Chapitre.md');
  await computer.write(file, before);
  await computer.hasOpened(computer.project('Roman'));
  await computer.write(computer.settingsFile, JSON.stringify({ ...(await computer.settings()), ...settings }));
  await installOfficial(computer.pluginsFolder, 'review');
  const claude = await computer.installClaude();
  const app = await computer.start();
  await app.click('.sc-welcome__project');
  await app.open('Chapitre');
  return { file, claude, app };
};

/** An online service, on this computer: what it gets, and the key that it accepts. */
const startService = async (computer: Computer, key: string) => {
  const service = { key, requests: [] as { path?: string; body: string }[], end: () => server.close() };
  const server = createServer(async (request, answer) => {
    const body = await text(request);
    service.requests.push({ path: request.url, body });
    if (request.headers['x-api-key'] !== service.key) {
      answer.writeHead(401).end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }));
    } else if (request.method === 'GET') {
      answer.end(JSON.stringify({ data: [{ id: 'm-1', display_name: 'Modèle 1', max_tokens: 64_000 }] }));
    } else {
      const say = (event: object) => answer.write(`data: ${JSON.stringify(event)}\n\n`);
      say({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: after } });
      say({ type: 'message_delta', delta: { stop_reason: 'end_turn' } });
      answer.end();
    }
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  computer.environment.SCRIBOUILLE_TEST_SERVICES = String((server.address() as AddressInfo).port);
  return service;
};

const credential = 'scribouille-tests/anthropic';
const credentials = (...args: string[]) => promisify(execFile)('cmdkey', args);

/** Asks to clean the document, with the keyboard. The first time, the user also chooses the program. */
const clean = async (app: Application, { isFirst = false } = {}) => {
  await app.press('Control+Shift+K');
  if (isFirst) await app.click('[data-program="claude"]');
  await app.until('the keyboard on the first action', () => document.activeElement?.matches('[data-action="clean"]'));
  await app.press('Enter');
};

/** What the native code answers to a command of the reviews. */
const ask = (app: Application, command: string) =>
  app.run(
    name =>
      window.__TAURI_INTERNALS__.invoke(name, { arguments: [] }).then(
        () => 'answered',
        reason => reason as unknown,
      ),
    command,
  );

const turn = async (app: Application, on: boolean) => {
  await app.click('[data-settings]');
  await app.click('#sc-settings-tab-plugins');
  await app.reloads(() => app.click('sc-settings-plugins [data-plugin="review"] [role="switch"]'));
  await app.sees('.sc-settings-plugins__news', fr.settings.plugins.wasTurned('Relecture', on));
  await app.press('Escape');
};

describe('a review by a program', () => {
  scenario('says how to sign in, then gives a proposal that is accepted, saved, and undone in one step', async computer => {
    const { file, claude, app } = await start(computer);

    await claude.will('signedOut');
    await clean(app, { isFirst: true });
    await app.sees('.review-panel__line', programError({ code: 'llmSignedOut', provider: 'claude' }));
    // The page does not wait for this write before it starts the program.
    await expect.poll(async () => (await computer.settings()).preferences.provider).toBe('claude');

    await claude.will('answer');
    await app.click('.review-panel__line [data-action="again"]');
    await app.sees('.review-panel__line', texts.ready(texts.title('clean', false), 2));
    expect(await computer.read(file)).toBe(before);
    await app.click('.review-panel__line [data-action="see"]');
    await app.sees('review-proposal', texts.legend.removed);
    await app.click('[data-answer="accept"]');
    await expect.poll(() => computer.read(file)).toBe(after);

    await app.canWrite('Chapitre');
    await app.press('Control+Z');
    await expect.poll(() => computer.read(file)).toBe(before);
    await app.close();
  });

  scenario('goes with its plugin turned off, and finds the same program when it is on again', async computer => {
    const customCommand = { program: '/usr/local/bin/mon-llm', arguments: ['--quiet'] };
    const { claude, app } = await start(computer, { customCommand });
    const chosen = { ...(await computer.settings()).preferences, provider: 'claude' };
    await claude.will('answer');
    await clean(app, { isFirst: true });
    await app.sees('.review-panel__line', texts.ready(texts.title('clean', false), 2));
    await expect.poll(async () => (await computer.settings()).preferences.provider).toBe('claude');

    await turn(app, false);
    await app.open('Chapitre');
    await app.canWrite('Chapitre');
    await app.press('Control+Shift+K');
    await app.press('Control+,');
    await app.click('#sc-settings-tab-appearance');
    await app.click('sc-settings-appearance [data-value="dark"]');
    await expect.poll(async () => (await computer.settings()).preferences).toMatchObject({ ...chosen, theme: 'dark' });
    await app.until('a page without the plugin', () => !document.querySelector('[data-panel^="review"], [id*="review"], review-panel, .sc-editor__panel'));
    for (const command of ['llm_providers', 'llm_choice', 'llm_choose_command']) expect(await ask(app, command)).toEqual({ code: 'asleep', need: 'llm' });
    await app.press('Escape');

    await turn(app, true);
    await app.open('Chapitre');
    await clean(app);
    await app.sees('.review-panel__line', texts.ready(texts.title('clean', false), 2));
    expect(await ask(app, 'llm_providers')).toBe('answered');
    expect(await computer.settings()).toMatchObject({ customCommand, preferences: { ...chosen, theme: 'dark' } });
    await app.close();
  });

  scenario('is made by an online service, until its key is refused', async computer => {
    const key = 'sk-les-tests-de-bout-en-bout';
    const service = await startService(computer, key);
    const isWindows = process.platform === 'win32';
    const theirs = (selector: string) => `[data-service="anthropic"] ${selector}`;
    // No test answers a native question on Windows: the key and the model are there before.
    const model = { id: 'm-1', name: 'Modèle 1', limit: 64_000 };
    const settings = isWindows ? { services: { anthropic: { model: model.id, models: [model] } } } : {};
    if (isWindows) await credentials(`/generic:${credential}`, '/user:scribouille', `/pass:${key}`);
    try {
      const { file, app } = await start(computer, settings);
      if (!isWindows) {
        await app.click('[data-settings]');
        await app.click('#sc-settings-tab-review--program');
        for (const typed of ['une-autre-cle', key]) {
          if (typed !== key) await app.click(theirs('[data-action="key"]'));
          await app.until('the keyboard in the field', () => document.activeElement?.matches('[data-service] input'));
          await app.type(typed);
          expect(service.requests).toHaveLength(typed === key ? 1 : 0);
          await app.press('Enter');
          await app.answer('Clé pour Anthropic', true);
          if (typed !== key) await app.sees(theirs('[role="alert"]'), 'Anthropic refuse cette clé');
        }
        await app.sees(theirs('[role="status"]'), texts.services.saved);
        await app.until('the keyboard on the models', () => document.activeElement?.matches('[data-service] select'));
        await app.press('ArrowDown');
        await app.sees('[data-program="anthropic"]', texts.model('Modèle 1'));
        await app.press('Escape');
        await app.canWrite('Chapitre');
      }

      service.requests.length = 0;
      await app.press('Control+Shift+K');
      if (isWindows) await app.click('[data-program="anthropic"]');
      await app.sees('review-actions', texts.with('anthropic', 'Modèle 1'));
      await app.until('the keyboard on the first action', () => document.activeElement?.matches('[data-action="clean"]'));
      expect(service.requests).toEqual([]);
      await app.press('Enter');
      await app.sees('.review-panel__line', texts.ready(texts.title('clean', false), 2));
      expect(service.requests).toEqual([{ path: '/anthropic/v1/messages', body: expect.stringContaining('La nuit tombait  sur') }]);
      await app.click('.review-panel__line [data-action="see"]');
      await app.click('[data-answer="accept"]');
      await expect.poll(() => computer.read(file)).toBe(after);

      service.key = 'une nouvelle';
      await app.canWrite('Chapitre');
      await clean(app);
      const refusal = { code: 'llmRefused', provider: 'anthropic', reason: 'key', detail: '' } as const;
      await app.sees('.review-panel__line', programError(refusal));
      expect(JSON.stringify(await computer.settings())).not.toContain(key);
      await app.close();
      expect(await computer.read(computer.log)).not.toContain(key);
    } finally {
      service.end();
      if (isWindows) await credentials(`/delete:${credential}`);
    }
  });

  scenario('leaves no process when the window closes during a run', async computer => {
    const { file, claude, app } = await start(computer);
    await claude.will('endless');
    await clean(app, { isFirst: true });
    const processes = await until('the run', async () => {
      const found = await claude.processes();
      return found.length === 2 ? found : undefined;
    });
    expect(processes.map(isRunning)).toEqual([true, true]);

    await app.canWrite('Chapitre');
    await app.press('Control+End');
    await app.type(' Fin.');
    await app.close();
    await until('the end of the run', () => !processes.some(isRunning));
    expect(await computer.read(file)).toBe(before.replace("l'eau.", "l'eau. Fin."));
  });
});
