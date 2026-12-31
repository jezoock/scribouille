import { afterEach, describe, expect, it } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { problems } from '../../../test/accessibility';
import type { AvailablePlugin, Plugin, PluginManifest } from '../../backend/generated';
import type { Simulation } from '../../backend/simulation/simulation';
import { fr as texts } from '../../i18n/fr';

// The rules of WCAG 2.2, A and AA, that a program can check, on every state of the interface. A new state: a line in `states`.

const first = 'Chapitres/01 - Le départ.md';
const files = [first, 'Scénario/La gare.fountain', 'Notes/Idées.txt', 'Notes/Protégé.md'];

const query = (selector: string) => document.querySelector<HTMLElement>(selector);
const appears = async (selector: string) => {
  await expect.poll(() => query(selector)?.checkVisibility() ?? false).toBe(true);
  return query(selector)!;
};
const click = async (selector: string) => userEvent.click(await appears(selector));
const press = async (selector: string) => {
  (await appears(selector)).focus();
  await userEvent.keyboard('{Enter}');
};
const node = (path: string) => `.ds-tree__item[data-key="${path}"]`;
const dialog = 'dialog[open]';
const text = 'sc-document:not([hidden]) .km-editor__content';

const available: AvailablePlugin = { id: 'columns', version: '1.0.0', name: 'Colonnes', description: 'Des colonnes.', size: 12000, needs: [], refusal: null };
const plugins = (): Plugin[] => {
  const { id, version, name, description, needs } = available;
  const manifest: PluginManifest = {
    ...{ id, version, name, description, needs, api: 1, app: '0.1.0', main: 'main.js', styles: [], files: {} },
    ...{ textTypes: [], views: [], panels: [], bar: [], settings: [], shortcuts: [], editorPanels: [] },
  };
  return [
    { id, version, name, state: { kind: 'off', manifest } },
    { id: 'late', version, name: null, state: { kind: 'refused', reason: { code: 'file', path: 'main.js' } } },
  ];
};

let backend: Simulation;

const mount = async (front: string | null = first) => {
  const app = document.createElement('sc-app');
  localStorage.setItem('sc-expanded:project-1', '["Chapitres","Notes"]');
  if (front) localStorage.setItem('sc-tabs:project-1', JSON.stringify({ paths: [first, ...files.filter(path => path !== first)], front }));
  document.body.replaceChildren(app);
  await customElements.whenDefined('sc-app');
  await app.componentOnReady();
  backend = app.backend as Simulation;
  await appears(front ? 'sc-document:not([hidden]) km-editor' : '.sc-editor__empty');
};

/** Shows the documents, which cover the text in a narrow window. */
const showDocuments = async () => {
  if (query('[data-panel="left"]')!.getAttribute('aria-expanded') === 'false') await click('[data-panel="left"]');
  await appears('.sc-app__side.--left');
};

const menu = async (selector: string) => {
  await showDocuments();
  await press(selector);
  await appears('.sc-menu__item');
};

const settings = async (tab: string) => {
  await mount();
  await click('[data-settings]');
  await click(`#sc-settings-tab-${tab}`);
  await appears(`#sc-settings-panel-${tab}`);
};

const linked = async () => {
  await mount();
  const [{ id }] = await backend.projects.recent();
  await backend.git.link(id, 'moi/roman');
  backend.controls.writeFile('Notes/Lien.md', 'x');
  await showDocuments();
  await appears('.sc-github__sync');
};

const review = async () => {
  await click(text);
  await userEvent.keyboard('{Control>}{Shift>}K{/Shift}{/Control}');
  await appears('sc-review-actions');
};

const run = async (script: Parameters<Simulation['controls']['scriptNextRun']>[0]) => {
  await mount();
  await backend.settings.write({ ...(await backend.settings.read()).preferences, provider: 'claude' });
  backend.controls.scriptNextRun(script);
  await review();
  await click('[data-action="clean"]');
};

const states: Record<string, () => Promise<unknown>> = {
  'the welcome screen': async () => {
    await mount();
    await userEvent.keyboard('{Control>}{Shift>}O{/Shift}{/Control}');
    await click('#sc-projects-close');
    await appears('.sc-welcome__project');
  },
  'the chooser of the projects': async () => {
    await mount();
    backend.controls.chooseFolder('Roman', {});
    const [{ id }] = await backend.projects.recent();
    await backend.projects.open();
    await backend.projects.reopen(id);
    await userEvent.keyboard('{Control>}{Shift>}O{/Shift}{/Control}');
    await appears('.sc-projects__location');
  },
  'no project of the name typed': async () => {
    await states['the chooser of the projects']();
    await userEvent.keyboard('zzz');
    await expect.poll(() => query('.sc-projects__none')?.textContent).toBe(texts.projects.none);
  },
  'the name of a new project, in the chooser': async () => {
    await states['the chooser of the projects']();
    await click('#sc-projects-create');
    await appears('.sc-projects__create input');
  },
  'a clone': async () => {
    await states['the welcome screen']();
    await click('[data-action="clone"]');
    await appears(dialog);
  },
  'a project without a document open': async () => {
    await mount(null);
    await showDocuments();
  },
  'a document': () => mount(),
  'a document whose plugin is not there': async () => {
    await mount();
    await click('.sc-tab:nth-of-type(2) [role="tab"]');
    await appears('.sc-editor__missing');
  },
  'a plain text': () => mount(files[2]),
  'a protected document': async () => {
    await mount();
    backend.controls.writeFile(files[3], '<div>\n  <p>Un</p>\n</div>\n\nDeux _mots_.\n');
    await showDocuments();
    await click(`${node(files[3])} .ds-tree__label`);
    await expect.poll(() => query('sc-document:not([hidden]) .sc-document__messages')?.textContent).toContain(texts.isProtected);
  },
  'the tree with its tags': async () => {
    await mount();
    await showDocuments();
    await appears(node(first));
  },
  'the menu of a document': async () => {
    await mount();
    await showDocuments();
    (await appears(node(first))).focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    await appears('.sc-menu__item');
  },
  'the menu of the tags': async () => {
    await states['the menu of a document']();
    await click('.sc-menu__item[data-id="tags"]');
    await appears('.sc-menu__item[role="menuitemcheckbox"]');
  },
  'a filter': async () => {
    await mount();
    await menu('[data-action="view"]');
    await click('.sc-menu__item[role="menuitemcheckbox"]');
    await userEvent.keyboard('{Escape}');
    await appears('.sc-documents__filter');
  },
  'the list of the tags': async () => {
    await mount();
    await menu('[data-action="view"]');
    await click('.sc-menu__item[data-id="manage-tags"]');
    await appears(dialog);
  },
  'a name typed in the tree': async () => {
    await mount();
    await showDocuments();
    await press('[data-action="folder"]');
    await appears('.ds-tree__input');
  },
  'a trash to confirm': async () => {
    await states['the tree with its tags']();
    query(node('Notes'))!.focus();
    await userEvent.keyboard('{Delete}');
    await appears(dialog);
  },
  'a document in conflict': async () => {
    await mount();
    await click(text);
    await userEvent.keyboard('Un ');
    backend.controls.writeFile(first, 'autre\n');
    await appears('.sc-document__choice');
  },
  'an error': async () => {
    await mount();
    backend.controls.failNext({ code: 'accessDenied', path: 'Notes' });
    backend.controls.writeFile('Notes/x.md', 'x');
    await appears('.sc-app__notice');
  },
  'the settings, appearance': () => settings('appearance'),
  'the settings, AI': () => settings('ai'),
  'the settings, data': () => settings('data'),
  'the settings, plugins': async () => {
    await mount();
    backend.controls.setPlugins(plugins());
    backend.controls.setCatalogue([
      { ...available, version: '1.1.0', needs: ['llm'] },
      { ...available, id: 'radio' },
    ]);
    await click('[data-settings]');
    await click('#sc-settings-tab-plugins');
    await click('[data-action="catalogue"]');
    await appears('[data-action="install"]');
  },
  'the settings, plugin to update': async () => {
    await states['the settings, plugins']();
    await click('[data-action="install"]');
    await appears('sc-settings-plugins dialog[open]');
  },
  'the settings, shortcuts': () => settings('shortcuts'),
  'the link to a repository': async () => {
    await mount();
    await showDocuments();
    await click('.sc-github__offer');
    await appears(dialog);
  },
  'a synchronised project': async () => {
    await linked();
    await click('.sc-github__sync');
    await expect.poll(() => query('.sc-github__state')?.textContent).toBe(texts.github.upToDate);
  },
  'a synchronisation that failed': async () => {
    await linked();
    backend.controls.failNext({ code: 'gitSignedOut' });
    await click('.sc-github__sync');
    await appears('.sc-github__failure');
  },
  'a choice after a synchronisation': async () => {
    await linked();
    backend.controls.conflictNextSync([first], 'bothChanged', { [first]: '# Le départ\n\nLe train partait à sept heures.\n' });
    await click('.sc-github__sync');
    await click('.sc-github__choice');
    await appears('sc-github-choice [data-choice]');
  },
  'the choice of a program': async () => {
    await mount();
    await review();
  },
  'the choice of a review': async () => {
    await mount();
    await backend.settings.write({ ...(await backend.settings.read()).preferences, provider: 'claude' });
    await review();
    await click('[data-action="modify"]');
    await appears('.sc-review-actions__missing');
  },
  'a review that runs': async () => {
    await run({ endless: true });
    await appears('sc-review .sc-review__buttons');
  },
  'a review that failed': async () => {
    await run({ error: { code: 'llmTimedOut', provider: 'claude' } });
    await appears('sc-review [data-action="again"]');
  },
  'a proposal': async () => {
    await run({ answer: '# Le départ\n\nLe train partait à **sept heures**.\n\nUn ajout.\n' });
    await click('[data-action="see"]');
    await appears('.sc-review-proposal__change');
  },
  'the focus mode': async () => {
    await mount();
    await click(text);
    await userEvent.keyboard('{Control>}{Shift>}F{/Shift}{/Control}');
    await appears('.sc-app__exit');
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

it('tells the tab in front from the others with the colors of the system', async () => {
  await mount();
  await commands.forceColors('active');
  const lines = [...document.querySelectorAll('.sc-tab')].map(tab => getComputedStyle(tab).borderBlockEndColor);
  const { backgroundColor } = getComputedStyle(document.body);
  expect(lines.map(color => color !== backgroundColor)).toEqual([true, false, false]);
});

describe('with the keyboard alone', () => {
  it.each([files[3], first])('leaves the text of %s with Escape, then Tab', async path => {
    if (path === files[3]) await states['a protected document']();
    else await mount(path);
    await click(text);
    await userEvent.keyboard('{Escape}{Tab}');
    // The end of the window.
    await expect.poll(() => document.activeElement).toBe(document.body);
  });

  // A tooltip drawn in a hidden panel takes the place of its button, then loses the keyboard: a defect of dot-stash 0.6.0.
  it('goes from button to button in the documents, hidden at the start', async () => {
    await page.viewport(720, 800);
    await mount();
    await userEvent.click(query('[data-panel="left"]')!);
    const panel = await appears('.sc-app__side.--left');
    await expect.poll(() => document.activeElement === panel).toBe(true);
    for (let count = 0; count < 5; count++) {
      await userEvent.keyboard('{Tab}');
      expect(panel.contains(document.activeElement)).toBe(true);
      expect(document.activeElement!.matches('.ds-tooltip')).toBe(false);
    }
  });
});
