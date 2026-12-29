// What every page of the site has around its content.
import { posix } from 'node:path';

const repository = 'https://github.com/jezoock/scribouille';
// The site loads nothing but its own style, fonts and images, and runs no script.
const policy = "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'";

const attribute = text => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

const nav = ({ name, list }, url) =>
  `<ul>${[{ url: `${name}/index.html`, title: 'Sommaire' }, ...list]
    .map(page => {
      const isHere = page.url === url;
      const link = `<a href="${posix.basename(page.url)}"${isHere ? ' aria-current="page"' : ''}${page.lang ? ` lang="${page.lang}"` : ''}>${attribute(page.title)}</a>`;
      const sections =
        isHere && page.sections?.length
          ? `<ul${page.lang ? ` lang="${page.lang}"` : ''}>${page.sections.map(({ id, html }) => `<li><a href="#${id}">${html}</a></li>`).join('')}</ul>`
          : '';
      return `<li>${link}${sections}</li>`;
    })
    .join('')}</ul>`;

/** Beside the text, or folded above it in a narrow window: one of the two is displayed. */
const side = (chapter, url) => `
<nav class="site-side" aria-label="Pages : ${chapter.title}">${nav(chapter, url)}</nav>
<details class="site-menu"><summary>${chapter.title} : toutes les pages</summary><nav aria-label="Pages : ${chapter.title}">${nav(chapter, url)}</nav></details>`;

const turn = (page, rel, label) =>
  page
    ? `<a class="site-turn__link --${rel}" rel="${rel}" href="${posix.basename(page.url)}"><span>${label}</span> <strong${page.lang ? ` lang="${page.lang}"` : ''}>${attribute(page.title)}</strong></a>`
    : '';

export const layout = ({ url, up = '../'.repeat(url.split('/').length - 1), title, description, html, lang, chapter, previous, next, isLanding = false }) => {
  const here = name => (url === name || (chapter && name.startsWith(`${chapter.name}/`)) ? ` aria-current="${url === name ? 'page' : 'true'}"` : '');
  const content = `<main id="texte"${lang ? ` lang="${lang}"` : ''} class="${isLanding ? 'site-landing' : 'site-text'}">${html}${
    previous || next
      ? `<nav class="site-turn" lang="fr" aria-label="Page précédente et page suivante">${turn(previous, 'prev', 'Précédent')}${turn(next, 'next', 'Suivant')}</nav>`
      : ''
  }</main>`;
  return `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${policy}" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="referrer" content="no-referrer" />
    <meta name="color-scheme" content="light dark" />
    <title>${attribute(isLanding ? title : `${title} · Scribouille`)}</title>
    <meta name="description" content="${attribute(description)}" />
    <meta property="og:title" content="${attribute(title)}" />
    <meta property="og:description" content="${attribute(description)}" />
    <meta property="og:type" content="website" />
    <meta property="og:locale" content="fr_FR" />
    <meta property="og:image" content="https://jezoock.github.io/scribouille/icon.png" />
    <link rel="icon" type="image/svg+xml" href="${up}icon.svg" />
    <link rel="preload" as="font" type="font/woff2" href="${up}fonts/spectral-latin-400-normal.woff2" crossorigin />
    <link rel="stylesheet" href="${up}site.css" />
  </head>
  <body>
    <a class="site-skip" href="#texte">Aller au texte</a>
    <header class="site-header">
      <a class="site-brand" href="${up}index.html"${here('index.html')}><img src="${up}icon.svg" width="32" height="32" alt="" />Scribouille</a>
      <nav aria-label="Site">
        <a href="${up}guide/index.html"${here('guide/index.html')}>Guide</a>
        <a href="${up}versions.html"${here('versions.html')}>Versions</a>
        <a href="${up}developpeurs/index.html"${here('developpeurs/index.html')}>Développeurs</a>
        <a href="${repository}">GitHub</a>
      </nav>
    </header>
    ${chapter ? `<div class="site-chapter">${side(chapter, url)}${content}</div>` : content}
    <footer class="site-footer">
      <p>Scribouille est un nom de code, jusqu’à la v1. Usage non commercial seulement, à cause de la licence du lecteur de musique.</p>
      <p>Ce site n’a ni cookie, ni mesure d’audience, ni script. Ses titres sont en Spectral, de Production Type, sous <a href="${up}fonts/OFL.txt">licence libre</a>. <a href="${repository}">Le code est sur GitHub</a>.</p>
    </footer>
  </body>
</html>
`;
};
