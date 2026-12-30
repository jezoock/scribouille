import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { catalogue, sha256, sign } from './tools';

let folder: string;
let out: string;
let from: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'scribouille-catalogue-'));
  [out, from] = [join(folder, 'catalogue'), join(folder, 'plugins')];
});

afterEach(() => rm(folder, { recursive: true }));

const write = async (id: string, version: string, code = 'export const activate = () => {};') => {
  await mkdir(join(from, id), { recursive: true });
  const manifest = { id, version, api: 1, app: '0.1.0', name: `Essai ${id}`, description: 'Un essai', needs: ['git'] };
  await writeFile(join(from, id, 'plugin.json'), JSON.stringify(manifest));
  await writeFile(join(from, id, 'index.ts'), code);
};

const files = async () => (await readdir(out, { recursive: true })).map(file => file.replaceAll('\\', '/')).sort();
const published = async () => {
  const { signed, signature } = JSON.parse(await readFile(join(out, 'catalogue.json'), 'utf8')) as Record<'signed' | 'signature', string>;
  return { signature, ...(JSON.parse(signed) as { version: number; number: number; plugins: Record<string, unknown>[] }) };
};

it('is built by one, and signed by another who only needs the signer of Tauri', { timeout: 60_000 }, async () => {
  await write('columns', '1.0.0');
  // What `plugin.mjs` writes by default is not a plugin of the repository.
  await mkdir(join(from, 'dist'));
  expect(await catalogue('build', out, { from })).toMatch(/To sign:\n.*plugin\.json\n.*list\.json/);
  const [manifest, list] = [join(out, 'columns/1.0.0/plugin.json'), join(out, 'list.json')];
  await sign(manifest);
  // Nothing is published before everything is signed.
  await expect(catalogue('sign', out, { signed: false })).rejects.toThrow();
  expect(await files()).not.toContain('catalogue.json');
  await sign(list);
  const [signature, text] = await Promise.all([`${list}.sig`, list].map(file => readFile(file, 'utf8')));
  await catalogue('sign', out, { signed: false });

  expect(await files()).toEqual(['catalogue.json', 'columns', 'columns/1.0.0', 'columns/1.0.0/main.js', 'columns/1.0.0/plugin.json', 'columns/1.0.0/plugin.json.sig']);
  const size = (await readFile(manifest)).length + (await readFile(join(out, 'columns/1.0.0/main.js'))).length;
  const plugin = { id: 'columns', version: '1.0.0', api: 1, app: '0.1.0', name: 'Essai columns', description: 'Un essai', size, needs: ['git'] };
  expect(JSON.parse(text)).toEqual({ version: 1, number: 1, plugins: [plugin] });
  expect(await published()).toEqual({ signature, ...JSON.parse(text) });
});

it('grows with the new versions, and never changes one that is signed', { timeout: 60_000 }, async () => {
  await write('columns', '1.9.0');
  await write('music', '1.0.0');
  await catalogue('build', out, { from });
  await catalogue('sign', out);
  await cp(out, join(folder, 'before'), { recursive: true });

  // Forgotten: its version did not change.
  await write('music', '1.0.0', `export const activate = () => 'changed';`);
  expect(await catalogue('build', out, { from })).toContain('Nothing to publish');
  expect(await files()).not.toContain('list.json');

  await write('columns', '1.10.0');
  await catalogue('build', out, { from });
  await catalogue('sign', out);
  const { number, plugins } = await published();
  expect([number, plugins.map(({ id, version }) => [id, version])]).toEqual([
    2,
    [
      ['columns', '1.10.0'],
      ['music', '1.0.0'],
    ],
  ]);
  const hash = async (of: string, path: string) => sha256(await readFile(join(of, path)));
  for (const path of ['columns/1.9.0/plugin.json', 'columns/1.9.0/plugin.json.sig', 'music/1.0.0/main.js']) {
    expect(await hash(out, path)).toBe(await hash(join(folder, 'before'), path));
  }
});
