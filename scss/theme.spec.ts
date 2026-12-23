import { fileURLToPath } from 'node:url';
import { NodePackageImporter, compile } from 'sass';
import { describe, expect, it } from 'vitest';

// The stylesheet of the application, compiled with Sass, and the contrast (WCAG 2.2) of the colors it gives to dot-stash and to
// k-meleon, in both modes. The colors are resolved from the compiled CSS, as the browser does.

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const warnings: string[] = [];
const { css } = compile(path('./index.scss'), {
  loadPaths: [path('../node_modules')],
  importers: [new NodePackageImporter(path('../package.json'))],
  logger: { warn: message => warnings.push(message) },
});

/** The custom properties the rules of a selector declare: for the same name, the last one wins. */
function declarations(selector: string, source = css): Map<string, string> {
  const result = new Map<string, string>();
  for (const [, name, body] of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    // The selector starts a line: what precedes is a comment or the end of a rule.
    if (name.trim().split('\n').at(-1)?.trim() !== selector) continue;
    for (const [, property, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) result.set(property, value.trim());
  }
  return result;
}

const media = /@media \(prefers-color-scheme: dark\) \{\s*(:root \{[^}]*--sc-color-surface:[^}]*\})/.exec(css)?.[1] ?? '';
// `:root` holds the light mode (the first of its rules, before those of the media query) and the references of the libraries.
const root = declarations(':root', css.replace(media, ''));
const modes = {
  light: declarations(':root.km-theme-light'),
  dark: declarations(':root.km-theme-dark'),
};
type Mode = keyof typeof modes;

/** The final color of a custom property in a mode: its `var()` references followed. */
function resolve(mode: Mode, name: string): string {
  const value = modes[mode].get(name) ?? root.get(name);
  if (value === undefined) throw new Error(`Unresolved ${name}`);
  const reference = /^var\((--[\w-]+)\)$/.exec(value);
  return reference ? resolve(mode, reference[1]) : value;
}

function luminance(color: string): number {
  expect(color).toMatch(/^#[0-9a-f]{6}$/);
  const [r, g, b] = [1, 3, 5].map(start => {
    const channel = parseInt(color.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: string, background: string): number {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

// [text, backgrounds it is written on]: at least 4.5:1.
const texts: [string, string[]][] = [
  // dot-stash: the page, the fills, the buttons, the states.
  ['--ds-color-gray-darkest', ['--ds-color-gray-white', '--ds-color-gray-lightest', '--ds-color-gray-lighter', '--ds-color-gray-light', '--ds-color-gray-base']],
  ['--ds-color-gray-darker', ['--ds-color-gray-white', '--ds-color-gray-lightest', '--ds-color-gray-lighter']],
  ['--ds-color-gray-dark', ['--ds-color-gray-white', '--ds-color-gray-lightest', '--ds-color-gray-lighter']],
  ['--ds-color-primary-base', ['--ds-color-gray-white', '--ds-color-gray-lightest', '--ds-color-gray-lighter']],
  ['--ds-color-primary-darker', ['--ds-color-gray-white', '--ds-color-primary-light']],
  ['--ds-color-secondary-base', ['--ds-color-gray-white', '--ds-color-gray-lightest']],
  ['--ds-color-secondary-light', ['--ds-color-gray-white']],
  ['--ds-color-status-success', ['--ds-color-gray-white', '--ds-color-gray-lightest']],
  ['--ds-color-status-warning', ['--ds-color-gray-white', '--ds-color-gray-lightest']],
  ['--ds-color-status-error', ['--ds-color-gray-white', '--ds-color-gray-lightest']],
  [
    '--ds-color-gray-white',
    ['--ds-color-primary-base', '--ds-color-primary-dark', '--ds-color-secondary-base', '--ds-color-secondary-dark', '--ds-color-status-success', '--ds-color-status-warning'],
  ],
  // k-meleon: the editor, its toolbar, its menus and its dialog.
  [
    '--km-color-text',
    [
      '--km-color-surface',
      '--km-color-surface-alt',
      '--km-color-hover',
      '--km-color-pressed',
      '--km-color-menu-background',
      '--km-color-readonly-background',
      '--km-color-code-background',
    ],
  ],
  ['--km-color-text-muted', ['--km-color-surface', '--km-color-surface-alt', '--km-color-menu-background']],
  ['--km-color-link', ['--km-color-surface', '--km-color-surface-alt', '--km-color-code-background', '--km-color-menu-background', '--km-color-readonly-background']],
  ['--km-color-selection-text', ['--km-color-selection-background']],
  // ds-tree: a selected row, its hover.
  ['--ds-color-primary-darker', ['--ds-color-primary-light', '--ds-color-gray-lighter']],
];

// [border, mark or focus ring, what it is next to]: at least 3:1.
const marks: [string, string[]][] = [
  ['--ds-color-primary-base', ['--ds-color-gray-white', '--ds-color-gray-lightest', '--ds-color-gray-light']],
  ['--km-color-border', ['--km-color-surface', '--km-color-surface-alt', '--km-color-menu-background']],
  ['--km-color-accent', ['--km-color-surface', '--km-color-surface-alt', '--km-color-menu-background']],
  ['--km-color-caret', ['--km-color-surface', '--km-color-surface-alt']],
  ['--km-color-pressed-border', ['--km-color-surface-alt', '--km-color-pressed']],
  ['--km-color-invalid', ['--km-color-surface', '--km-color-menu-background']],
  // ds-tree, on the panel: the drop line, the icons and chevrons.
  ['--ds-color-primary-base', ['--ds-color-gray-lightest', '--ds-color-gray-lighter']],
  ['--ds-color-secondary-base', ['--ds-color-gray-lightest', '--ds-color-gray-lighter']],
  // The marks of the tags: on a row of the tree (plain, under the pointer, selected), in a menu and in a dialog.
  ...['gray', 'red', 'orange', 'green', 'blue', 'purple'].map((color): [string, string[]] => [
    `--sc-color-tag-${color}`,
    ['--sc-color-surface', '--sc-color-surface-alt', '--sc-color-surface-sunken', '--sc-color-accent-soft'],
  ]),
];

describe('theme', () => {
  it('compiles without a warning', () => {
    expect(warnings).toEqual([]);
  });

  it('declares the same colors in both modes, and the same dark mode for the system and for the class', () => {
    expect([...modes.dark.keys()]).toEqual([...modes.light.keys()]);
    expect(declarations(':root', media)).toEqual(modes.dark);
    for (const [name, value] of modes.light) expect(root.get(name)).toBe(value);
  });

  it('gives a color of the application to every color of dot-stash and k-meleon', () => {
    const names = new Set([...css.matchAll(/(--(?:ds|km)-color-[\w-]+):/g)].map(([, name]) => name));
    expect(names.size).toBeGreaterThan(50);
    expect([...names].filter(name => !root.get(name)?.startsWith('var(--sc-color-'))).toEqual([]);
  });

  it('gives a color of the application to every color of ds-tree', () => {
    const tree = declarations('ds-tree');
    const colors = [...tree.keys()].filter(name => /(background|color)$/.test(name));
    expect(colors.length).toBeGreaterThan(5);
    for (const name of colors) {
      const [, reference] = /^var\((--ds-(?:color-[\w-]+|focus-color))\)$/.exec(tree.get(name)!) ?? [];
      expect(resolve('light', reference), name).toMatch(/^#/);
    }
  });

  describe.each(['light', 'dark'] as const)('%s', mode => {
    const pairs = [...texts.map(pair => [4.5, ...pair] as const), ...marks.map(pair => [3, ...pair] as const)].flatMap(([minimum, foreground, backgrounds]) =>
      backgrounds.map(background => [foreground, background, minimum] as const),
    );

    it.each(pairs)('%s on %s: at least %f:1', (foreground, background, minimum) => {
      expect(contrast(resolve(mode, foreground), resolve(mode, background))).toBeGreaterThanOrEqual(minimum);
    });
  });
});
