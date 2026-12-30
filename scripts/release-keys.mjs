// Fails when the application accepts the key of the tests, which anyone can sign a plugin with: node scripts/release-keys.mjs [application]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

const root = join(import.meta.dirname, '..');
const binary = process.argv[2] ?? join(root, 'src-tauri/target/release', process.platform === 'win32' ? 'scribouille.exe' : 'scribouille');
const key = readFileSync(join(root, 'test/plugins/protects-nothing.key.pub'), 'utf8').trim();
if (key.length < 100) throw new Error('The key of the tests is missing');
if (readFileSync(binary).includes(key)) throw new Error(`${binary} accepts the key of the tests: build it without the feature \`test-plugin-key\``);
process.stdout.write('The application does not have the key of the tests\n');
