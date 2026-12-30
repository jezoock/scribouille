import { describe, expect } from 'vitest';
import { fr } from '../../src/i18n/fr';
import { isRunning, scenario, type Application, type Computer } from './computer';
import { until } from './webdriver';

const texts = fr.review;
const before = "# Le départ\n\nLe train partait à six heures...  Jeanne regardait l'horloge.\n\nLa nuit tombait  sur l'eau.\n";
const after = "# Le départ\n\nLe train partait à six heures… Jeanne regardait l'horloge.\n\nLa nuit tombait sur l'eau.\n";

const start = async (computer: Computer) => {
  const file = computer.project('Roman', 'Chapitre.md');
  await computer.write(file, before);
  await computer.hasOpened(computer.project('Roman'));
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

describe('a review by a program', () => {
  scenario('says how to sign in, then gives a proposal that is accepted, saved, and undone in one step', async computer => {
    const { file, claude, app } = await start(computer);

    await claude.will('signedOut');
    await clean(app, { isFirst: true });
    await app.sees('.sc-review__line', fr.errors.llmSignedOut({ code: 'llmSignedOut', provider: 'claude' }));
    // The page does not wait for this write before it starts the program.
    await expect.poll(async () => (await computer.settings()).preferences.provider).toBe('claude');

    await claude.will('answer');
    await app.click('.sc-review__line [data-action="again"]');
    await app.sees('.sc-review__line', texts.ready(texts.title('clean', false), 2));
    expect(await computer.read(file)).toBe(before);
    await app.click('.sc-review__line [data-action="see"]');
    await app.sees('sc-review-proposal', texts.legend.removed);
    await app.click('[data-answer="accept"]');
    await expect.poll(() => computer.read(file)).toBe(after);

    await app.canWrite('Chapitre');
    await app.press('Control+Z');
    await expect.poll(() => computer.read(file)).toBe(before);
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
