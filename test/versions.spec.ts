import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** The `version` of the `scribouille` package in a TOML file of Cargo. */
const cargoVersion = (path: string) => /^name = "scribouille"\r?\nversion = "([^"]+)"/m.exec(read(path))?.[1];

describe('the version of the application', () => {
  const { version } = JSON.parse(read('package.json')) as { version: string };

  it.each([
    ['package-lock.json', () => (JSON.parse(read('package-lock.json')) as { version: string }).version],
    ['src-tauri/tauri.conf.json', () => (JSON.parse(read('src-tauri/tauri.conf.json')) as { version: string }).version],
    ['src-tauri/Cargo.toml', () => cargoVersion('src-tauri/Cargo.toml')],
    ['src-tauri/Cargo.lock', () => cargoVersion('src-tauri/Cargo.lock')],
  ])('is the one of package.json in %s', (_file, actual) => {
    expect(actual()).toBe(version);
  });
});
