import { afterEach } from 'vitest';
import { commands, page } from 'vitest/browser';

// The browser tests run the application as Tauri embeds it: the stylesheet and the components of www/build/, loaded once per file.
const BUILD_MISSING = 'run `npm run build` first: the browser tests load the build of the application';

await new Promise((resolve, reject) => {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = '/www/build/scribouille.css';
  stylesheet.onload = resolve;
  stylesheet.onerror = () => reject(new Error(`scribouille.css did not load: ${BUILD_MISSING}`));
  document.head.appendChild(stylesheet);
});

// A variable, so that the type check does not look for the file.
const entry = '/www/build/scribouille.esm.js';
await import(/* @vite-ignore */ entry);

// Each test starts on an empty page, at the size of the window of the application, in the light mode of the system.
afterEach(async () => {
  document.body.replaceChildren();
  localStorage.clear();
  // What a change of the plugins leaves for the page that loads again: it would open the settings of the next test.
  sessionStorage.clear();
  await page.viewport(1280, 800);
  // A tooltip under the mouse would take the next Escape.
  await commands.restMouse();
  document.documentElement.classList.remove('km-theme-light', 'km-theme-dark');
  delete document.documentElement.dataset.textSize;
  delete document.documentElement.dataset.textFont;
  await commands.emulateColorScheme('light');
  await commands.forceColors('none');
  await commands.reduceMotion('no-preference');
});
