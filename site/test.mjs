// Checks the site as a visitor gets it, under its base path, in Chromium: `npm run test:site`, which builds it first.
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { base, build, repository } from './build.mjs';
import { serve } from './serve.mjs';

const axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const root = join(import.meta.dirname, '..');
const dist = await build();
const site = await serve(dist, base);
const { origin } = new URL(site.url);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const problems = [];

const files = (await readdir(dist, { recursive: true })).map(file => file.replaceAll('\\', '/'));
const paths = files.filter(file => file.endsWith('.html'));

/** By path of a page: where its links lead, and the anchors it has. */
const pages = new Map();

const visit = async (path, colorScheme, address = path) => {
  const tell = problem => problems.push(`${address} (${colorScheme}): ${problem}`);
  const page = await browser.newPage({ colorScheme, viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  page.on('request', request => new URL(request.url()).origin === origin || request.url().startsWith('data:') || tell(`asks ${request.url()}`));
  page.on('response', response => response.ok() || response.url() === site.url + address || tell(`${response.url()} answers ${response.status()}`));
  // The browser itself says that a page that is not there is not there.
  page.on('console', message => message.type() === 'error' && !(address !== path && message.text().includes('404')) && tell(`console: ${message.text()}`));
  page.on('pageerror', error => tell(`error: ${error.message}`));
  await page.goto(site.url + address);

  const found = await page.evaluate(async () => {
    const images = [...document.images];
    images.forEach(image => (image.loading = 'eager'));
    await Promise.all(images.map(image => image.decode().catch(() => {})));
    return {
      links: [...document.querySelectorAll('a[href]')].map(link => link.href),
      ids: [...document.querySelectorAll('[id]')].map(element => element.id),
      missing: images.filter(image => !image.naturalWidth).map(image => image.src),
      unsized: images.filter(image => !image.hasAttribute('width') || !image.hasAttribute('alt')).map(image => image.src),
      scripts: document.scripts.length,
      titles: document.querySelectorAll('h1').length,
    };
  });
  if (address === path) pages.set(path, found);
  found.missing.forEach(image => tell(`no image at ${image}`));
  found.unsized.forEach(image => tell(`no size or no alt on ${image}`));
  if (found.scripts) tell('has a script');
  if (found.titles !== 1) tell(`has ${found.titles} titles`);

  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 0) tell(`is ${wide} px wider than a window of ${width} px`);
  }

  // Evaluated, not added to the page: its policy allows no script.
  await page.evaluate(axe);
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    const { violations } = await page.evaluate(() => globalThis.axe.run());
    violations.forEach(({ id, nodes }) => tell(`axe at ${width} px, ${id}: ${nodes[0].html.slice(0, 160)}`));
  }
  await page.close();
};

for (const path of paths) for (const colorScheme of ['light', 'dark']) await visit(path, colorScheme);
// An address that does not exist, some folders deep: the style and the links of the page 404 still work.
await visit('404.html', 'light', 'guide/une/adresse/perdue');

const onGitHub = `${repository}/blob/main/`;
for (const [path, { links }] of pages) {
  for (const link of new Set(links)) {
    const { href, pathname, hash } = new URL(link);
    if (href.startsWith(onGitHub)) {
      if (!existsSync(join(root, decodeURIComponent(href.slice(onGitHub.length).split('#')[0])))) problems.push(`${path}: ${link} is not in the repository`);
      continue;
    }
    if (new URL(link).origin !== origin) continue;
    const to = decodeURIComponent(pathname.slice(base.length)) || 'index.html';
    if (!pathname.startsWith(base) || !files.includes(to)) problems.push(`${path}: ${link} leads nowhere`);
    else if (hash && !pages.get(to)?.ids.includes(decodeURIComponent(hash.slice(1)))) problems.push(`${path}: ${link} has no such anchor`);
  }
}

await browser.close();
site.close();
problems.forEach(problem => console.error(problem));
console.log(`${paths.length} pages, ${problems.length} problems`);
process.exitCode = problems.length ? 1 : 0;
