import { beforeEach, describe, expect, it } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { createSimulation } from '../src/backend/simulation/simulation';
import { fr as texts } from '../src/i18n/fr';
import { problems } from '../test/accessibility';
import { officialLoader, officialPlugins } from '../test/plugins/official';

// The whole window with every official plugin, as `npm run build` made them, and without any.

const ids = ['columns', 'github', 'music', 'review', 'screenplay'];
const first = 'Chapitres/01 - Le départ.md';
const scene = 'Scénario/La gare.fountain';
const text = 'sc-document:not([hidden]) .km-editor__content';

const query = (selector: string) => document.querySelector<HTMLElement>(selector);
const visible = (selector: string) => query(selector)?.checkVisibility() ?? false;
const appears = async (selector: string) => {
  await expect.poll(() => visible(selector)).toBe(true);
  return query(selector)!;
};
const click = async (selector: string) => userEvent.click(await appears(selector));
const textsOf = (selector: string) => [...document.querySelectorAll(selector)].map(({ textContent }) => textContent);
const shortcut = (key: string) => userEvent.keyboard(`{Control>}{Shift>}${key}{/Shift}{/Control}`);
const check = async () => {
  await commands.restMouse();
  for (const scheme of ['light', 'dark'] as const) expect(await problems(scheme)).toEqual([]);
};

const mount = async (...installed: string[]) => {
  const backend = createSimulation();
  backend.controls.setPlugins(await officialPlugins(...installed));
  localStorage.setItem('sc-tabs:project-1', JSON.stringify({ paths: [first, scene], front: first }));
  document.body.replaceChildren(Object.assign(document.createElement('sc-app'), { backend, pluginLoader: officialLoader }));
  await appears(text);
  return backend;
};
/** The buttons of the bar that only a plugin adds, with those of the views, its line, the button beside the tabs, and the strip under the documents. */
const places = ['[data-view="columns--columns"]', 'button[data-panel="right"]', 'mp-mini', '[data-panel="review--text"]', 'github-strip .github__offer'];
const tabsOfSettings = () => textsOf('sc-settings [role="tab"]');
const leave = async () => {
  await shortcut('O');
  await userEvent.click(page.getByRole('option', { name: texts.closeProject }));
  await appears('.sc-welcome__project');
};

beforeEach(async () => {
  localStorage.clear();
  await page.viewport(1280, 800);
});

describe('the official plugins', () => {
  it('have their places together in the window', async () => {
    await mount(...ids);
    for (const place of places) await appears(place);
    await check();

    await shortcut('M');
    await appears('mplay3r-app');
    await userEvent.click(await appears(text));
    await shortcut('K');
    await appears('review-actions');
    expect(['sc-documents', 'github-strip', 'mplay3r-app', 'review-actions'].map(visible)).toEqual([true, true, true, true]);
    await shortcut('K');
    await click(`[role="tab"][title="${scene}"]`);
    await appears(`${text} .km-screenplay, ${text} [class*="scene"]`);
    await shortcut('L');
    await appears('columns-card .km-screenplay, columns-card [class*="scene"]');
    expect(['sc-documents', 'mplay3r-app', 'columns-view'].map(visible)).toEqual([false, true, true]);
    expect(visible('ds-alert')).toBe(false);

    await leave();
    expect(textsOf('.sc-welcome__body > ds-trigger')).toEqual([texts.openFolder, 'Récupérer un projet depuis GitHub…']);
    await check();
  });

  it('have their sections after those of the application, and every shortcut that they ask for', async () => {
    await mount(...ids);
    await click('[data-settings]');
    await appears('#sc-settings-panel-appearance');
    expect(tabsOfSettings()).toEqual(['Apparence', 'Plugins', 'Raccourcis', 'GitHub', 'Son', 'IA']);
    for (const [tab, content] of [
      ['github--github', 'github-settings'],
      ['music--sound', 'music-settings'],
      ['review--program', 'review-settings'],
    ]) {
      await click(`#sc-settings-tab-${tab}`);
      await appears(`#sc-settings-panel-${tab} ${content}`);
    }
    await click('#sc-settings-tab-shortcuts');
    await appears('#sc-settings-panel-shortcuts');
    const shortcuts = query('#sc-settings-panel-shortcuts')!;
    for (const name of ['scénario', 'Musique', 'Relecture', 'Colonnes']) expect(shortcuts.textContent).toContain(name);
    // What another one has is said there.
    expect(shortcuts.querySelectorAll('dt .sc-settings__note')).toHaveLength(0);
    await check();
  });

  it('leave nothing in the window without them', async () => {
    await mount();
    for (const place of places) expect(query(place)).toBeNull();
    expect(document.querySelectorAll('sc-plugin-zone, .sc-app__side.--right, .sc-app__under')).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/github|synchronis|musique|relecture|colonnes/i);
    await shortcut('M');
    await shortcut('K');
    await shortcut('L');
    expect(visible(text)).toBe(true);
    await check();

    await click('[data-settings]');
    await appears('#sc-settings-panel-appearance');
    expect(tabsOfSettings()).toEqual(['Apparence', 'Plugins', 'Raccourcis']);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => visible('sc-settings dialog')).toBe(false);
    await leave();
    expect(textsOf('.sc-welcome__body > ds-trigger')).toEqual([texts.openFolder]);
  });
});
