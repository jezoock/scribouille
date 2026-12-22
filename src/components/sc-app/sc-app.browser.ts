import { describe, expect, it } from 'vitest';
import { commands, userEvent } from 'vitest/browser';
import { fr as texts } from '../../i18n/fr';

type StencilElement = HTMLElement & { componentOnReady: () => Promise<unknown> };

const find = <T extends Element = HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`No element matches ${selector}`);
  return element;
};

/** The application, once its editor shows its text. */
const mount = async () => {
  document.body.innerHTML = '<sc-app></sc-app>';
  await customElements.whenDefined('sc-app');
  await find<StencilElement>('sc-app').componentOnReady();
  await expect.poll(() => document.querySelector('.km-editor__content h1')?.textContent).toBe('Bienvenue dans Scribouille');
  return { editor: find<HTMLKmEditorElement>('km-editor'), toggle: find('ds-trigger') };
};

const background = (selector: string) => getComputedStyle(find(selector)).backgroundColor;
const color = (selector: string) => getComputedStyle(find(selector)).color;

/** The colors of the page, of a component of dot-stash and of the components of k-meleon. */
const colors = () => ({
  page: background('body'),
  text: color('body'),
  button: color('ds-trigger'),
  editor: background('km-editor'),
  editorText: color('km-editor'),
  toolbar: background('km-toolbar'),
});

const light = {
  page: 'rgb(251, 248, 241)',
  text: 'rgb(43, 39, 33)',
  button: 'rgb(74, 68, 57)',
  editor: 'rgb(251, 248, 241)',
  editorText: 'rgb(43, 39, 33)',
  toolbar: 'rgb(244, 239, 228)',
};

const dark = {
  page: 'rgb(29, 27, 24)',
  text: 'rgb(228, 221, 207)',
  button: 'rgb(201, 193, 178)',
  editor: 'rgb(29, 27, 24)',
  editorText: 'rgb(228, 221, 207)',
  toolbar: 'rgb(37, 35, 32)',
};

describe('sc-app', () => {
  it('loads the Markdown type of the editor, with its toolbar in French', async () => {
    const { editor } = await mount();
    expect(editor.value).toBe(texts.sampleText);
    expect(find('.km-editor__content strong').textContent).toBe('Markdown');
    expect(find('km-toolbar').getAttribute('aria-label') ?? find('km-toolbar [role="toolbar"]').getAttribute('aria-label')).toBe('Mise en forme du texte');
  });

  it('emits the text the user types, and keeps it when the theme changes', async () => {
    const { editor, toggle } = await mount();
    const values: string[] = [];
    editor.addEventListener('kmInput', event => values.push((event as CustomEvent<{ value: string }>).detail.value));

    await userEvent.click(find('.km-editor__content h1'));
    await userEvent.keyboard('{End} !');
    expect(values.at(-1)).toMatch(/^# Bienvenue dans Scribouille !\n/);

    await userEvent.click(toggle);
    await expect.poll(() => toggle.textContent).toBe(texts.themeToLight);
    expect(editor.value).toBe(values.at(-1));
  });

  it('toggles the colors of the page, of dot-stash and of k-meleon, with the pointer and the keyboard', async () => {
    const { toggle } = await mount();
    expect(colors()).toEqual(light);

    await userEvent.click(toggle);
    await userEvent.unhover(toggle);
    await expect.poll(colors).toEqual(dark);

    toggle.focus();
    await userEvent.keyboard('{Enter}');
    await expect.poll(colors).toEqual(light);
  });

  it('follows the system, unless the user chose a mode', async () => {
    await commands.emulateColorScheme('dark');
    const { toggle } = await mount();
    await expect.poll(colors).toEqual(dark);

    await userEvent.click(toggle);
    await userEvent.unhover(toggle);
    await expect.poll(colors).toEqual(light);
  });

  it('has the simulation as its backend in a browser', async () => {
    await mount();
    const { backend } = find<HTMLScAppElement>('sc-app');
    const [{ id }] = await backend!.projects.recent();
    await backend!.projects.reopen(id);
    expect((await backend!.documents.tree(id)).length).toBeGreaterThan(0);
  });

  it('loads everything from its own origin', async () => {
    await mount();
    const origins = performance.getEntriesByType('resource').map(({ name }) => new URL(name).origin);
    expect([...new Set(origins)]).toEqual([location.origin]);
  });
});
