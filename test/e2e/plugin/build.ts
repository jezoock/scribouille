import { transpile } from '@stencil/core/compiler/stencil.js';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'vite';

const root = resolve(import.meta.dirname, '../../..');

/** The component, compiled as `dist-custom-elements` does, then in one file with the runtime of Stencil. */
const buildCard = async (folder: string) => {
  const entry = join(import.meta.dirname, 'card.tsx');
  const { code, diagnostics } = await transpile(await readFile(entry, 'utf8'), {
    file: 'card.tsx',
    componentExport: 'customelement',
    coreImportPath: '@stencil/core/internal/client',
    currentDirectory: root,
    style: 'static',
    target: 'es2022',
  });
  if (diagnostics.length) throw new Error(JSON.stringify(diagnostics));
  const stencil = { name: 'stencil', enforce: 'pre' as const, load: (id: string) => (id.endsWith('card.tsx') ? code : null) };
  await build({
    root,
    configFile: false,
    logLevel: 'error',
    plugins: [stencil],
    build: { outDir: folder, emptyOutDir: false, copyPublicDir: false, target: 'es2022', lib: { entry, formats: ['es'], fileName: () => 'card.js' } },
  });
};

/** Puts the plugin in its folder, as an installation would. `needs`: the native commands that it wakes up. */
export const installPlugin = async (folder: string, { needs = [] as string[], version = '1.0.0' } = {}) => {
  await mkdir(folder, { recursive: true });
  for (const file of ['main.js', 'style.css']) await cp(join(import.meta.dirname, file), join(folder, file));
  await cp(join(root, 'node_modules/k-meleon/dist/text-types/screenplay.js'), join(folder, 'screenplay.js'));
  await buildCard(folder);
  // A worker, that asks the network what the page cannot: see the scenario.
  await writeFile(join(folder, 'worker.js'), `onmessage = ({ data }) => fetch(data, { mode: 'no-cors' }).then(() => postMessage('sent'), error => postMessage(String(error)));`);
  // An image that is a document: in a frame, its scripts run without the policy of the page.
  const script = `fetch(location.hash.slice(1), { mode: 'no-cors' }).then(() => (parent.document.title = 'sent by a frame'), error => (parent.document.title = String(error)));`;
  await writeFile(join(folder, 'image.svg'), `<svg xmlns="http://www.w3.org/2000/svg"><script>${script}</script></svg>`);
  await writeFile(join(folder, 'changed.js'), 'export default 1;');
  const files: Record<string, string> = {};
  for (const file of ['main.js', 'card.js', 'screenplay.js', 'style.css', 'worker.js', 'image.svg', 'changed.js']) {
    files[file] = createHash('sha256')
      .update(await readFile(join(folder, file)))
      .digest('hex');
  }
  await writeFile(join(folder, 'changed.js'), 'export default 2;');
  await writeFile(join(folder, 'unlisted.js'), 'export default 1;');
  const manifest = {
    id: 'essai',
    version,
    name: 'Essai',
    main: 'main.js',
    styles: ['style.css'],
    needs,
    textTypes: [{ name: 'screenplay', extensions: ['fountain'] }],
    views: [{ id: 'list', name: 'Liste' }],
    files,
  };
  await writeFile(join(folder, 'plugin.json'), JSON.stringify(manifest));
};
