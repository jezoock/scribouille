// Makes or completes the catalogue of the plugins, in two steps that two persons can do. See "Publishing" in docs/plugins.md.
//   node scripts/catalogue.mjs build                      builds the new versions of `plugins/`, and writes the list to sign
//   node scripts/catalogue.mjs sign [--key <private key>]  signs what is not signed yet, and makes `catalogue.json`
// Without a key, `sign` takes the signatures made with `npx tauri signer sign`. A version that is signed never changes again.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

const root = join(import.meta.dirname, '..');
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { key: { type: 'string' }, from: { type: 'string', default: join(root, 'plugins') }, out: { type: 'string', default: join(root, 'catalogue') } },
});
const [step] = positionals;
if (positionals.length !== 1 || !['build', 'sign'].includes(step)) throw new Error('Usage: node scripts/catalogue.mjs build | sign [--key <private key>]');

const out = resolve(values.out);
const published = join(out, 'catalogue.json');
/** What the owner signs, until `catalogue.json` has it. */
const list = join(out, 'list.json');
const signatureOf = file => `${file}.sig`;
const say = text => process.stdout.write(`${text}\n`);
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));
const foldersOf = async folder => (existsSync(folder) ? (await readdir(folder, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(({ name }) => name) : []);

const build = async () => {
  const from = resolve(values.from);
  for (const name of await foldersOf(from)) {
    const source = join(from, name);
    if (!existsSync(join(source, 'plugin.json'))) continue;
    const { id, version } = await readJson(join(source, 'plugin.json'));
    if (existsSync(signatureOf(join(out, id, version, 'plugin.json')))) continue;
    execFileSync(process.execPath, [join(root, 'scripts/plugin.mjs'), source, '--out', out], { stdio: 'inherit' });
  }
};

const isNewer = (one, other) => {
  const [a, b] = [one, other].map(version => version.split('.').map(Number));
  const place = a.findIndex((number, index) => number !== b[index]);
  return a[place] > b[place];
};

/** The last version of each plugin. */
const manifests = async () => {
  const files = [];
  for (const id of (await foldersOf(out)).sort()) {
    const [last] = (await foldersOf(join(out, id))).sort((one, other) => (isNewer(one, other) ? -1 : 1));
    if (last) files.push(join(out, id, last, 'plugin.json'));
  }
  return files;
};

const describe = async file => {
  const { id, version, api, app, name, description, needs = [], files } = await readJson(file);
  const sizes = await Promise.all([file, ...Object.keys(files).map(path => join(file, '..', path))].map(async path => (await stat(path)).size));
  return { id, version, api, app, name, description, size: sizes.reduce((total, size) => total + size), needs };
};

/** Writes the list to sign, with the next number, unless the catalogue already says the same. */
const writeList = async files => {
  const last = existsSync(published) ? JSON.parse((await readJson(published)).signed) : { number: 0, plugins: [] };
  const plugins = await Promise.all(files.map(describe));
  const text = `${JSON.stringify({ version: 1, number: last.number + 1, plugins }, null, 2)}\n`;
  const isPublished = JSON.stringify(plugins) === JSON.stringify(last.plugins);
  if (!isPublished && existsSync(list) && (await readFile(list, 'utf8')) === text) return true;
  await Promise.all([list, signatureOf(list)].map(file => rm(file, { force: true })));
  if (!isPublished) await writeFile(list, text);
  return !isPublished;
};

const sign = file => {
  const tauri = join(root, 'node_modules/@tauri-apps/cli/tauri.js');
  execFileSync(process.execPath, [tauri, 'signer', 'sign', '--private-key-path', resolve(values.key), file], { stdio: ['inherit', 'ignore', 'inherit'] });
  say(`Signed: ${relative(root, file)}`);
};

if (step === 'build') await build();
const files = await manifests();
const isNew = await writeList(files);
const toSign = () => [...files, ...(isNew ? [list] : [])].filter(file => !existsSync(signatureOf(file)));
if (step === 'sign' && values.key) toSign().forEach(sign);

const left = toSign();
if (left.length) say(`To sign:\n${left.map(file => `  ${relative(root, file)}`).join('\n')}`);
else if (step === 'sign' && isNew) {
  const [signed, signature] = await Promise.all([list, signatureOf(list)].map(file => readFile(file, 'utf8')));
  await writeFile(published, `${JSON.stringify({ signed, signature: signature.trim() }, null, 2)}\n`);
  await Promise.all([list, signatureOf(list)].map(file => rm(file)));
  say(`The catalogue is ready: ${relative(root, published)}`);
} else if (!isNew) say('Nothing to publish');
if (step === 'sign' && left.length) process.exitCode = 1;
