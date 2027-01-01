import { execFile } from 'node:child_process';
import { chmod, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect } from 'vitest';
import { fr as texts } from '../../plugins/github/fr';
import { fr } from '../../src/i18n/fr';
import { installOfficial } from '../plugins/tools';
import { scenario, type Application, type Computer } from './computer';
import { until } from './webdriver';

declare global {
  interface Window {
    __TAURI_INTERNALS__: { invoke(command: string, parameters?: unknown): Promise<unknown> };
  }
}

const run = promisify(execFile);

/** Git as the other computer uses it, without the settings of who runs the tests. */
const git = async (folder: string, ...options: string[]) => {
  const who = ['-c', 'user.name=Autre ordinateur', '-c', 'user.email=autre@example.org', '-c', 'core.quotePath=false'];
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  return (await run('git', ['-C', folder, ...who, ...options], { env })).stdout.trim();
};

/** A path of this computer, for the shell that git brings on Windows: `/c/Users`. */
const inShell = (path: string) => (process.platform === 'win32' ? `/${path[0].toLowerCase()}${path.slice(2).replaceAll('\\', '/')}` : path);

/**
 * A bare repository of the disk, in the place of `moi/roman` on GitHub. The git of the user takes the addresses of GitHub there, through
 * a program that plays the role of ssh: it starts here what git asks to the other side.
 */
const makeGithub = async (computer: Computer) => {
  const github = join(computer.outside, 'github');
  const repository = join(github, 'moi', 'roman.git');
  await run('git', ['init', '--quiet', '--bare', '--initial-branch=main', repository]);
  const ssh = join(computer.outside, 'ssh');
  await computer.write(ssh, '#!/bin/sh\nfor last; do :; done\nexec sh -c "$last"\n');
  await chmod(ssh, 0o755);
  const config = join(computer.home, '.gitconfig');
  await computer.write(
    config,
    `[user]\n\tname = Cet ordinateur\n\temail = ici@example.org\n[safe]\n\tdirectory = *\n[core]\n\tsshCommand = ${inShell(ssh)}\n[url "ssh://github.test${inShell(github)}/"]\n\tinsteadOf = https://github.com/\n`,
  );
  // On Windows, the home folder of the scenario is not the one of the system.
  computer.environment.GIT_CONFIG_GLOBAL = config;
  return repository;
};

/** A project that the application linked before: what it asks to git is the same. Its question cannot be answered on Windows. */
const makeLinked = async (computer: Computer) => {
  const folder = computer.project('Roman');
  await computer.write(join(folder, 'Gare.md'), '# La gare\n\nLe train partait à six heures.\n');
  await git(folder, 'init', '--quiet', '--template=', '--initial-branch=main');
  await git(folder, 'remote', 'add', '--', 'origin', 'https://github.com/moi/roman.git');
  await computer.hasOpened(folder);
  return folder;
};

/** What the other computer sends. */
const sendsFromElsewhere = async (computer: Computer, github: string, files: Record<string, string>) => {
  const other = join(computer.outside, 'other');
  await git(computer.outside, 'clone', '--quiet', github, other);
  for (const [file, text] of Object.entries(files)) await computer.write(join(other, file), text);
  await git(other, 'add', '--all');
  await git(other, 'commit', '--quiet', '--message', 'Sept heures');
  await git(other, 'push', '--quiet');
};

/** Every file of `.git`, to the byte. */
const contentOfGit = async (project: string) => {
  const folder = join(project, '.git');
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const files = entries.filter(entry => entry.isFile()).map(({ parentPath, name }) => join(parentPath, name));
  return Object.fromEntries(await Promise.all(files.sort().map(async file => [file, await readFile(file, 'base64')] as const)));
};

/** Turns the plugin on or off in the settings, and closes them. */
const turns = async (app: Application, isOn: boolean) => {
  await app.click('[data-settings]');
  await app.click('#sc-settings-tab-plugins');
  await app.reloads(() => app.click('sc-settings-plugins [data-plugin="github"] [role="switch"]'));
  await app.sees('.sc-settings-plugins__news', fr.settings.plugins.wasTurned('GitHub', isOn));
  await app.press('Escape');
  await app.seesNo('sc-settings dialog');
};

const askStatus = (app: Application) =>
  app.run(async () => {
    const { invoke } = window.__TAURI_INTERNALS__;
    const [{ id }] = (await invoke('project_recent')) as { id: string }[];
    return invoke('git_status', { project: id }).then(
      status => status,
      reason => reason as unknown,
    );
  });

/** Without the plugin: nothing of it, git sleeps, and the project is written as any other, with its `.git` as it was. */
const worksWithout = async (computer: Computer, app: Application, project: string, before: Record<string, string>) => {
  await app.sees('.ds-tree__label', 'Gare');
  await app.until('a page without GitHub', () => !document.querySelector('github-strip, .sc-app__under, [data-waiting]'));
  expect(await askStatus(app)).toEqual({ code: 'asleep', need: 'git' });
  await app.open('Gare');
  await app.press('Control+End');
  await app.type(' Sans GitHub.');
  await until('the text on the disk', async () => (await computer.read(join(project, 'Gare.md'))).includes('Sans GitHub.'));
  expect(await contentOfGit(project)).toEqual(before);
};

describe('GitHub', () => {
  scenario('shows a project that is linked, and leaves it as it is while its plugin is turned off', async computer => {
    await makeGithub(computer);
    const project = await makeLinked(computer);
    await installOfficial(computer.pluginsFolder, 'github');
    const app = await computer.start();
    await app.click('.sc-welcome__project');
    await app.sees('.github__state', texts.toSend);
    await app.sees('github-strip', texts.repository('moi/roman'));
    expect(await askStatus(app)).toMatchObject({ kind: 'repository', changes: 1 });

    const before = await contentOfGit(project);
    await turns(app, false);
    await worksWithout(computer, app, project, before);
    await turns(app, true);
    await app.sees('.github__state', texts.toSend);
    await app.sees('github-strip', texts.repository('moi/roman'));
    await app.close();
  });

  scenario('synchronises, and keeps a choice that waits while its plugin is turned off', async computer => {
    const github = await makeGithub(computer);
    const project = await makeLinked(computer);
    await installOfficial(computer.pluginsFolder, 'github');
    const app = await computer.start();
    await app.click('.sc-welcome__project');
    await app.click('.github__sync');
    await app.sees('.github__state', texts.upToDate);
    expect(await git(github, 'show', 'main:Gare.md')).toBe('# La gare\n\nLe train partait à six heures.');

    await sendsFromElsewhere(computer, github, { 'Gare.md': '# La gare\n\nLe train partait à sept heures.\n' });
    await app.open('Gare');
    await app.press('Control+End');
    await app.type(' Trop tard.');
    await app.click('.github__sync');
    await app.sees('.github__state', texts.waiting(1));

    const before = await contentOfGit(project);
    await turns(app, false);
    await worksWithout(computer, app, project, before);
    await turns(app, true);
    await app.sees('.github__state', texts.waiting(1));
    await app.click('.github__choice', 'Gare');
    await app.sees('github-choice', 'sept');
    await app.sees('github-choice', 'Trop tard. Sans GitHub.');
    await app.click('[data-choice="mine"]');
    await app.sees('.github__state', texts.upToDate);
    expect(await git(github, 'show', 'main:Gare.md')).toBe('# La gare\n\nLe train partait à six heures. Trop tard. Sans GitHub.');
    expect(await git(github, 'fsck')).toBe('');
    await app.close();
  });

  scenario(
    'links a project, synchronises it, and lets the user choose between two versions of a document',
    async computer => {
      const github = await makeGithub(computer);
      const file = computer.project('Roman', 'Gare.md');
      const ending = computer.project('Roman', 'Fin.md');
      await computer.write(file, '# La gare\n\nLe train partait à six heures.\n');
      await computer.write(ending, '# Fin\n\nIl neige.\n');
      await computer.hasOpened(computer.project('Roman'));
      await installOfficial(computer.pluginsFolder, 'github');
      const app = await computer.start();
      await app.click('.sc-welcome__project');

      await app.click('.github__offer');
      await app.until('the field of the repository', () => document.activeElement?.matches('github-link input'));
      await app.type('moi/roman');
      await app.press('Enter');
      await app.answer('Lier à un dépôt GitHub', true);
      await app.sees('github-link', texts.linked('moi/roman'));
      // Nothing is sent before the user asks.
      expect(await git(github, 'branch', '--list')).toBe('');
      await app.click('github-link [data-answer="confirm"]');
      await app.sees('.github__state', texts.upToDate);
      expect(await git(github, 'show', 'main:Gare.md')).toBe('# La gare\n\nLe train partait à six heures.');

      // Both sides change the same line, and the other one a document of its own.
      await sendsFromElsewhere(computer, github, { 'Gare.md': '# La gare\n\nLe train partait à sept heures.\n', 'Suite.md': '# Suite\n' });
      await app.open('Gare');
      await app.press('Control+End');
      await app.type(' Trop tard.');

      await app.click('.github__sync');
      await app.click('.github__choice', 'Gare');
      await app.sees('github-choice', 'sept');
      // The user has their version until the choice.
      expect(await computer.read(file)).toBe('# La gare\n\nLe train partait à six heures. Trop tard.\n');
      await app.click('[data-choice="theirs"]');
      await app.sees('.github__state', texts.upToDate);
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
