import { describe, expect } from 'vitest';
import { fr } from '../../src/i18n/fr';
import { scenario } from './computer';

describe('writing', () => {
  scenario(
    'opens a folder at the first start, writes in a new document, and finds it all again',
    async computer => {
      await computer.write(computer.project('Roman', 'Notes.md'), '# Notes\n\nIl pleut.\n');
      const letter = computer.project('Roman', 'Lettre.md');

      const app = await computer.start();
      await app.sees('.sc-welcome__none', fr.noRecentProject);
      await app.click('.sc-welcome__body ds-trigger', fr.openFolder);
      await app.choosePath('Ouvrir un dossier', computer.project('Roman'));
      await app.sees('.ds-tree__label', 'Notes');

      await app.click('.sc-documents__header [data-action="new"]');
      await app.click('.sc-menu__item', fr.newDocument);
      await app.until('the field of the name', () => document.activeElement?.matches('.ds-tree__input'));
      await app.type('Lettre');
      await app.press('Enter');
      await app.canWrite('Lettre');
      expect(await computer.read(letter)).toBe('');

      await app.type("Il était une fois un été très bref, à l'ombre.");
      await expect.poll(() => computer.read(letter)).toBe("Il était une fois un été très bref, à l'ombre.\n");
      // The window closes before the pause that saves the text.
      await app.press('Enter');
      await app.type('Puis il neigea.');
      await app.closeAtOnce();
      expect(await computer.read(letter)).toBe("Il était une fois un été très bref, à l'ombre.\n\nPuis il neigea.\n");
      expect(await computer.read(computer.project('Roman', 'Notes.md'))).toBe('# Notes\n\nIl pleut.\n');

      const again = await computer.start();
      await again.sees('.ds-tree__label', 'Notes');
      await again.canWrite('Lettre');
      expect(await again.writtenText()).toBe("Il était une fois un été très bref, à l'ombre.\nPuis il neigea.");
      await again.close();
    },
    { onLinuxOnly: true },
  );

  scenario('writes in a document of a recent project, and loses nothing when the window closes', async computer => {
    const chapter = computer.project('Roman', 'Chapitre.md');
    // As an editor of Windows leaves it: what the user does not touch keeps its form.
    await computer.write(chapter, '\uFEFF# Le départ\r\n\r\nLe train partait à six heures.\r\n');
    await computer.hasOpened(computer.project('Roman'));

    const app = await computer.start();
    await app.click('.sc-welcome__project', 'Roman');
    await app.open('Chapitre');
    await app.press('Control+End');
    await app.type(' Jeanne aussi.');
    await expect.poll(() => computer.read(chapter)).toBe('\uFEFF# Le départ\r\n\r\nLe train partait à six heures. Jeanne aussi.\r\n');
    await app.press('Enter');
    await app.type('Il neigeait.');
    await app.closeAtOnce();
    expect(await computer.read(chapter)).toBe('\uFEFF# Le départ\r\n\r\nLe train partait à six heures. Jeanne aussi.\r\n\r\nIl neigeait.\r\n');
  });
});
