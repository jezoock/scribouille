import axe from 'axe-core';
import { beforeEach, describe, expect, it } from 'vitest';
import { commands, userEvent } from 'vitest/browser';
import type { Plugin } from '../../src/backend/generated';
import { createSimulation, type Simulation } from '../../src/backend/simulation/simulation';
import { fr as texts } from '../../src/i18n/fr';
import { defaultPreferences } from '../../src/preferences';
import { officialLoader, officialPlugins } from '../../test/plugins/official';
import manifest from './plugin.json';

const scene = 'Scénario/La gare.fountain';
const [{ label, shortcuts }] = manifest.textTypes;

const query = (selector: string) => document.querySelector<HTMLElement>(selector);
const appears = async (selector: string) => {
  await expect.poll(() => query(selector)?.checkVisibility() ?? false).toBe(true);
  return query(selector)!;
};
const click = async (selector: string) => userEvent.click(await appears(selector));
const text = 'sc-document:not([hidden]) .km-editor__content';
const missing = '.sc-editor__missing';
const type = (keys: string) => userEvent.keyboard(keys);
const hasFocus = (selector: string) => expect.poll(() => document.activeElement === query(selector)).toBe(true);
const onDisk = () => new TextDecoder().decode(backend.controls.readFile(scene));

const press = (id: string) => {
  const parts = shortcuts
    .find(shortcut => shortcut.id === id)!
    .keys.replace('Mod', 'Control')
    .split('-');
  const key = parts.pop()!;
  return type([...parts.map(name => `{${name}>}`), key.length > 1 ? `{${key}}` : key, ...parts.reverse().map(name => `{/${name}}`)].join(''));
};

let backend: Simulation;

/** One that adds nothing: the page of a test does not really load again, and reads the types again only when a plugin is ready. */
const other: Plugin = {
  ...{ id: 'other', version: '1.0.0', name: 'Autre' },
  state: {
    kind: 'ready',
    manifest: {
      ...{ id: 'other', version: '1.0.0', name: 'Autre', description: 'Rien', api: 1, app: '0.1.0', main: 'main.js', styles: [], files: {} },
      ...{ needs: [], textTypes: [], views: [], panels: [], bar: [], settings: [], welcome: [], shortcuts: [], editorPanels: [] },
    },
  },
};

/** The window as it starts, with what the page kept. */
const start = async () => {
  const app = Object.assign(document.createElement('sc-app'), { backend, pluginLoader: officialLoader, reload: () => void start() });
  document.body.replaceChildren(app);
  await customElements.whenDefined('sc-app');
  await app.componentOnReady();
};

beforeEach(async () => {
  backend = createSimulation({ pace: 5 });
  backend.controls.setPlugins([...(await officialPlugins('screenplay')), other]);
  const [{ id }] = await backend.projects.recent();
  localStorage.setItem(`sc-tabs:${id}`, JSON.stringify({ paths: [scene, 'Notes/Personnages.md'], front: scene }));
  await start();
});

const violations = async () => {
  await Promise.all(document.getAnimations().map(({ finished }) => finished.catch(() => undefined)));
  const { violations } = await axe.run(document.body, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] });
  return violations.filter(({ id }) => id !== 'label-content-name-mismatch').map(({ id, nodes }) => `${id}: ${nodes.map(({ html }) => html).join(' ')}`);
};

describe('a screenplay', () => {
  it('has its elements, in the page of the trade', async () => {
    await hasFocus(text);
    await type('{Control>}{End}{/Control}{Enter}Mot');
    const line = () => {
      const { anchorNode } = getSelection()!;
      return (anchorNode instanceof Element ? anchorNode : anchorNode!.parentElement)!.closest('p')!;
    };
    for (const name of ['action', 'scene-heading', 'character', 'dialogue', 'parenthetical', 'transition']) {
      await press(name);
      await expect.poll(() => line().className).toContain(`km-screenplay__${name}`);
    }
    await expect.poll(() => getComputedStyle(line()).textAlign).toBe('end');
    await press('action');
    await type('{Home}{Shift>}{End}{/Shift}');
    for (const [name, tag] of [
      ['bold', 'strong'],
      ['italic', 'em'],
      ['underline', 'u'],
    ]) {
      await press(name);
      await expect.poll(() => line().querySelector(tag)).not.toBeNull();
    }
    await type('{End}');
    await press('hard-break');
    await expect.poll(() => line().querySelector('br:not(.ProseMirror-trailingBreak)')).not.toBeNull();
    const { fontFamily, maxInlineSize } = getComputedStyle(query(text)!);
    expect([fontFamily, maxInlineSize]).toEqual([expect.stringContaining('Courier'), 'none']);

    // Tab goes from element to element: Escape first, to leave the text.
    await type('{Escape}{Tab}');
    await expect.poll(() => document.activeElement?.tagName).toBe('BODY');
  });

  it('is changed by the review', async () => {
    const before = "INT. GARE - NUIT\n\nLe train n'arrive pas...\n\nJEANNE\nIl est tard...\n";
    backend.controls.writeFile(scene, before);
    await backend.settings.write({ ...defaultPreferences, provider: 'claude' });
    await start();
    await hasFocus(text);
    await type('{Control>}{Shift>}K{/Shift}{/Control}');
    await click('[data-action="clean"]');
    await click('[data-action="see"]');
    await click('[data-answer="accept"]');
    await expect.poll(onDisk).toBe(before.replaceAll("'", '’').replaceAll('...', '…'));
  });

  it('is accessible, with its shortcuts in the settings', async () => {
    await hasFocus(text);
    expect(await violations()).toEqual([]);
    await commands.emulateColorScheme('dark');
    expect(await violations()).toEqual([]);
    await click('[data-settings]');
    await click('#sc-settings-tab-shortcuts');
    const panel = await appears('#sc-settings-panel-shortcuts');
    expect([...panel.querySelectorAll('h3')].map(({ textContent }) => textContent)).toContain(texts.settings.shortcuts.plugins.ofType(label));
    for (const { label } of shortcuts) expect(panel.textContent).toContain(label);
  });
});

describe('without the plugin, a screenplay', () => {
  it('keeps its tab, that says what it needs, and opens again with the plugin', async () => {
    await hasFocus(text);
    await type('{Control>}{End}{/Control}{Enter}Jeanne sort.');
    await click('[data-settings]');
    await click('#sc-settings-tab-plugins');
    await click('[data-plugin="screenplay"] [role="switch"]');
    // Saved before the page loads again, whose settings open on what was done.
    await expect.poll(onDisk).toContain('Jeanne sort.');
    await appears('.sc-settings-plugins__news');
    await type('{Escape}');
    expect((await appears(missing)).textContent).toContain(texts.pluginNeeded('Scénario'));
    await hasFocus(missing);
    expect(document.querySelectorAll('.sc-tab')).toHaveLength(2);
    expect(query('.sc-app__notice')!.hidden).toBe(true);

    // Its message leads to the plugins.
    await type('{Tab}{Enter}');
    await appears('#sc-settings-panel-plugins');
    await click('[data-plugin="screenplay"] [role="switch"]');
    await appears('.sc-settings-plugins__news');
    await type('{Escape}');
    await hasFocus(text);
    expect(query(text)!.textContent).toContain('Jeanne sort.');
  });

  it('opens on its message from the tree, and as a document once it is one', async () => {
    // The window of before has nothing more to keep.
    await hasFocus(text);
    document.body.replaceChildren();
    localStorage.clear();
    backend.controls.setPlugins([other]);
    backend.controls.writeFile('Scénario/La gare/Plan.md', 'Un plan.');
    await start();
    await click('.ds-tree__item[data-key="Scénario"] .ds-tree__label');
    const node = `.ds-tree__item[data-key="${scene}"]`;
    // Still one entry with its folder.
    expect((await appears(node)).getAttribute('aria-expanded')).toBe('false');
    expect(query('.ds-tree__item[data-key="Scénario/La gare"]')).toBeNull();
    await click(`${node} .ds-tree__label`);
    await appears(missing);
    await hasFocus(missing);
    await userEvent.click(query(`${node} .ds-tree__label`)!, { button: 'right' });
    await appears('.sc-menu__item');
    const items = [...document.querySelectorAll<HTMLElement>('.sc-menu__item')].map(({ dataset }) => dataset.id);
    expect(items).toEqual(['open', 'new:markdown', 'tags', 'rename', 'move', 'trash']);
    await type('{Escape}');

    (await appears(node)).focus();
    await type('{F2}');
    // The field comes with the next frame: the keys of a test are faster.
    await hasFocus('.ds-tree__input');
    await type('La gare.txt{Enter}');
    await expect.poll(() => query(text)?.textContent).toContain('Jeanne attend');
    expect(query(missing)).toBeNull();
  });
});
