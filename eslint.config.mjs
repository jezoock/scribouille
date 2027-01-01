// @ts-check
import eslint from '@eslint/js';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: ['www/', 'site/dist/', '.stencil/', 'catalogue/', 'plugins/dist/', '**/components.d.ts', 'src/backend/generated.ts', 'src-tauri/'],
  },
  eslint.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      // `h` is the JSX factory: it must be imported even though the source never calls it.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^h$' }],
    },
  },
  {
    // What the user runs says nothing in the console.
    files: ['src/**', 'plugins/**'],
    ignores: ['**/*.spec.ts'],
    rules: { 'no-console': 'error' },
  },
  {
    // The configuration files and the tests of the repository, run by Node.
    files: ['*.mjs', '*.mts', 'stencil.config.ts', 'scss/**/*.ts', 'test/*.ts', 'test/contract/*.ts', 'test/e2e/*'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    // The website: scripts of Node, whose parts run in a page of Chromium.
    files: ['site/*.mjs'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
  },
);
