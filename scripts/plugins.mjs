// Builds the official plugins of `plugins/`, in `plugins/dist/`, and their list as the page gets it (`list.json`): for the simulation, the
// browser tests and the end-to-end tests. They are not signed: node scripts/plugins.mjs. See "The official ones" in docs/plugins.md.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const plugins = join(import.meta.dirname, '../plugins');
const dist = join(plugins, 'dist');
await rm(dist, { recursive: true, force: true });
await mkdir(dist);

/** What Rust gives of a manifest: a list that is not there is empty. */
const nothing = { needs: [], views: [], bar: [], settings: [], welcome: [], shortcuts: [], editorPanels: [] };
const complete = manifest => ({
  ...nothing,
  ...manifest,
  textTypes: (manifest.textTypes ?? []).map(type => ({ shortcuts: [], ...type })),
  panels: (manifest.panels ?? []).map(panel => ({ under: false, shortcuts: [], ...panel })),
});

const names = (await readdir(plugins)).filter(name => existsSync(join(plugins, name, 'plugin.json'))).sort();
const list = await Promise.all(
  names.map(async folder => {
    await run(process.execPath, [join(import.meta.dirname, 'plugin.mjs'), join(plugins, folder)]);
    const { id, version, name } = JSON.parse(await readFile(join(plugins, folder, 'plugin.json'), 'utf8'));
    const manifest = JSON.parse(await readFile(join(dist, id, version, 'plugin.json'), 'utf8'));
    return { id, version, name, state: { kind: 'ready', manifest: complete(manifest) } };
  }),
);
await writeFile(join(dist, 'list.json'), JSON.stringify(list));
