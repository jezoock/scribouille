import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Config } from '@stencil/core';
import type { Plugin } from '@stencil/core/internal';
import { NodePackageImporter, compileString } from 'sass';

/**
 * Compiles the SCSS with the current API of Sass, which knows the `pkg:` URLs (`pkg:dot-stash/scss/engine`). Not @stencil/sass: it
 * uses the legacy API, without `pkg:`, where a relative `@use './modes'` of this theme and one of the theme of k-meleon are the same
 * module, so that one of the two files is silently left out.
 */
const sass = (): Plugin => ({
  name: 'sass',
  pluginType: 'css',
  transform(source, fileName, context) {
    if (!fileName.endsWith('.scss')) return null;
    const id = fileName.replace(/\.scss$/, '.css');
    try {
      // `node_modules` is a load path: the theme of k-meleon finds the engine of dot-stash there (the same file as with `pkg:`).
      const { css, loadedUrls } = compileString(source, {
        url: pathToFileURL(fileName),
        loadPaths: [join(__dirname, 'node_modules')],
        importers: [new NodePackageImporter(__dirname)],
      });
      return { id, code: css, dependencies: loadedUrls.map(url => context.sys.normalizePath(fileURLToPath(url))) };
    } catch (error) {
      context.diagnostics.push({ level: 'error', type: 'css', language: 'scss', header: 'Sass error', absFilePath: fileName, messageText: String(error), lines: [] });
      return { id, code: '' };
    }
  },
});

/** TRIAL (T26): the types of text that the application does not have, which only plugins give. */
const withoutTextTypes = {
  name: 'without-text-types',
  resolveId: (source: string) => (/types\/(screenplay|html|rtf)(\/index\.js)?$/.test(source) ? '\0no-text-type' : null),
  load: (id: string) => (id === '\0no-text-type' ? 'export const screenplay = undefined;' : null),
};

export const config: Config = {
  rollupPlugins: { before: [withoutTextTypes] },
  namespace: 'scribouille',
  srcDir: './src',
  // tsconfig.json without the tests: the build compiles every TypeScript file of the program it gets.
  tsconfig: 'tsconfig.build.json',
  // The theme of the application, of dot-stash and of k-meleon, in one stylesheet: www/build/scribouille.css.
  globalStyle: './scss/index.scss',
  watchExternalDirs: ['./scss'],
  // The content security policy is `script-src 'self'`: every script stays a file.
  allowInlineScripts: false,
  // The options the light DOM components of dot-stash and k-meleon are built with.
  extras: {
    appendChildSlotFix: true,
    cloneNodeFix: true,
  },
  // The player is in a chunk of its own, which the page loads once it is displayed (`sc-app`). Without this, Stencil puts every
  // component of the application in one.
  bundles: [{ components: ['sc-music', 'mplay3r-app', 'mp-equalizer', 'mp-header', 'mp-playlist', 'mp-settings', 'mp-store', 'mp-transport'] }],
  plugins: [sass()],
  devServer: {
    port: 3333,
    openBrowser: false,
  },
  outputTargets: [
    {
      // The page of the application: `frontendDist` of Tauri, and what `npm start` serves.
      type: 'www',
      // No service worker: the application is local, and Workbox would load its runtime from a third-party CDN.
      serviceWorker: null,
      copy: [
        { src: '../node_modules/dot-stash/dist/css/LICENSE-icons.txt', dest: 'build/LICENSE-icons.txt' },
        { src: '../node_modules/mplay3r/LICENSE', dest: 'build/LICENSE-mplay3r.txt' },
      ],
    },
  ],
};
