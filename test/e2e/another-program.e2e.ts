import { describe, expect } from 'vitest';
import { fr } from '../../src/i18n/fr';
import { scenario, type Application, type Computer } from './computer';
import { until } from './webdriver';

const mine = 'Jeanne attendait sur le quai, une valise trop lourde dans la main droite et un livre trop court dans la poche, sans quitter des yeux la grande horloge.';
const theirs = '# Le quai\n\nPersonne ne vint.\n';

/** Another program changes the document between two keys, so what is typed is never saved before it. */
const inConflict = async (computer: Computer, app: Application, file: string) => {
  await app.press('Control+End', 'Enter');
  const typed = app.type(mine);
  await until('the first words', async () => (await app.writtenText()).includes('Jeanne'));
  await computer.write(file, theirs);
  await typed;
  await app.sees('.sc-document__message', fr.inConflict('Quai.md'));
  await until('the last words', async () => (await app.writtenText()).endsWith(mine));
  // Nothing is written before the choice.
  expect(await computer.read(file)).toBe(theirs);
};

describe('a document changed by another program while it is typed in', () => {
  scenario(
    'keeps my text, or takes the other version, as the user chooses',
    async computer => {
      const file = computer.project('Roman', 'Quai.md');
      await computer.write(file, '# Le quai\n');
      await computer.hasOpened(computer.project('Roman'));
      const app = await computer.start();
      await app.click('.sc-welcome__project');
      await app.open('Quai');

      await inConflict(computer, app, file);
      await app.click('.sc-document__choice', fr.keepMine);
      await expect.poll(() => computer.read(file)).toBe(`# Le quai\n\n${mine}\n`);
      await app.seesNo('.sc-document__message');
      expect(await app.writtenText()).toBe(`Le quai\n${mine}`);

      await app.canWrite('Quai');
      await inConflict(computer, app, file);
      await app.click('.sc-document__choice', fr.takeTheirs);
      await until('the other version', async () => (await app.writtenText()) === 'Le quai\nPersonne ne vint.');
      await app.seesNo('.sc-document__message');
      // The text goes on from there.
      await app.canWrite('Quai');
      await app.press('Control+End');
      await app.type(' Puis si.');
      await expect.poll(() => computer.read(file)).toBe('# Le quai\n\nPersonne ne vint. Puis si.\n');
      await app.close();
    },
    { onLinuxOnly: true },
  );
});
