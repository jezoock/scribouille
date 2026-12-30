import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildPlugin, readManifest, sampleFolder, sha256 } from './tools';

/** In the repository: a plugin finds its packages there. */
const results = resolve(import.meta.dirname, '../../test-results');
let work: string;

beforeAll(async () => {
  await mkdir(results, { recursive: true });
  work = await mkdtemp(join(results, 'plugins-'));
});
afterAll(() => rm(work, { recursive: true, force: true }));

/** Builds a plugin that has these files. */
const build = async (id: string, files: Record<string, string>) => {
  await mkdir(join(work, id));
  await writeFile(join(work, id, 'plugin.json'), JSON.stringify({ id, version: '1.0.0' }));
  for (const [file, content] of Object.entries(files)) await writeFile(join(work, id, file), content);
  return buildPlugin(join(work, id), join(work, 'out'));
};

const component = (tag: string) => `import { Component } from '@stencil/core';\n@Component({ tag: '${tag}' })\nexport class Tested {}\n`;
const nothing = 'export const activate = () => {};\n';

// Each one starts a compiler.
describe.concurrent('the build of a plugin', { timeout: 60_000 }, () => {
  it('makes one module and one stylesheet, listed in a signed manifest', async () => {
    await buildPlugin(sampleFolder, join(work, 'sample'));
    const folder = join(work, 'sample/sample/1.0.0');
    expect((await readdir(folder)).sort()).toEqual(['main.js', 'plugin.json', 'plugin.json.sig', 'style.css']);
    const manifest = await readManifest(folder);
    const [main, style] = await Promise.all(['main.js', 'style.css'].map(file => readFile(join(folder, file), 'utf8')));
    expect(manifest).toMatchObject({ main: 'main.js', styles: ['style.css'], files: { 'main.js': sha256(main), 'style.css': sha256(style) } });
    expect(style).toContain('.km-editor--sample');
    // Its component and its text type, without an import of something else, nor the editor.
    expect(main).toContain('customElements.define(');
    expect(main).toContain('sample-card');
    expect(main).toContain('3px solid var(--sc-color-line)');
    expect(main).not.toMatch(/\bfrom\s*["'`]|\bimport\s*\(/);
    expect(main.length).toBeLessThan(80_000);
  });

  it('works without a component nor a stylesheet', async () => {
    await build('small', { 'index.ts': nothing });
    expect(await readManifest(join(work, 'out/small/1.0.0'))).toMatchObject({ styles: [], files: { 'main.js': expect.any(String) } });
  });

  it.each([
    ['editor', { 'index.ts': `import 'k-meleon/components/km-editor.js';\n${nothing}` }, 'k-meleon/dist/components/km-editor.js is in the application'],
    ['icons', { 'index.ts': `import 'dot-stash/components/ds-icon.js';\n${nothing}` }, 'dot-stash/dist/components/ds-icon.js is in the application'],
    ['inside', { 'index.ts': nothing, 'inside-card.tsx': `import 'dot-stash/components/ds-icon.js';\n${component('inside-card')}` }, 'is in the application'],
    ['whole', { 'index.ts': `import 'dot-stash';\n${nothing}`, 'whole-card.tsx': component('whole-card') }, /is in the application|start with "whole-"/],
    ['other', { 'index.ts': nothing, 'ds-icon.tsx': component('ds-icon') }, 'start with "other-": ds-icon'],
  ])('refuses the components of the libraries, and a tag without its prefix: %s', async (id, files, message) => {
    await expect(build(id, files)).rejects.toThrow(message);
  });
});
