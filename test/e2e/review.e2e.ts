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
