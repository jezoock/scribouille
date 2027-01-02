import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { toBackendError } from '../../src/backend/errors';
import type { EntryPath, ProviderId } from '../../src/backend/generated';
import { createSimulation, type Simulation } from '../../src/backend/simulation/simulation';
import { fr as app } from '../../src/i18n/fr';
import { officialLoader, officialPlugins } from '../../test/plugins/official';
import { fr as texts } from './fr';

// The pause before a save is over: a second, and some time to write.
const saved = { timeout: 4000 };

let backend: Simulation;
let editor: HTMLScEditorElement;

const query = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const find = <T extends Element = HTMLElement>(selector: string): T => {
  const element = query<T>(selector);
  if (!element) throw new Error(`No element matches ${selector}`);
  return element;
};
const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));

const front = 'sc-document:not([hidden])';
const content = () => find(`${front} .km-editor__content`);
/** The text as it is read, a line for each paragraph. */
const text = () => content().innerText.trim().replace(/\n+/g, '\n');
const kmEditor = () => find<HTMLKmEditorElement>(`${front} km-editor`);
const onDisk = (path: EntryPath) => {
  const bytes = backend.controls.readFile(path);
  return bytes && new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
};
const type = (keys: string) => userEvent.keyboard(keys);
const shortcut = () => type('{Control>}{Shift>}K{/Shift}{/Control}');
const undo = () => type('{Control>}z{/Control}');
const toEnd = () => type('{Control>}{End}{/Control}');
const hasFocus = (element: () => Element | null) => expect.poll(() => document.activeElement === element()).toBe(true);
const appears = (selector: string) => expect.poll(() => query(selector)?.checkVisibility() ?? false).toBe(true);
const isGone = (selector: string) => expect.poll(() => query(selector)).toBeNull();
const status = () => find('review-panel [role="status"]').textContent;
const line = () => query('.review-panel__line p')?.textContent;
const panel = () => query('.review-actions__panel');
const click = (selector: string) => userEvent.click(find(selector));
const answer = (name: string) => click(`[data-answer="${name}"]`);

/** The differences as they are read: `-removed-`, `+added+`. */
const shown = () =>
  all('.review-proposal__line')
    .map(element => {
      const copy = element.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('.ds-visually-hidden').forEach(hidden => hidden.remove());
      copy.querySelectorAll('del').forEach(piece => piece.replaceWith(`-${piece.textContent}-`));
      copy.querySelectorAll('ins').forEach(piece => piece.replaceWith(`+${piece.textContent}+`));
      return copy.textContent!;
    })
    .filter(value => value.trim());

const start = async (files: Record<string, string>, provider: ProviderId | null = 'claude') => {
  if (provider) await backend.llm.choose(provider);
  backend.controls.setPlugins(await officialPlugins('review'));
  backend.controls.chooseFolder('Roman', files);
  await backend.projects.open();
  // The window opens the last project again.
  const app = Object.assign(document.createElement('sc-app'), { backend, pluginLoader: officialLoader });
  document.body.replaceChildren(app);
  await expect.poll(() => query('.sc-editor__empty')?.checkVisibility() ?? false).toBe(true);
  editor = find<HTMLScEditorElement>('sc-editor');
};

const open = async (path: EntryPath) => {
  await editor.openDocument(path);
  await hasFocus(content);
};

/** Selects these words in the document in front, as the user would. */
const select = async (words: string) => {
  const walker = document.createTreeWalker(content(), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const index = node.textContent!.indexOf(words);
    if (index < 0) continue;
    getSelection()!.setBaseAndExtent(node, index, node, index + words.length);
    await expect.poll(async () => (await kmEditor().getSelectedValue()).value).toBe(words.trim() ? words : '');
    return;
  }
  throw new Error(`No text with ${words}`);
};

/** A promise that ends when the test wants. */
const gate = () => {
  let release!: () => void;
  const until = new Promise<void>(resolve => (release = resolve));
  return { until, release };
};

const ask = async (action: 'clean' | 'improve' = 'clean') => {
  await shortcut();
  await appears(`[data-action="${action}"]`);
  await click(`[data-action="${action}"]`);
  await hasFocus(content);
};

/** Asks, waits for the answer, and shows the differences. */
const review = async (script?: string) => {
  if (script !== undefined) backend.controls.scriptNextRun({ answer: script });
  await ask();
  await appears('[data-action="see"]');
  await click('[data-action="see"]');
  await appears('review-proposal');
};

beforeEach(() => {
  backend = createSimulation({ pace: 5 });
  // The class of the errors of this file is not the one of the build: they are given as they come from Tauri.
  for (const domain of [backend.documents, backend.llm, backend.settings]) {
    for (const [name, access] of Object.entries(domain)) {
      (domain as unknown as Record<string, unknown>)[name] = (...args: unknown[]) =>
        (access as (...args: unknown[]) => Promise<unknown>).apply(domain, args).catch(reason => Promise.reject(toBackendError(reason).details));
    }
  }
});

afterEach(() => {
  expect(query('.sc-app__notice p')?.textContent ?? '').toBe('');
  // Stops what runs.
  document.body.replaceChildren();
});

const one = "# Un\n\nIl pleut sur l'horloge...\n\nLe train part.\n";
const two = '# Deux\n\nIl neige.\n';

describe('the choice of an action', () => {
  it('asks for the program the first time, says where the text goes, and keeps the answer', async () => {
    await start({ 'Un.md': one }, null);
    await open('Un.md');
    await shortcut();
    await appears('[data-program="claude"]');
    expect(panel()!.textContent).toContain(texts.programTitle);
    expect(query('[data-action="clean"]')).toBeNull();
    expect(find('[data-program="claude"]').textContent).toContain(texts.destinations.claude);
    expect(find('[data-program="codex"]').textContent).toContain(texts.notInstalled);
    expect(find('[data-program="codex"]').tagName).toBe('DIV');
    expect(query('[data-program="custom"]')).toBeNull();
    await hasFocus(() => query('[data-program="claude"]'));
    await click('[data-program="ollama"]');
    await hasFocus(() => query('[data-action="clean"]'));
    expect(panel()!.textContent).toContain(texts.destinations.ollama);
    await expect.poll(async () => (await backend.llm.choice()).provider).toBe('ollama');
    // Changed at the same place.
    await click('[data-action="change"]');
    await hasFocus(() => query('[data-program="ollama"]'));
    await click('[data-program="claude"]');
    await expect.poll(async () => (await backend.llm.choice()).provider).toBe('claude');
  });

  it('says that no program is installed', async () => {
    backend.llm.providers = async () => (['claude', 'codex', 'antigravity', 'ollama', 'custom'] as const).map(id => ({ id, available: false, service: null }));
    await start({ 'Un.md': one }, null);
    await open('Un.md');
    await shortcut();
    await expect.poll(() => panel()?.textContent).toContain(`${texts.noProgram} ${texts.orSettings}`);
    expect(all('[data-program]').map(element => element.dataset.program)).toEqual(['claude', 'codex', 'antigravity', 'ollama']);
    expect(all('.review-actions__panel button')).toEqual([]);
    await type('{Escape}');
    await isGone('.review-actions__panel');
    await hasFocus(content);
  });

  it('asks again when the program of the last time is gone', async () => {
    await start({ 'Un.md': one }, 'codex');
    await open('Un.md');
    await shortcut();
    await expect.poll(() => panel()?.textContent).toContain(texts.programGone('codex'));
  });

  it('says what would be sent, keeps the selection in sight, and gives it back', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    await shortcut();
    await hasFocus(() => query('[data-action="clean"]'));
    expect(find('#review-actions-title').textContent).toBe(texts.document(texts.wordCount(8)));
    await shortcut();
    await isGone('.review-actions__panel');
    await hasFocus(content);
    await select('train part');
    await click('[data-panel="review--text"]');
    await hasFocus(() => query('[data-action="clean"]'));
    expect(find('#review-actions-title').textContent).toBe(texts.selection(texts.wordCount(2)));
    expect(find('[data-panel="review--text"]').getAttribute('aria-expanded')).toBe('true');
    expect(Array.from(CSS.highlights.get('review-selection')!, String)).toEqual(['train part']);
    find('textarea').focus();
    expect(Array.from(CSS.highlights.get('review-selection')!, String)).toEqual(['train part']);
    await type('{Escape}');
    await hasFocus(content);
    expect(getSelection()!.toString()).toBe('train part');
    expect(CSS.highlights.has('review-selection')).toBe(false);
    expect(onDisk('Un.md')).toBe(one);
  });

  it('goes with the keyboard, and closes when the user goes elsewhere', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    await shortcut();
    await hasFocus(() => query('[data-action="clean"]'));
    await type('{Tab}');
    await hasFocus(() => query('[data-action="improve"]'));
    await type('{Tab}');
    await hasFocus(() => query('#review-actions-instruction'));
    // Nothing to ask yet.
    await type('{Enter}');
    await appears('#review-actions-missing');
    await type('au présent');
    await isGone('#review-actions-missing');
    await userEvent.click(content());
    await isGone('.review-actions__panel');
    // The instruction is still there.
    await shortcut();
    await appears('#review-actions-instruction');
    expect(find<HTMLTextAreaElement>('#review-actions-instruction').value).toBe('au présent');
    await userEvent.click(find('#review-actions-instruction'));
    await type('{Enter}');
    await isGone('.review-actions__panel');
    await expect.poll(line).toBe(texts.ready(texts.title('modify', false), 2));
  });

  it('has nothing to do in an empty document, nor in one that cannot be written', async () => {
    await start({ 'Vide.md': '---\ntitle: Rien\n---\n', 'Un.md': one, 'Page.md': '<div>\n  <p>Un</p>\n</div>\n' });
    await open('Vide.md');
    await shortcut();
    await expect.poll(() => panel()?.textContent).toBe(texts.empty);
    await type('{Escape}');
    await hasFocus(content);
    // The rich view would change this one: it can only be read there.
    await open('Page.md');
    kmEditor().mode = 'rich';
    await expect.poll(() => kmEditor().readonly).toBe(true);
    await shortcut();
    await expect.poll(() => panel()?.textContent).toBe(texts.readonly);
  });
});

describe('a run', () => {
  it('lets the user write, says what comes, and stops', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    backend.controls.scriptNextRun({ endless: true });
    await ask();
    const title = texts.title('clean', false);
    await expect.poll(status).toBe(texts.started(title));
    await expect.poll(line, { timeout: 3000 }).toContain(texts.received('').trim());
    expect(line()).toContain(texts.by('claude'));
    await toEnd();
    await type(' Vite.');
    expect(text()).toContain('Le train part. Vite.');
    await shortcut();
    await hasFocus(() => query('[data-action="stop"]'));
    await type('{Escape}');
    await hasFocus(content);
    await type('!');
    await click('[data-action="stop"]');
    await isGone('.review-panel__line');
    expect(status()).toBe(texts.stopped);
    await hasFocus(content);
    await expect.poll(() => onDisk('Un.md'), saved).toBe(one.replace('part.', 'part. Vite.!'));
    // Another one can start at once.
    await ask();
    await expect.poll(line).toBe(texts.ready(title, 1));
  });

  it('says what failed, where it was, and starts again', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    backend.controls.scriptNextRun({ error: { code: 'llmUnavailable', provider: 'claude' } });
    await ask();
    await appears('[data-action="again"]');
    expect(status()).toBe(line());
    expect(line()).toContain('Claude');
    await hasFocus(content);
    await click('[data-action="again"]');
    await expect.poll(line).toBe(texts.ready(texts.title('clean', false), 1));
    expect(text()).toContain("l'horloge...");
  });

  it('does not say that a proposal is refused when there was none', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    backend.controls.scriptNextRun({ error: { code: 'llmTimedOut', provider: 'claude' } });
    await ask();
    await appears('[data-action="again"]');
    await click('[data-action="close"]');
    await isGone('.review-panel__line');
    await expect.poll(status).toBe('');
  });

  it('says that there is nothing to change', async () => {
    await start({ 'Deux.md': two });
    await open('Deux.md');
    await ask();
    await expect.poll(line).toBe(texts.same(texts.title('clean', false)));
    expect(query('[data-action="see"]')).toBeNull();
    await click('[data-action="close"]');
    await isGone('.review-panel__line');
    await hasFocus(content);
  });

  it('goes on in another tab, follows a new name, and ends with its tab', async () => {
    await start({ 'Un.md': one, 'Deux.md': two });
    await open('Un.md');
    const { until, release } = gate();
    backend.controls.scriptNextRun({ until });
    await ask();
    await open('Deux.md');
    await expect.poll(line).toContain(texts.title('clean', false, 'Un'));
    await toEnd();
    await type(' Fort.');
    await editor.entryMoved('Un.md', 'Premier.md');
    await expect.poll(line).toContain(texts.title('clean', false, 'Premier'));
    release();
    await expect.poll(line).toBe(texts.ready(texts.title('clean', false, 'Premier'), 1));
    await hasFocus(content);
    expect(text()).toBe('Deux\nIl neige. Fort.');
    await click('[data-action="see"]');
    await appears('review-proposal');
    expect(find('[role="tab"][aria-selected="true"]').textContent).toContain('Premier');
    // In front of another tab, the text is there.
    await open('Deux.md');
    expect(query('review-proposal')).toBeNull();
    await expect.poll(line).toContain('Premier');
    backend.controls.scriptNextRun({ endless: true });
  });

  it('is stopped by the end of its tab', async () => {
    await start({ 'Un.md': one, 'Deux.md': two });
    const cancelled: string[] = [];
    const { cancel } = backend.llm;
    backend.llm.cancel = async id => {
      cancelled.push(id);
      await cancel(id);
    };
    await open('Deux.md');
    await open('Un.md');
    backend.controls.scriptNextRun({ endless: true });
    await ask();
    await expect.poll(line, { timeout: 3000 }).toContain(texts.received('').trim());
    await type('{Control>}w{/Control}');
    await isGone('.review-panel__line');
    await expect.poll(() => cancelled).toEqual(['run-1']);
    await hasFocus(content);
    // And by the one of the project.
    backend.controls.scriptNextRun({ endless: true });
    await ask();
    await expect.poll(line, { timeout: 3000 }).toContain(texts.received('').trim());
    editor.remove();
    await expect.poll(() => cancelled).toEqual(['run-1', 'run-2']);
  });
});

describe('the window', () => {
  it('shows nothing of it in another project, whose own request can start', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    backend.controls.scriptNextRun({ endless: true });
    await ask();
    await appears('[data-action="stop"]');
    backend.controls.chooseFolder('Autre', { 'Deux.md': "# Deux\n\nL'aube.\n" });
    await type('{Control>}{Shift>}O{/Shift}{/Control}');
    await click('#sc-projects-open');
    await expect.poll(() => query('h1')?.textContent).toBe('Autre');
    await appears('.sc-editor__empty');
    expect(query('review-panel')).toBeNull();
    await appears('.ds-tree__item[data-key="Deux.md"]');
    await click('.ds-tree__item[data-key="Deux.md"]');
    await hasFocus(() => query(`${front} .km-editor__content`));
    await ask();
    await expect.poll(line).toBe(texts.ready(texts.title('clean', false), 1));
  });

  it('gives its keyboard to the settings, then to the text', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    await shortcut();
    await hasFocus(() => query('[data-action="clean"]'));
    await type('{Control>},{/Control}');
    await appears('sc-settings dialog');
    await isGone('review-actions');
    // Under the settings, the shortcut does nothing.
    await shortcut();
    await type('{Escape}');
    await isGone('sc-settings');
    await hasFocus(content);
    expect(query('review-actions')).toBeNull();
  });
});

describe('a proposal', () => {
  it('is shown, accepted in one step to undo, and saved', async () => {
    await start({ 'Un.md': `---\ntitle: Un\n---\n\n${one}` });
    await open('Un.md');
    let sent = '';
    const { run } = backend.llm;
    backend.llm.run = (request, onEvent) => {
      sent = request.text;
      return run(request, onEvent);
    };
    await ask();
    await expect.poll(line).toBe(texts.ready(texts.title('clean', false), 1));
    expect(status()).toBe(line());
    // The front matter is never sent.
    expect(sent.trim()).toBe(one.trim());
    await shortcut();
    await appears('review-proposal');
    await hasFocus(() => query('.review-proposal__scroller'));
    expect(content().checkVisibility()).toBe(false);
    expect(shown()).toEqual(['# Un', "Il pleut sur l-'-+’+horloge-...-+…+", 'Le train part.']);
    expect(onDisk('Un.md')).toContain(one);
    await answer('accept');
    await isGone('review-proposal');
    await hasFocus(content);
    expect(status()).toBe(texts.accepted('Ctrl+Z'));
    expect(text()).toBe('Un\nIl pleut sur l’horloge…\nLe train part.');
    await expect.poll(() => onDisk('Un.md'), saved).toBe(`---\ntitle: Un\n---\n\n${one.replace("'", '’').replace('...', '…')}`);
    await undo();
    expect(text()).toBe("Un\nIl pleut sur l'horloge...\nLe train part.");
    await expect.poll(() => onDisk('Un.md'), saved).toBe(`---\ntitle: Un\n---\n\n${one}`);
  });

  it('waits when the user goes back to the text, and goes when it is refused', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    await review();
    await type('{Escape}');
    await isGone('review-proposal');
    await hasFocus(content);
    await appears('[data-action="see"]');
    await shortcut();
    await appears('review-proposal');
    await answer('refuse');
    await isGone('review-proposal');
    await hasFocus(content);
    expect(query('.review-panel__line')).toBeNull();
    expect(status()).toBe(texts.refused);
    expect([text(), onDisk('Un.md')]).toEqual(["Un\nIl pleut sur l'horloge...\nLe train part.", one]);
  });

  it('of the document keeps what was typed meanwhile', async () => {
    await start({ 'Un.md': "# Un\n\nL'aube...\n\nL'aurore...\n\nLe train part.\n" });
    await open('Un.md');
    const { until, release } = gate();
    backend.controls.scriptNextRun({ until });
    await ask();
    await toEnd();
    await type(' Vite.{Enter}Encore.');
    await select('aurore');
    await type('orage');
    release();
    await appears('[data-action="see"]');
    await click('[data-action="see"]');
    await appears('review-proposal');
    expect(find('.review-proposal__notes').textContent).toBe(texts.kept(1));
    expect(shown()).toEqual(['# Un', "L-'-+’+aube-...-+…+", "L'orage..."]);
    await answer('accept');
    await hasFocus(content);
    expect(text()).toBe("Un\nL’aube…\nL'orage...\nLe train part. Vite.\nEncore.");
    await undo();
    expect(text()).toBe("Un\nL'aube...\nL'orage...\nLe train part. Vite.\nEncore.");
  });

  it('of the document follows another application, and is only written as it was shown', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    await review();
    backend.controls.writeFile('Un.md', one.replace('part', 'arrive'));
    await expect.poll(() => shown().at(-1), saved).toBe('Le train arrive.');
    expect(find('.review-proposal__notes').textContent).toBe(texts.updated);
    // At the last moment.
    void kmEditor().setValue(kmEditor().value.replace('arrive', 'recule'), { emit: true });
    find('[data-answer="accept"]').click();
    await expect.poll(() => shown().at(-1)).toBe('Le train recule.');
    expect(text()).not.toContain('…');
    await answer('accept');
    await hasFocus(content);
    expect(text()).toBe('Un\nIl pleut sur l’horloge…\nLe train recule.');
  });

  it('of the document follows what is typed in another place of the page', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    const card = await editor.store.use('Un.md');
    await review();
    card.edit(one.replace('part', 'arrive'));
    await expect.poll(() => shown().at(-1)).toBe('Le train arrive.');
    // The document is unsaved already: nothing tells the proposal, which is only written as it was shown.
    card.edit(one.replace('part', 'recule'));
    find('[data-answer="accept"]').click();
    await expect.poll(() => shown().at(-1)).toBe('Le train recule.');
    expect(find('.review-proposal__notes').textContent).toBe(texts.updated);
    expect(card.text).toBe(one.replace('part', 'recule'));
    await answer('accept');
    await hasFocus(content);
    expect(text()).toBe('Un\nIl pleut sur l’horloge…\nLe train recule.');
    expect(card.text).toBe('# Un\n\nIl pleut sur l’horloge…\n\nLe train recule.\n');
    await expect.poll(() => onDisk('Un.md'), saved).toBe(card.text);
  });

  it('of the selection only changes the selection, wherever it went', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    await select("l'horloge...");
    const { until, release } = gate();
    backend.controls.scriptNextRun({ until, answer: 'le *toit*.' });
    await ask();
    await userEvent.click(content().querySelector('h1')!);
    await type(' premier');
    release();
    await appears('[data-action="see"]');
    await click('[data-action="see"]');
    await appears('review-proposal');
    await answer('accept');
    await hasFocus(content);
    expect(text()).toBe('Un premier\nIl pleut sur le toit.\nLe train part.');
    await expect.poll(() => onDisk('Un.md'), saved).toBe('# Un premier\n\nIl pleut sur le *toit*.\n\nLe train part.\n');
    await undo();
    expect(text()).toBe("Un premier\nIl pleut sur l'horloge...\nLe train part.");
  });

  it('of a selection with spaces around keeps them', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    getSelection()!.setBaseAndExtent(content().querySelectorAll('p')[1].firstChild!, 2, content().querySelectorAll('p')[1].firstChild!, 9);
    await expect.poll(async () => (await kmEditor().getSelectedValue()).empty).toBe(false);
    backend.controls.scriptNextRun({ answer: 'convoi' });
    await ask();
    await appears('[data-action="see"]');
    await click('[data-action="see"]');
    await appears('review-proposal');
    await answer('accept');
    await hasFocus(content);
    expect(text()).toBe("Un\nIl pleut sur l'horloge...\nLe convoi part.");
  });

  it('of a selection that changed is not written, and can be copied', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    await select("l'horloge...");
    const { until, release } = gate();
    backend.controls.scriptNextRun({ until, answer: 'le toit.' });
    await ask();
    await select('horloge');
    await type('escalier');
    release();
    await appears('[data-action="see"]');
    await click('[data-action="see"]');
    await appears('review-proposal');
    await answer('accept');
    await expect.poll(() => query('.review-proposal__notes')?.textContent).toBe(texts.stale);
    expect(status()).toBe(texts.stale);
    expect(query('[data-answer="accept"]')).toBeNull();
    let copied = '';
    const onCopy = (event: ClipboardEvent) => (copied = event.clipboardData!.getData('text/plain'));
    // The answer of the component comes first, and stops there: what it leaves in the clipboard is read by a paste.
    window.addEventListener('copy', onCopy);
    await answer('copy');
    window.removeEventListener('copy', onCopy);
    await expect.poll(() => query('.review-proposal__notes')?.textContent).toBe(texts.copied);
    expect(copied).toBe('');
    await answer('back');
    await hasFocus(content);
    expect(text()).toBe("Un\nIl pleut sur l'escalier...\nLe train part.");
    await toEnd();
    await type(' {Control>}v{/Control}');
    await expect.poll(text).toBe("Un\nIl pleut sur l'escalier...\nLe train part. le toit.");
    // A new request starts from the choice.
    await shortcut();
    await appears('review-proposal');
    await answer('accept');
    await expect.poll(() => query('.review-proposal__notes')?.textContent).toBe(texts.stale);
    await answer('again');
    await appears('.review-actions__panel');
  });

  it('is written as it was shown, whatever the LLM answers', async () => {
    const before = "# Un\n\n* un\n* deux\n\nIl pleut sur l'horloge...\n\n> Le train part.\n";
    const answers = [
      'Un\n==\n\n- un\n- deux\n    - trois\n\nIl *pleut* __fort__.\n',
      '# Un\n\n1) un\n2) deux\n\n| a | b |\n|--|:-:|\n| 1 | 2 |\n\n![x](y.png "z")\n',
      '<div>\n  <p>Un</p>\n</div>\n\n~~~js\nlet a;\n~~~\n\n[x]\n\n[x]: http://a.fr\n',
      'Un\\\ndeux  \ntrois\r\nquatre\n\n***\n\n- [ ] a\n- [x] b\n\n&nbsp; &copy; <b>c</b>',
      'Plus rien.',
    ];
    await start(Object.fromEntries(answers.map((_, index) => [`${index}.md`, before])));
    for (const [index, value] of answers.entries()) {
      await open(`${index}.md`);
      await review(value);
      const { after } = find<HTMLReviewProposalElement>('review-proposal').outcome;
      await answer('accept');
      await hasFocus(content);
      expect(kmEditor().value.trim()).toBe(after.trim());
      await expect.poll(() => onDisk(`${index}.md`)?.trim(), saved).toBe(after.trim());
      await undo();
      await expect.poll(() => onDisk(`${index}.md`), saved).toContain('horloge...');
    }
  });

  it('is accepted in a document in conflict or gone, whose own choice stays', async () => {
    await start({ 'Un.md': one, 'Deux.md': "# Deux\n\nL'aube.\n" });
    await open('Un.md');
    await toEnd();
    await type(' Vite.');
    backend.controls.writeFile('Un.md', two);
    const message = () => find(`${front} .sc-document__messages`).textContent;
    await expect.poll(message).toContain(app.inConflict('Un.md'));
    await review();
    await answer('accept');
    await hasFocus(content);
    expect(text()).toBe('Un\nIl pleut sur l’horloge…\nLe train part. Vite.');
    expect(message()).toContain(app.inConflict('Un.md'));
    // The version of the other application is only replaced when the user says so.
    expect(onDisk('Un.md')).toBe(two);
    await open('Deux.md');
    backend.controls.removeEntry('Deux.md');
    await expect.poll(message).toContain(app.isGone('Deux.md'));
    await review();
    await answer('accept');
    await hasFocus(content);
    expect(text()).toBe('Deux\nL’aube.');
    expect(onDisk('Deux.md')).toBeUndefined();
  });

  it('says when it is far shorter, and when the rich view cannot hold it', async () => {
    await start({ 'Un.md': `# Un\n\n${'Il pleut sur la gare. '.repeat(10).trim()}\n` });
    await open('Un.md');
    await review('# Un\n\nIl pleut.\n\n<div>\n  <p>Fin</p>\n</div>\n');
    expect(find('.review-proposal__notes').textContent).toContain('bien plus courte');
    expect(find('.review-proposal__notes').textContent).toContain('<p>Fin</p>');
  });
});

describe('the other views and types', () => {
  it('writes the text as it is in the source view', async () => {
    await start({ 'Un.md': '* un\n* deux...\n' });
    await open('Un.md');
    kmEditor().mode = 'source';
    await expect.poll(() => content().closest('.km-editor--source')).not.toBeNull();
    await hasFocus(content);
    await review();
    expect(shown()).toEqual(['* un', '* deux-...-+…+']);
    await answer('accept');
    await hasFocus(content);
    await expect.poll(() => onDisk('Un.md'), saved).toBe('* un\n* deux…\n');
  });

  it('refuses a selection of the other view', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    await select("l'horloge...");
    await review('le toit.');
    await type('{Escape}');
    await hasFocus(content);
    kmEditor().mode = 'source';
    await expect.poll(() => content().closest('.km-editor--source')).not.toBeNull();
    await shortcut();
    await appears('review-proposal');
    await answer('accept');
    await expect.poll(() => query('.review-proposal__notes')?.textContent).toBe(texts.stale);
    expect(onDisk('Un.md')).toBe(one);
  });

  it('takes a proposal of the document in the other view', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    await review();
    await type('{Escape}');
    await hasFocus(content);
    kmEditor().mode = 'source';
    await expect.poll(() => content().closest('.km-editor--source')).not.toBeNull();
    await shortcut();
    await appears('review-proposal');
    await answer('accept');
    await expect.poll(() => onDisk('Un.md'), saved).toBe(one.replace("'", '’').replace('...', '…'));
  });

  it('changes a plain text', async () => {
    await start({ 'Notes.txt': "l'un...\n  l'autre\n" });
    await open('Notes.txt');
    await review();
    await answer('accept');
    await hasFocus(content);
    await expect.poll(() => onDisk('Notes.txt'), saved).toBe('l’un…\n  l’autre\n');
  });

  it('writes in a block of code what is proposed, without its syntax', async () => {
    await start({ 'Un.md': '# Un\n\n```\nlet a = 1;\nlet b = 2;\n```\n' });
    await open('Un.md');
    const types: string[] = [];
    const { run } = backend.llm;
    backend.llm.run = (request, onEvent) => {
      types.push(request.type);
      return run(request, onEvent);
    };
    await select('let a = 1;');
    await review('const a = *1*;');
    await answer('accept');
    await hasFocus(content);
    expect(types).toEqual(['plain']);
    await expect.poll(() => onDisk('Un.md'), saved).toBe('# Un\n\n```\nconst a = *1*;\nlet b = 2;\n```\n');
  });

  it('is there in the focus mode: the shortcut, the line, the differences', async () => {
    await start({ 'Un.md': one });
    await open('Un.md');
    await type('{Control>}{Shift>}F{/Shift}{/Control}');
    await expect.poll(() => query('[data-panel="review--text"]')?.checkVisibility()).toBeFalsy();
    await ask();
    await appears('[data-action="see"]');
    const { bottom } = find('.sc-document__scroller').getBoundingClientRect();
    expect(bottom).toBeLessThanOrEqual(find('.review-panel__line').getBoundingClientRect().top + 1);
    await shortcut();
    await appears('review-proposal');
    await answer('accept');
    await hasFocus(content);
    expect(text()).toContain('l’horloge…');
  });
});
