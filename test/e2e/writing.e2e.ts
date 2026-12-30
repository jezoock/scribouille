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

    // The keyboard is in its text at the next start, without a click.
    const again = await computer.start();
    await again.canWrite('Chapitre');
    await again.close();
  });

  scenario('goes from one project to another and back with the keyboard, and each text is in its own file', async computer => {
    const chapter = computer.project('Roman', 'Chapitre.md');
    const monday = computer.project('Journal', 'Lundi.md');
    await computer.write(chapter, 'Le train partait.\n');
    await computer.write(monday, 'Il pleut.\n');
    await computer.hasOpened(computer.project('Roman'), computer.project('Journal'));

    const app = await computer.start();
    const goTo = async (name: string) => {
      await app.press('Control+Shift+O');
      await app.until('the chooser, with the keyboard', () => document.activeElement?.matches('.sc-projects__search'));
      await app.type(name);
      await app.sees('.sc-projects__option[aria-selected="true"]', name);
      await app.press('Enter');
      await app.sees('.sc-app__switcher', name);
    };

    await app.click('.sc-welcome__project', 'Roman');
    await app.open('Chapitre');
    await app.press('Control+End');
    await app.type(' Jeanne aussi.');
    // Before the pause that saves the text.
    await goTo('Journal');
    await app.open('Lundi');
    await app.press('Control+End');
    await app.type(' On reste.');
    await goTo('Roman');
    // Its tab is back, with the keyboard in its text.
    await app.canWrite('Chapitre');
    await app.press('Control+End');
    await app.type(' Elle part.');
    await expect.poll(() => computer.read(chapter)).toBe('Le train partait. Jeanne aussi. Elle part.\n');
    expect(await computer.read(monday)).toBe('Il pleut. On reste.\n');
    await app.close();
  });
});
