import { execFile } from 'node:child_process';
import { chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect } from 'vitest';
import { fr } from '../../src/i18n/fr';
import { scenario, type Computer } from './computer';

const texts = fr.github;
const run = promisify(execFile);

/** Git as the other computer uses it, without the settings of who runs the tests. */
const git = async (folder: string, ...options: string[]) => {
  const who = ['-c', 'user.name=Autre ordinateur', '-c', 'user.email=autre@example.org', '-c', 'core.quotePath=false'];
  const env = { PATH: '/usr/bin:/bin', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  return (await run('git', ['-C', folder, ...who, ...options], { env })).stdout.trim();
};

/**
 * A bare repository of the disk, in the place of `moi/roman` on GitHub. The git of the user takes the addresses of GitHub there, through
 * a program that plays the role of ssh: it starts here what git asks to the other side.
 */
const makeGithub = async (computer: Computer) => {
  const github = join(computer.outside, 'github');
  const repository = join(github, 'moi/roman.git');
  await run('git', ['init', '--quiet', '--bare', '--initial-branch=main', repository]);
  const ssh = join(computer.outside, 'ssh');
  await computer.write(ssh, '#!/bin/sh\nfor last; do :; done\nexec sh -c "$last"\n');
  await chmod(ssh, 0o755);
  await computer.write(
    join(computer.home, '.gitconfig'),
    `[user]\n\tname = Cet ordinateur\n\temail = ici@example.org\n[core]\n\tsshCommand = ${ssh}\n[url "ssh://github.test${github}/"]\n\tinsteadOf = https://github.com/\n`,
  );
  return repository;
};

describe('GitHub', () => {
  scenario(
    'links a project, synchronises it, and lets the user choose between two versions of a document',
    async computer => {
      const github = await makeGithub(computer);
      const file = computer.project('Roman', 'Gare.md');
      const ending = computer.project('Roman', 'Fin.md');
      await computer.write(file, '# La gare\n\nLe train partait à six heures.\n');
      await computer.write(ending, '# Fin\n\nIl neige.\n');
      await computer.hasOpened(computer.project('Roman'));
      const app = await computer.start();
      await app.click('.sc-welcome__project');

      await app.click('.sc-github__offer');
      await app.until('the field of the repository', () => document.activeElement?.matches('sc-github-link input'));
      await app.type('moi/roman');
      await app.press('Enter');
      await app.answer('Lier à un dépôt GitHub', true);
      await app.sees('sc-github-link', texts.linked('moi/roman'));
      // Nothing is sent before the user asks.
      expect(await git(github, 'branch', '--list')).toBe('');
      await app.click('sc-github-link [data-answer="confirm"]');
      await app.sees('.sc-github__state', texts.upToDate);
      expect(await git(github, 'show', 'main:Gare.md')).toBe('# La gare\n\nLe train partait à six heures.');

      // Both sides change the same line, and the other one a document of its own.
      const other = join(computer.outside, 'other');
      await git(computer.outside, 'clone', '--quiet', github, other);
      await computer.write(join(other, 'Gare.md'), '# La gare\n\nLe train partait à sept heures.\n');
      await computer.write(join(other, 'Suite.md'), '# Suite\n');
      await git(other, 'add', '--all');
      await git(other, 'commit', '--quiet', '--message', 'Sept heures');
      await git(other, 'push', '--quiet');
      await app.open('Gare');
      await app.press('Control+End');
      await app.type(' Trop tard.');

      await app.click('.sc-github__sync');
      await app.click('.sc-github__choice', 'Gare');
      await app.sees('sc-github-choice', 'sept');
      // The user has their version until the choice.
      expect(await computer.read(file)).toBe('# La gare\n\nLe train partait à six heures. Trop tard.\n');
      await app.click('[data-choice="theirs"]');
      await app.sees('.sc-github__state', texts.upToDate);
      expect(await computer.read(file)).toBe('# La gare\n\nLe train partait à sept heures.\n');
      expect(await computer.read(computer.project('Roman', 'Suite.md'))).toBe('# Suite\n');
      await app.sees('.ds-tree__label', 'Suite');
      expect(await app.writtenText()).toBe('La gare\nLe train partait à sept heures.');

      // Both sides have the same history, with the version that was refused in it.
      expect(await git(computer.project('Roman'), 'rev-parse', 'main')).toBe(await git(github, 'rev-parse', 'main'));
      expect(await git(github, 'log', '--full-history', '--format=%an', 'main', '--', 'Gare.md')).toContain('Autre ordinateur');
      expect(await git(github, 'log', '--all', '--format=%an: %s', '-S', 'Trop tard')).toContain('Cet ordinateur');
      expect(await git(github, 'show', 'main:Gare.md')).toBe('# La gare\n\nLe train partait à sept heures.');
      expect(await git(github, 'fsck')).toBe('');
      await app.close();
    },
    { onLinuxOnly: true },
  );
});
