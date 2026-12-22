import { defineVitestConfig } from '@stencil/vitest/config';
import { stencilVitestPlugin } from '@stencil/vitest/plugin';
import { playwright } from '@vitest/browser-playwright';
import type { BrowserCommand } from 'vitest/node';

/** Emulates the light or dark mode of the system. */
const emulateColorScheme: BrowserCommand<[colorScheme: 'light' | 'dark']> = async ({ page }, colorScheme) => {
  await page.emulateMedia({ colorScheme });
};

declare module 'vitest/browser' {
  interface BrowserCommands {
    emulateColorScheme: (colorScheme: 'light' | 'dark') => Promise<void>;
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
          include: ['src/**/*.spec.{ts,tsx}'],
          environment: 'stencil',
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
        // Browser tests: the production build (npm run build) in Chromium, driven by Playwright. CHROMIUM_PATH: a Chromium of the
        // machine, instead of the one `npx playwright install chromium` downloads for the version of Playwright of the project.
        test: {
          name: 'browser',
          include: ['src/**/*.browser.ts'],
          setupFiles: ['./test/setup/browser.ts'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({ launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined }, actionTimeout: 5000 }),
            instances: [{ browser: 'chromium' }],
            viewport: { width: 1280, height: 800 },
            commands: { emulateColorScheme },
            // No screenshot files in the repository: the error and the DOM say what failed.
            screenshotFailures: false,
          },
        },
      },
    ],
  },
});
