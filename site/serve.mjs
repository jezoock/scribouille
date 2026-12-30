// A folder as GitHub Pages serves it, under a base path. `npm run start:site` shows the site: http://localhost:4000/scribouille/
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

/** Gives the address of the folder, and `close`. What is missing gets the page `404.html` of the folder. */
export const serve = async (folder, base = '/', port = 0) => {
  const read = path => readFile(path).catch(() => undefined);
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const path = join(folder, decodeURIComponent(pathname.slice(base.length)), pathname.endsWith('/') ? 'index.html' : '');
    const body = pathname.startsWith(base) && path.startsWith(join(folder, sep)) ? await read(path) : undefined;
    response.writeHead(body ? 200 : 404, { 'content-type': (body && types[extname(path)]) || 'text/html; charset=utf-8' });
    response.end(body ?? (await read(join(folder, '404.html'))) ?? '');
  });
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  return { url: `http://localhost:${server.address().port}${base}`, close: () => server.close() };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { url } = await serve(join(import.meta.dirname, 'dist'), '/scribouille/', 4000);
  console.log(url);
}
