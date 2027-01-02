// Fails when the application has what only the end-to-end tests may give it: their key, which anyone can sign a plugin with, or a variable
// that names another catalogue or other services. node scripts/release-keys.mjs [application]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

const root = join(import.meta.dirname, '..');
const binary = process.argv[2] ?? join(root, 'src-tauri/target/release', process.platform === 'win32' ? 'scribouille.exe' : 'scribouille');
const key = readFileSync(join(root, 'test/plugins/protects-nothing.key.pub'), 'utf8').trim();
if (key.length < 100) throw new Error('The key of the tests is missing');
const content = readFileSync(binary);
const found = [
  ['the key of the tests', key],
  // As in src-tauri/src/plugins/download.rs.
  ['the catalogue of the tests', 'SCRIBOUILLE_TEST_CATALOGUE'],
  // As in src-tauri/src/llm/online/mod.rs.
  ['the services of the tests', 'SCRIBOUILLE_TEST_SERVICES'],
].filter(([, text]) => content.includes(text));
if (found.length) throw new Error(`${binary} accepts ${found.map(([name]) => name).join(' and ')}: build it without the feature \`test-plugin-key\``);
process.stdout.write('The application has neither the key of the tests nor their catalogue and services\n');
