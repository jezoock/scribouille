// Writes src-tauri/target/LICENSES.txt: the licences of all that the installers contain, whatever the system.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';

const root = join(import.meta.dirname, '..');
const isLicence = name => /^(licen[cs]e|copying|copyright|notice|unlicense)/i.test(name);

/** The texts of a package. Their ends of lines are made the same, so that a text is seen as one of another package. */
const textsOf = folder =>
  readdirSync(folder, { withFileTypes: true })
    .filter(entry => entry.isFile() && isLicence(entry.name))
    .map(entry => readFileSync(join(folder, entry.name), 'utf8').replaceAll('\r\n', '\n').trim());

const packages = [];

// The page: the dependencies, and the runtime of Stencil, which is in every build.
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
for (const [path, { dev, devOptional, optional, peer }] of Object.entries(lock.packages)) {
  if (!path || ((dev || devOptional || optional || peer) && path !== 'node_modules/@stencil/core')) continue;
  const { name, version, license, homepage } = JSON.parse(readFileSync(join(root, path, 'package.json'), 'utf8'));
  packages.push({ name, version, license, source: homepage ?? `https://www.npmjs.com/package/${name}`, texts: textsOf(join(root, path)) });
}

// The program: what it is linked to, on any system, without what only builds or tests it.
const metadata = JSON.parse(
  execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--manifest-path', join(root, 'src-tauri/Cargo.toml')], {
    encoding: 'utf8',
    maxBuffer: 2 ** 28,
    stdio: ['ignore', 'pipe', 'inherit'],
  }),
);
const nodes = new Map(metadata.resolve.nodes.map(node => [node.id, node]));
const linked = new Set();
const follow = id => {
  if (linked.has(id)) return;
  linked.add(id);
  for (const { pkg, dep_kinds: kinds } of nodes.get(id).deps) if (kinds.some(({ kind }) => kind === null)) follow(pkg);
};
follow(metadata.resolve.root);
for (const { id, name, version, license, repository, source, authors, manifest_path: manifest } of metadata.packages) {
  if (id === metadata.resolve.root || !linked.has(id)) continue;
  const address = repository ?? (source?.startsWith('git+') ? source.slice(4).split(/[?#]/)[0] : `https://crates.io/crates/${name}/${version}`);
  packages.push({ name, version, license, source: address, authors, texts: textsOf(dirname(manifest)) });
}

const nameless = packages.filter(({ license, texts }) => !license && !texts.length);
if (nameless.length) throw new Error(`Without a licence: ${nameless.map(({ name }) => name).join(', ')}`);

packages.sort((a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en'));
/** The same text is there once, after the names of all those that have it. */
const byText = new Map();
for (const { name, version, texts } of packages) for (const text of texts) byText.set(text, [...(byText.get(text) ?? []), `${name} ${version}`]);

const line = '='.repeat(80);
const output = [
  readFileSync(join(root, 'LICENSE'), 'utf8').trim(),
  line,
  'Scribouille contains the software below, each under its own licence. The source code of each one is at the address after its name.',
  'mPlay3r is under the PolyForm Noncommercial License 1.0.0: Scribouille as a whole is for noncommercial use only.',
  packages
    .map(({ name, version, license, source, authors, texts }) => {
      // Some crates name their licence without its text: it is the usual one, given below for others.
      const by = !texts.length && authors?.length ? `, copyright ${authors.map(author => author.replace(/ *<.*>/, '')).join(', ')}` : '';
      return `${name} ${version} (${license ?? 'see below'}${by}) ${source}`;
    })
    .join('\n'),
  ...[...byText].flatMap(([text, names]) => [line, names.join(', '), text]),
];
mkdirSync(join(root, 'src-tauri/target'), { recursive: true });
writeFileSync(join(root, 'src-tauri/target/LICENSES.txt'), `${output.join('\n\n')}\n`);
process.stdout.write(`${packages.length} packages, ${byText.size} texts, ${packages.filter(({ texts }) => !texts.length).length} packages without a text\n`);
