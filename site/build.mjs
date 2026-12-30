// Builds the website in site/dist/: the landing page (landing.mjs), the guide (guide/), the technical docs (docs/) and the versions
// (CHANGELOG.md). See "The website" in docs/architecture.md.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';
import { compile } from 'sass';
import { landing } from './landing.mjs';
import { layout } from './layout.mjs';

const root = join(import.meta.dirname, '..');
const dist = join(import.meta.dirname, 'dist');
export const base = '/scribouille/';
export const repository = 'https://github.com/jezoock/scribouille';

const read = path => readFile(join(root, path), 'utf8');
const { version } = JSON.parse(await read('package.json'));

const guide = ['installer', 'premiers-pas', 'ecrire', 'ranger', 'synchroniser', 'musique', 'relecture', 'reglages', 'raccourcis', 'vie-privee', 'problemes'].map(name => ({
  source: `site/guide/${name}.md`,
  url: `guide/${name}.html`,
}));

const docs = ['architecture', 'contracts', 'disk', 'editor', 'git', 'llm', 'plugins', 'proposals', 'security', 'roadmap'].map(name => ({
  source: `docs/${name}.md`,
  url: `developpeurs/${name}.html`,
  lang: name === 'roadmap' ? undefined : 'en',
}));

const versions = { source: 'CHANGELOG.md', url: 'versions.html' };
const pages = new Map([...guide, ...docs, versions].map(page => [page.source, page]));

const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const plain = html =>
  html
    .replace(/<[^>]+>/g, '')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', '’')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');

/** The spaces and the apostrophes of French, out of the tags and the code. */
const french = html =>
  html.replace(/<(pre|code|kbd)\b[\s\S]*?<\/\1>|<[^>]+>|[^<]+/g, (piece, code) =>
    code || piece.startsWith('<')
      ? piece
      : piece
          .replace(/'|&#39;/g, '’')
          .replaceAll('...', '…')
          .replace(/ ([:;?!»%])/g, '\u00a0$1')
          .replaceAll('« ', '«\u00a0')
          .replace(/(\d) (?=(?:Mo|bits|ou plus)\b)/g, '$1\u00a0'),
  );

/** The anchor GitHub gives to a heading: the links between the docs count on it. */
const slugger = () => {
  const seen = new Map();
  return text => {
    const slug = text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_ -]/gu, '')
      .replaceAll(' ', '-');
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    return count ? `${slug}-${count}` : slug;
  };
};

/** Where a link of a file of the repository leads: a page of the site, or the file on GitHub. */
const target = (href, page) => {
  if (/^(https?:|mailto:|#)/.test(href)) return href;
  const [path, hash = ''] = decodeURI(href).split('#');
  const file = posix.join(posix.dirname(page.source), path);
  const other = pages.get(file);
  if (!other && !existsSync(join(root, file))) throw new Error(`${page.source}: ${href} leads nowhere`);
  return (other ? posix.relative(posix.dirname(page.url), other.url) : `${repository}/blob/main/${file}`) + (hash && `#${hash}`);
};

/** The size of a WebP that Chromium wrote. */
const sizeOf = async file => {
  const bytes = await readFile(file);
  if (bytes.toString('latin1', 12, 16) !== 'VP8X') throw new Error(`${file}: not the WebP of screenshots.mjs`);
  return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
};

/** A screenshot in the mode of the system, at half its size: it is taken for the screens that have twice the pixels. `narrow`: another one, on a phone.
 * `night`: always the dark one. */
const image = async (name, alt, up, { narrow, night = false, lazy = true } = {}) => {
  const one = async (name, mode) => {
    const [width, height] = await sizeOf(join(import.meta.dirname, 'images', `${name}-${mode}.webp`));
    return { src: `${up}images/${name}-${mode}.webp`, size: `width="${width / 2}" height="${height / 2}"` };
  };
  const source = ({ src, size }, media) => `<source media="${media}" srcset="${src}" ${size} />`;
  const light = await one(name, night ? 'sombre' : 'clair');
  const sources = [
    narrow && !night && source(await one(narrow, 'sombre'), '(max-width: 640px) and (prefers-color-scheme: dark)'),
    narrow && source(await one(narrow, night ? 'sombre' : 'clair'), '(max-width: 640px)'),
    !night && source(await one(name, 'sombre'), '(prefers-color-scheme: dark)'),
  ];
  return `<picture>${sources.filter(Boolean).join('')}<img src="${light.src}" ${light.size} alt="${escape(alt)}"${lazy ? ' loading="lazy"' : ''} /></picture>`;
};

/** A file of Markdown: its title, its first sentence, its sections and its HTML. */
const render = async page => {
  const isFrench = page.lang !== 'en';
  const slug = slugger();
  const sections = [];
  const images = [];
  let title;
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const id = slug(plain(html));
        if (depth === 1) {
          title = plain(html);
          return `<h1>${html}</h1>\n`;
        }
        if (depth === 2) sections.push({ id, html });
        return `<h${depth} id="${id}">${html}<a class="site-anchor" href="#${id}" aria-label="${isFrench ? 'Lien vers' : 'Link to'} ${escape(plain(html))}">#</a></h${depth}>\n`;
      },
      link({ href, tokens }) {
        return `<a href="${escape(encodeURI(decodeURI(target(href, page))))}">${this.parser.parseInline(tokens)}</a>`;
      },
      // A screenshot, by its name in site/images/.
      image({ href, text }) {
        images.push([href, text]);
        return `\0${images.length - 1}\0`;
      },
    },
    hooks: {
      // What is wider than the page scrolls in its own frame, with the keyboard too.
      postprocess: html =>
        html
          .replace(/<table>[\s\S]*?<\/table>/g, table => `<div class="site-scroll" role="group" aria-label="${isFrench ? 'Tableau' : 'Table'}" tabindex="0">${table}</div>`)
          .replaceAll('<pre>', '<pre tabindex="0">'),
    },
  });
  let html = marked.parse((await read(page.source)).replaceAll('{{version}}', version));
  for (const [index, [name, alt]] of images.entries()) {
    html = html.replace(`<p>\0${index}\0</p>`, `<figure class="site-shot --${name}">${await image(name, isFrench ? french(alt) : alt, '../')}</figure>`);
  }
  if (isFrench) html = french(html);
  const description = plain(/<p>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '').replace(/\s+/g, ' ');
  return {
    ...page,
    title: isFrench ? french(title) : title,
    description,
    sections: isFrench ? sections.map(section => ({ ...section, html: french(section.html) })) : sections,
    html,
  };
};

const write = async (url, html) => {
  await mkdir(dirname(join(dist, url)), { recursive: true });
  await writeFile(join(dist, url), html);
};

const firstSentence = text => /^.*?[.:](?= |$)/.exec(text)?.[0].replace(/\s*:$/, '.') ?? text;

/** A list of pages, as the first page of the guide and of the docs has it. */
const contents = pages =>
  `<ol class="site-contents">${pages
    .map(({ url, title, description, lang }) => {
      const its = lang ? ` lang="${lang}"` : '';
      return `<li${its}><a href="${posix.basename(url)}">${escape(title)}</a><p>${escape(firstSentence(description))}</p></li>`;
    })
    .join('')}</ol>`;

export const build = async () => {
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await Promise.all([
    cp(join(import.meta.dirname, 'fonts'), join(dist, 'fonts'), { recursive: true }),
    cp(join(import.meta.dirname, 'images'), join(dist, 'images'), { recursive: true }),
    cp(join(root, 'src-tauri/icons/icon.svg'), join(dist, 'icon.svg')),
    cp(join(root, 'src-tauri/icons/128x128@2x.png'), join(dist, 'icon.png')),
    writeFile(join(dist, 'site.css'), compile(join(import.meta.dirname, 'site.scss'), { style: 'compressed' }).css),
  ]);

  const guides = await Promise.all(guide.map(render));
  const papers = await Promise.all(docs.map(render));
  const [versionsPage] = await Promise.all([versions].map(render));

  const chapters = [
    { name: 'guide', title: 'Guide', list: guides },
    { name: 'developpeurs', title: 'Développeurs', list: papers },
  ];
  const intros = {
    guide: `<h1>Le guide</h1><p class="site-lead">Comment installer Scribouille, y écrire, et ce qu’elle fait de vos textes. Il décrit la version ${version}, et s’adresse à ceux qui écrivent : aucune connaissance technique n’est nécessaire.</p>`,
    developpeurs: `<h1>Développeurs</h1><p class="site-lead">Comment Scribouille est faite, avec Tauri 2 (Rust) et Stencil. Ces pages sont en anglais, sauf la feuille de route, et décrivent le code de la branche principale : il peut être en avance sur la dernière version. Pour construire l’application, voir le <a href="${repository}#readme">README</a>.</p>`,
  };
  for (const { name, title, list } of chapters) {
    const chapter = { name, title, list };
    const html = french(intros[name]) + contents(list);
    await write(
      `${name}/index.html`,
      layout({ url: `${name}/index.html`, title: name === 'guide' ? 'Le guide' : title, description: plain(/<p[^>]*>(.*?)<\/p>/.exec(html)[1]), html, chapter }),
    );
    await Promise.all(list.map((page, index) => write(page.url, layout({ ...page, chapter, previous: list[index - 1], next: list[index + 1] }))));
  }

  await write(versions.url, layout(versionsPage));
  const first = await landing({ version, repository, image: (name, alt, options) => image(name, alt, '', options) });
  await write('index.html', layout({ ...first, html: french(first.html) }));
  await write(
    '404.html',
    layout({
      url: '404.html',
      up: base,
      title: 'Page introuvable',
      description: 'Cette page n’existe pas.',
      html: french(
        `<h1>Cette page est restée blanche.</h1><p class="site-lead">L'adresse est incomplète, ou la page a changé de place. Le <a href="${base}guide/index.html">guide</a> a la liste de toutes les siennes, et l'<a href="${base}index.html">accueil</a> mène au reste.</p>`,
      ),
    }),
  );
  return dist;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(await build());
