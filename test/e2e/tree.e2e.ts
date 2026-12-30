import { readdir } from 'node:fs/promises';
import { describe, expect } from 'vitest';
import { fr } from '../../src/i18n/fr';
import { scenario, type Application } from './computer';

/** The nodes that are shown, in their order. */
const nodes = (app: Application) => app.run(() => [...document.querySelectorAll('.ds-tree__item')].map(item => item.getAttribute('data-key')));

/** Puts the keyboard on a node, without opening it. */
const focus = (app: Application, path: string) =>
  app.until(
    `the keyboard on ${path}`,
    key => {
      const node = [...document.querySelectorAll<HTMLElement>('.ds-tree__item')].find(item => item.getAttribute('data-key') === key);
      if (document.activeElement !== node) node?.focus();
      return !!node && document.activeElement === node && performance.now() - window.movedAt > 50;
    },
    path,
  );

describe('the tree', () => {
  scenario(
    'gives a child to a document, and keeps the order made with the keyboard',
    async computer => {
      const folder = computer.project('Roman');
      for (const name of ['Un', 'Deux', 'Trois']) await computer.write(computer.project('Roman', `${name}.md`), `${name}.\n`);
      await computer.hasOpened(folder);
      const files = async () => (await readdir(folder, { recursive: true })).sort();

      const app = await computer.start();
      await app.click('.sc-welcome__project', 'Roman');
      await app.open('Un');
      expect(await files()).toEqual(['Deux.md', 'Trois.md', 'Un.md']);

      await app.click('.sc-documents__header [data-action="actions"]');
      await app.click('.sc-menu__item', fr.newInside);
      await app.until('the field of the name', () => document.activeElement?.matches('.ds-tree__input'));
      await app.type('Le train');
      await app.press('Enter');
      await app.canWrite('Le train');
      await app.type('Il partait à six heures.');
      await expect.poll(() => computer.read(computer.project('Roman', 'Un', 'Le train.md'))).toBe('Il partait à six heures.\n');

      expect(await nodes(app)).toEqual(['Deux.md', 'Trois.md', 'Un.md', 'Un/Le train.md']);
      await focus(app, 'Un.md');
      await app.press('Alt+ArrowUp');
      await expect.poll(() => nodes(app)).toEqual(['Deux.md', 'Un.md', 'Un/Le train.md', 'Trois.md']);
      await focus(app, 'Deux.md');
      await app.press('Control+x');
      await focus(app, 'Trois.md');
      await app.press('Control+v');
      const order = ['Un.md', 'Un/Le train.md', 'Trois.md', 'Deux.md'];
      await expect.poll(() => nodes(app)).toEqual(order);
      await app.close();

      const project = ['.scribouille', '.scribouille/project.json'];
      expect(await files()).toEqual([...project, 'Deux.md', 'Trois.md', 'Un', 'Un.md', 'Un/Le train.md']);
      for (const name of ['Un', 'Deux', 'Trois']) expect(await computer.read(computer.project('Roman', `${name}.md`))).toBe(`${name}.\n`);

      const again = await computer.start();
      await again.canWrite('Le train');
      expect(await nodes(again)).toEqual(order);
      await again.close();
    },
    { onLinuxOnly: true },
  );
});
