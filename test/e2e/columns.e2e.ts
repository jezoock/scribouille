import { join } from 'node:path';
import { describe, expect } from 'vitest';
import { installOfficial } from '../plugins/tools';
import { scenario, type Application } from './computer';
import { until } from './webdriver';

const showColumns = 'Control+Shift+L';

/** The active card, with the keyboard and its text unfolded. */
const isOn = (app: Application, path: string, text: string) =>
  app.until(
    `the keyboard on the card of “${path}”, with “${text}”`,
    (path, text) => {
      const card = document.querySelector<HTMLColumnsCardElement>('columns-card.--active');
      const page = card?.querySelector<HTMLElement>('.columns-card__page .km-editor__content');
      return card === document.activeElement && card?.entry.path === path && !!page?.checkVisibility() && page.innerText.includes(text);
    },
    path,
    text,
  );

describe('the columns', () => {
  scenario('show the whole project, go through it with the keyboard, and open a document', async computer => {
    const project = computer.project('Roman');
    for (const [path, text] of Object.entries({
      'Partie 1.md': '# Le sel\n\nMaëlle arrive.\n',
      'Partie 1/Chapitre 1.md': '# La cabane\n\nLa clé, puis **la porte**.\n',
      'Partie 1/Chapitre 2.md': '# L’écluse\n\nAnselme arriva le mardi.\n',
      'Notes/Lieux.txt': 'L’île\n',
      // Another order than the one of the names.
      '.scribouille/project.json': JSON.stringify({ version: 1, tags: {}, entries: { 'Partie 1.md': { rank: 'b' }, 'Partie 1/Chapitre 2.md': { rank: 'b' } } }),
    }))
      await computer.write(join(project, path), text);
    await computer.hasOpened(project);
    await installOfficial(computer.pluginsFolder, 'columns');

    const app = await computer.start();
    await app.click('.sc-welcome__project');
    await app.open('Partie 1');
    await app.press(showColumns);
    await isOn(app, 'Partie 1.md', 'Maëlle arrive.');
    expect(await app.run(() => [...document.querySelectorAll('columns-card')].map(({ entry }) => entry.name))).toEqual(['Partie 1', 'Notes', 'Chapitre 2', 'Chapitre 1', 'Lieux']);

    await app.press('ArrowRight');
    await isOn(app, 'Partie 1/Chapitre 2.md', 'Anselme arriva le mardi.');
    await app.press('ArrowDown');
    await isOn(app, 'Partie 1/Chapitre 1.md', 'La clé, puis la porte.');
    await computer.write(join(project, 'Partie 1/Chapitre 1.md'), '# La cabane\n\nUne autre main.\n');
    await isOn(app, 'Partie 1/Chapitre 1.md', 'Une autre main.');

    await app.press('Enter');
    await app.canWrite('Chapitre 1');
    await app.press('Control+End');
    await app.type(' Puis la mienne.');
    await app.press(showColumns);
    await isOn(app, 'Partie 1/Chapitre 1.md', 'Une autre main. Puis la mienne.');
    await app.press('ArrowUp');
    await isOn(app, 'Partie 1/Chapitre 2.md', 'Anselme arriva le mardi.');
    await until('the place of the user on the disk', () => computer.keeps('{"path":"Partie 1/Chapitre 2.md","inView":true}'));
    await app.close();
    expect(await computer.read(join(project, 'Partie 1/Chapitre 1.md'))).toBe('# La cabane\n\nUne autre main. Puis la mienne.\n');

    const again = await computer.start();
    await isOn(again, 'Partie 1/Chapitre 2.md', 'Anselme arriva le mardi.');
    await again.press('ArrowLeft');
    await isOn(again, 'Partie 1.md', 'Maëlle arrive.');
    await again.press('Enter');
    await again.canWrite('Partie 1');
    await again.close();
  });
});
