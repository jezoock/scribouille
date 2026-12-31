import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = resolve(import.meta.dirname, '../..');
const key = join(import.meta.dirname, 'protects-nothing.key');
// The key has no password.
const env = { ...process.env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '' };

export const sampleFolder = join(import.meta.dirname, 'sample');

/** Builds a plugin of the repository as its owner does: gives what the script said. */
export const buildPlugin = async (folder: string, out: string) =>
  (await run(process.execPath, [join(root, 'scripts/plugin.mjs'), folder, '--key', key, '--out', out], { env })).stdout;

/** Installs an official plugin, that `npm run build` made, beside the others: only its signature is new. */
export const installOfficial = async (plugins: string, id: string) => {
  const { version } = JSON.parse(await readFile(join(root, 'plugins', id, 'plugin.json'), 'utf8')) as { version: string };
  const folder = join(plugins, id, version);
  await cp(join(root, 'plugins/dist', id, version), folder, { recursive: true });
  await sign(join(folder, 'plugin.json'));
  const file = join(plugins, 'installed.json');
  const before = existsSync(file) ? (JSON.parse(await readFile(file, 'utf8')) as { plugins: object }).plugins : {};
  await writeFile(file, JSON.stringify({ version: 1, plugins: { ...before, [id]: { version, on: true } } }));
};

/** Does a step of the publication, as its owner does. */
export const catalogue = async (step: 'build' | 'sign', out: string, options: { from?: string; signed?: boolean } = {}) => {
  const { from, signed = step === 'sign' } = options;
  const args = [join(root, 'scripts/catalogue.mjs'), step, '--out', out, ...(from ? ['--from', from] : []), ...(signed ? ['--key', key] : [])];
  return (await run(process.execPath, args, { env })).stdout;
};

export const sign = (file: string) => run(process.execPath, [join(root, 'node_modules/@tauri-apps/cli/tauri.js'), 'signer', 'sign', '--private-key-path', key, file], { env });

export const sha256 = (content: string | Uint8Array) => createHash('sha256').update(content).digest('hex');

/** Writes a signed plugin of a few files, `main.js` first, without a build. */
export const writePlugin = async (plugins: string, id: string, files: Record<string, string>, fields: object = {}) => {
  const folder = join(plugins, id, '1.0.0');
  for (const [file, content] of Object.entries(files)) {
    await mkdir(dirname(join(folder, file)), { recursive: true });
    await writeFile(join(folder, file), content);
  }
  const hashes = Object.fromEntries(Object.entries(files).map(([file, content]) => [file, sha256(content)]));
  const manifest = { id, version: '1.0.0', api: 1, app: '0.1.0', name: `Essai ${id}`, description: 'Un essai', main: 'main.js', files: hashes, ...fields };
  await writeFile(join(folder, 'plugin.json'), JSON.stringify(manifest));
  await sign(join(folder, 'plugin.json'));
  return folder;
};

/** Says which plugins are installed, all of them on. */
export const writeInstalled = async (plugins: string, ...ids: string[]) => {
  const installed = Object.fromEntries(ids.map(id => [id, { version: '1.0.0', on: true }]));
  await writeFile(join(plugins, 'installed.json'), JSON.stringify({ version: 1, plugins: installed }));
};

export const readManifest = async (folder: string) => JSON.parse(await readFile(join(folder, 'plugin.json'), 'utf8')) as { files: Record<string, string>; styles: string[] };
