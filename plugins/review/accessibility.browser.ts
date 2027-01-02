import { afterEach, describe, expect, it } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { createSimulation, type Simulation } from '../../src/backend/simulation/simulation';
import { problems } from '../../test/accessibility';
import { officialLoader, officialPlugins } from '../../test/plugins/official';

// As src/components/sc-app/accessibility.browser.ts: every state of the review, in the whole window.

const first = 'Chapitres/01 - Le départ.md';
const text = 'sc-document:not([hidden]) .km-editor__content';

let backend: Simulation;

const query = (selector: string) => document.querySelector<HTMLElement>(selector);
const appears = async (selector: string) => {
  await expect.poll(() => query(selector)?.checkVisibility() ?? false).toBe(true);
  return query(selector)!;
};
const click = async (selector: string) => userEvent.click(await appears(selector));

const mount = async () => {
  backend = createSimulation({ pace: 5 });
  backend.controls.setPlugins(await officialPlugins('review'));
  localStorage.setItem('sc-tabs:project-1', JSON.stringify({ paths: [first], front: first }));
  document.body.replaceChildren(Object.assign(document.createElement('sc-app'), { backend, pluginLoader: officialLoader }));
  await appears(text);
};

const choose = async () => {
  await click(text);
  await userEvent.keyboard('{Control>}{Shift>}K{/Shift}{/Control}');
  await appears('review-actions');
};

const run = async (script: Parameters<Simulation['controls']['scriptNextRun']>[0]) => {
  await mount();
  await backend.llm.choose('claude');
  backend.controls.scriptNextRun(script);
  await choose();
  await click('[data-action="clean"]');
};

const states: Record<string, () => Promise<unknown>> = {
  'the choice of a program': async () => {
    await mount();
    await choose();
    await appears('[data-program="claude"]');
  },
  'the choice of an action': async () => {
    await mount();
    await backend.llm.choose('claude');
    await choose();
    await click('[data-action="modify"]');
    await appears('.review-actions__missing');
  },
  'a review that runs': async () => {
    await run({ endless: true });
    await appears('.review-panel__buttons');
  },
  'a review that failed': async () => {
    await run({ error: { code: 'llmTimedOut', provider: 'claude' } });
    await appears('.review-panel__line [data-action="again"]');
  },
  'a proposal': async () => {
    await run({ answer: '# Le départ\n\nLe train partait à **sept heures**.\n\nUn ajout.\n' });
    await click('[data-action="see"]');
    await appears('.review-proposal__change');
  },
  'the settings': async () => {
    await mount();
    await click('[data-settings]');
    await click('#sc-settings-tab-review--program');
    await click('[data-action="command"]');
    await appears('review-settings textarea');
  },
  'the key of an online service, that is refused': async () => {
    await mount();
    await click('[data-settings]');
    await click('#sc-settings-tab-review--program');
    await click('[data-service="openai"] [data-action="key"]');
    await userEvent.fill(await appears('[data-service="openai"] input'), 'sk-12345678');
    backend.llm.saveKey = () => Promise.reject({ code: 'llmRefused', provider: 'openai', reason: 'key', detail: '' });
    await click('[data-service="openai"] [data-action="save"]');
    await expect.poll(() => query('[data-failure="openai"]')?.textContent).toContain('OpenAI');
  },
  'an online service with its model': async () => {
    await mount();
    await backend.llm.saveKey('mistral', 'sk-12345678');
    await click('[data-settings]');
    await click('#sc-settings-tab-review--program');
    await appears('[data-service="mistral"] select');
  },
};

afterEach(() => document.body.replaceChildren());

describe.each([1280, 720])('in a window of %i pixels', width => {
  it.each(Object.keys(states))('%s', async name => {
    await page.viewport(width, 800);
    await states[name]();
    await commands.restMouse();
    expect(await problems('light')).toEqual([]);
    expect(await problems('dark')).toEqual([]);
  });
});
