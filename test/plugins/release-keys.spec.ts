import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');

/** What the script says of an application that has these texts. The scenarios give it the real one. */
const check = async (...texts: string[]) => {
  const folder = await mkdtemp(join(tmpdir(), 'scribouille-release-'));
  try {
    const binary = join(folder, 'application');
    await writeFile(binary, ['\0\u00ff', ...texts, '\0'].join('\0'));
    return await promisify(execFile)(process.execPath, [join(root, 'scripts/release-keys.mjs'), binary]);
  } finally {
    await rm(folder, { recursive: true });
  }
};

it('stops a release that has the key of the tests, or the variable of their catalogue', async () => {
  const key = (await readFile(join(import.meta.dirname, 'protects-nothing.key.pub'), 'utf8')).trim();
  const source = await readFile(join(root, 'src-tauri/src/plugins/download.rs'), 'utf8');
  const variable = /OF_THE_TESTS: &str = "(\w+)"/.exec(source)![1];
  await check('scribouille');
  await expect(check(key)).rejects.toThrow('accepts the key of the tests:');
  await expect(check(variable)).rejects.toThrow('accepts the catalogue of the tests:');
});
