// Stylelint (npm run lint:css): the standard SCSS configuration, adapted to the naming of the application and of its libraries
// (BEM-like classes, `--sc-<name>` custom properties, and the `--ds-` and `--km-` ones the theme sets). Prettier formats the files.

const kebab = '[a-z][a-z0-9]*(?:-[a-z0-9]+)*';

/** @type {import('stylelint').Config} */
export default {
  extends: ['stylelint-config-standard-scss'],
  rules: {
    // Classes: `sc-<block>`, `sc-<block>__<element>`, with a `--<modifier>` suffix or as a class of their own.
    'selector-class-pattern': [
      `^(?:${kebab}(?:__${kebab})?)?(?:--${kebab})?$`,
      { resolveNestedSelectors: true, message: selector => `Expected class "${selector}" to be sc-<block>[__<element>][--<modifier>] or --<modifier>, in kebab-case` },
    ],
    'custom-property-pattern': [`^(?:sc|ds|km)-`, { message: name => `Expected custom property "${name}" to be --sc-<name>, or one of dot-stash (--ds-) or k-meleon (--km-)` }],
  },
};
