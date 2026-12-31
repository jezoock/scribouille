import { defineVitestConfig } from '@stencil/vitest/config';
import { stencilVitestPlugin } from '@stencil/vitest/plugin';
import { playwright } from '@vitest/browser-playwright';
import type { BrowserCommand } from 'vitest/node';

/** Emulates the light or dark mode of the system. */
const emulateColorScheme: BrowserCommand<[colorScheme: 'light' | 'dark']> = async ({ page }, colorScheme) => {
  await page.emulateMedia({ colorScheme });
};

/** Emulates the contrast themes of Windows, which replace the colors of the page. */
const forceColors: BrowserCommand<[forcedColors: 'active' | 'none']> = async ({ page }, forcedColors) => {
  await page.emulateMedia({ forcedColors });
};

/** Emulates a system that asks for less motion, as Windows does without its animations. */
const reduceMotion: BrowserCommand<[reducedMotion: 'reduce' | 'no-preference']> = async ({ page }, reducedMotion) => {
  await page.emulateMedia({ reducedMotion });
};

/** Drags an element of the page with the mouse, by this distance. */
const drag: BrowserCommand<[selector: string, distance: number]> = async ({ page, frame }, selector, distance) => {
  const box = (await (await frame()).locator(selector).boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + distance, y, { steps: 5 });
  await page.mouse.up();
};

/** Drags an element of the page with the mouse, onto another one. */
const dragOnto: BrowserCommand<[selector: string, target: string]> = async ({ page, frame }, selector, target) => {
  const [from, to] = await Promise.all([selector, target].map(async name => (await (await frame()).locator(name).boundingBox())!));
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
};

/** Takes the mouse to the bottom of the window, over nothing that reacts: it stays where a test left it. */
const restMouse: BrowserCommand<[]> = async ({ page }) => {
  await page.mouse.move(640, 790);
};

declare module 'vitest/browser' {
  interface BrowserCommands {
    emulateColorScheme: (colorScheme: 'light' | 'dark') => Promise<void>;
    forceColors: (forcedColors: 'active' | 'none') => Promise<void>;
    reduceMotion: (reducedMotion: 'reduce' | 'no-preference') => Promise<void>;
    drag: (selector: string, distance: number) => Promise<void>;
    dragOnto: (selector: string, target: string) => Promise<void>;
    restMouse: () => Promise<void>;
  }
}

export default defineVitestConfig({
  stencilConfig: './stencil.config.ts',
  test: {
    // The tests import describe, it, expect… from vitest.
    globals: false,
    projects: [
      {
        // Unit tests: the components in Stencil's simulated DOM (mock-doc), without a browser. The plugin compiles them from
        // their sources (no build needed); the elements of the libraries stay undefined.
        plugins: [stencilVitestPlugin()],
        test: {
          name: 'unit',
          include: ['{src,plugins}/**/*.spec.{ts,tsx}'],
          environment: 'stencil',
          // The modules of the editor that protection.ts reads: they are written for a bundler.
          server: { deps: { inline: [/k-meleon/] } },
          restoreMocks: true,
          unstubGlobals: true,
        },
      },
      {
        // The theme (scss/), compiled with Sass, and the files of the repository: in Node.
        test: {
          name: 'node',
          include: ['scss/**/*.spec.ts', 'test/**/*.spec.ts'],
          environment: 'node',
        },
      },
      {
        // End to end: the compiled application on a home folder of its own, driven from outside. See test/e2e/.
        test: {
          name: 'e2e',
          include: ['test/e2e/**/*.e2e.ts'],
          environment: 'node',
          // One application at a time: on Windows, they share their settings.
          fileParallelism: false,
          testTimeout: 120_000,
          expect: { poll: { timeout: 20_000, interval: 50 } },
        },
      },
      {
        // Browser tests: the production build (npm run build) in Chromium, driven by Playwright. CHROMIUM_PATH: a Chromium of the
        // machine, instead of the one `npx playwright install chromium` downloads for the version of Playwright of the project.
        test: {
          name: 'browser',
          include: ['{src,plugins}/**/*.browser.ts'],
          setupFiles: ['./test/setup/browser.ts'],
          // A busy machine, as those of the CI, takes more than the second there is by default.
          expect: { poll: { timeout: 4000 } },
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({ launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined }, actionTimeout: 5000 }),
            instances: [{ browser: 'chromium' }],
            viewport: { width: 1280, height: 800 },
            commands: { emulateColorScheme, forceColors, reduceMotion, drag, dragOnto, restMouse },
            // No screenshot files in the repository: the error and the DOM say what failed.
            screenshotFailures: false,
          },
        },
      },
    ],
  },
});
