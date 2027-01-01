// Builds a plugin of the repository, and signs it: node scripts/plugin.mjs <folder> [--key <private key>] [--out <folder>]
// The password of the key is asked, or in TAURI_SIGNING_PRIVATE_KEY_PASSWORD. Without a key, it is not signed. See docs/plugins.md.
import { createCompiler, loadConfig } from '@stencil/core/compiler';
import { createNodeLogger, createNodeSys } from '@stencil/core/sys/node';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { compile, NodePackageImporter } from 'sass';
import { build } from 'vite';

const root = join(import.meta.dirname, '..');

const { values, positionals } = parseArgs({ allowPositionals: true, options: { key: { type: 'string' }, out: { type: 'string', default: join(root, 'plugins/dist') } } });
if (positionals.length !== 1) throw new Error('Usage: node scripts/plugin.mjs <folder> [--key <private key>] [--out <folder>]');
const source = resolve(positionals[0]);
/** They are beside the sources. */
const tests = ['*.spec.ts', '*.spec.tsx', '*.browser.ts'].map(name => join(source, '**', name));
const manifest = JSON.parse(await readFile(join(source, 'plugin.json'), 'utf8'));
const folder = join(resolve(values.out), manifest.id, manifest.version);

/** The application has the components of its libraries: the plugin uses their tags. Its own copy would never be used, and weighs more than it. */
const refuseLibraries = {
  name: 'refuse-libraries',
  transform(_, id) {
    const [, library, path] = /[\\/]node_modules[\\/](dot-stash|k-meleon)[\\/](.*)/.exec(id) ?? [];
    if (library && !/^dist[\\/](text-types|labels)[\\/]/.test(path)) this.error(`${library}/${path} is in the application: use its elements by their tag`);
    return null;
  },
};

/** The only elements whose tag does not start with the id of their plugin: those of its library, by plugin. */
const libraryTags = { music: /^(mp-[a-z]+|mplay3r-app)$/ }[manifest.id];

/** The components, with the part of the runtime of Stencil that they use, and the module of the plugin (`index.ts`). Gives their entries. */
const buildComponents = async work => {
  // `files`: Stencil finds none by `include` out of its own folder, and then leaves the options out.
  await writeFile(
    join(work, 'tsconfig.json'),
    JSON.stringify({ extends: join(root, 'tsconfig.json'), compilerOptions: { types: [] }, files: [join(source, 'index.ts')], include: [source], exclude: tests }),
  );
  const logger = createNodeLogger();
  const sys = createNodeSys({ process, logger });
  const out = join(work, 'components');
  const { config, diagnostics } = await loadConfig({
    logger,
    sys,
    // For its Sass, and the options of the components.
    configPath: join(root, 'stencil.config.ts'),
    config: {
      namespace: manifest.id,
      srcDir: source,
      cacheDir: join(work, 'cache'),
      tsconfig: join(work, 'tsconfig.json'),
      globalStyle: null,
      bundles: [],
      // The library comes with the elements of the application, that it uses by their tag: not a second time.
      excludeComponents: libraryTags ? ['ds-*', 'km-*'] : [],
      watchExternalDirs: [],
      rollupPlugins: { before: [refuseLibraries] },
      outputTargets: [
        { type: 'dist-custom-elements', dir: out, externalRuntime: false, customElementsExportBehavior: 'auto-define-custom-elements', generateTypeDeclarations: false },
      ],
      logLevel: 'error',
    },
  });
  const compiler = await createCompiler(config);
  const results = await compiler.build();
  await compiler.destroy();
  const errors = [...diagnostics, ...results.diagnostics].filter(({ level }) => level === 'error');
  if (errors.length) throw new Error(errors.map(({ messageText, absFilePath }) => `${messageText} ${absFilePath ?? ''}`).join('\n'));
  // Beside `index.js` and what the entries share, a file for each component.
  const tags = (await readdir(out)).filter(file => file.endsWith('.js') && file !== 'index.js' && !file.startsWith('p-')).map(file => basename(file, '.js'));
  const foreign = tags.filter(tag => !tag.startsWith(`${manifest.id}-`) && !libraryTags?.test(tag));
  if (foreign.length) throw new Error(`The components of the plugin start with "${manifest.id}-": ${foreign.join(', ')}`);
  return ['index', ...tags].map(name => join(out, `${name}.js`));
};

// In the repository, and not in the folder of the system: on Windows, this one may be on another drive.
await mkdir(join(root, '.stencil'), { recursive: true });
const work = await mkdtemp(join(root, '.stencil/plugin-'));
try {
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });

  const hasComponents = (await readdir(source, { recursive: true })).some(file => file.endsWith('.tsx') && !file.endsWith('.spec.tsx'));
  const [index, ...components] = hasComponents ? await buildComponents(work) : [join(source, 'index.ts')];
  // Importing a component defines its element.
  const address = file => JSON.stringify(file.replaceAll('\\', '/'));
  const entry = join(work, 'main.js');
  await writeFile(entry, [...components.map(file => `import ${address(file)};`), `export { activate } from ${address(index)};`].join('\n'));
  await build({
    root,
    configFile: false,
    logLevel: 'warn',
    plugins: [refuseLibraries],
    build: {
      outDir: folder,
      emptyOutDir: false,
      copyPublicDir: false,
      target: 'es2022',
      lib: { entry, formats: ['es'], fileName: () => 'main.js' },
      rolldownOptions: { output: { codeSplitting: false, minify: true } },
    },
  });

  const style = ['style.scss', 'style.css'].map(file => join(source, file)).find(existsSync);
  if (style) {
    const { css } = compile(style, { style: 'compressed', loadPaths: [join(root, 'node_modules')], importers: [new NodePackageImporter(root)] });
    await writeFile(join(folder, 'style.css'), css);
  }

  const files = {};
  for (const file of (await readdir(folder)).sort()) {
    files[file] = createHash('sha256')
      .update(await readFile(join(folder, file)))
      .digest('hex');
  }
  const styles = style ? ['style.css'] : [];
  await writeFile(join(folder, 'plugin.json'), `${JSON.stringify({ ...manifest, main: 'main.js', styles, files }, null, 2)}\n`);
  if (values.key) {
    const tauri = join(root, 'node_modules/@tauri-apps/cli/tauri.js');
    execFileSync(process.execPath, [tauri, 'signer', 'sign', '--private-key-path', resolve(values.key), join(folder, 'plugin.json')], { stdio: ['inherit', 'ignore', 'inherit'] });
  }
  process.stdout.write(`${pathToFileURL(folder)}: ${Object.keys(files).join(', ')}\n`);
} finally {
  await rm(work, { recursive: true, force: true });
}
