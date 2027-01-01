import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { linux } from './linux';
import type { NativeWindow, System } from './system';
import { until, type Driver } from './webdriver';
import { windows } from './windows';

const root = resolve(import.meta.dirname, '../..');
/** What is kept of a scenario that failed. */
const results = join(root, 'test-results');

const systemOf = (platform: NodeJS.Platform): System => {
  if (platform === 'linux') return linux;
  if (platform === 'win32') return windows;
  throw new Error(`The application cannot be driven on ${platform}: its web view has no WebDriver`);
};

/** The application that the scenarios start. */
export const binary = process.env.SCRIBOUILLE_BINARY ?? join(root, 'src-tauri/target/release', systemOf(process.platform).binary);

declare global {
  interface Window {
    /** What the page refused or did not catch, since the test listens. */
    problems: string[];
    __TAURI_INTERNALS__: { invoke(command: string, given?: object): Promise<unknown> };
    /** What the user and the page did with the keyboard, the last ones: this says why a text did not get it. */
    steps: string[];
    /** When the keyboard went to another element. */
    movedAt: number;
  }
}

/** A computer of its own for a scenario: a home folder, a screen, the programs. Nothing of the one that runs the tests changes. */
export class Computer {
  display = '';
  readonly log: string;
  /** More variables for the application. */
  readonly environment: Record<string, string> = {};
  private readonly system = systemOf(process.platform);
  private readonly applications: Application[] = [];
  private shutDown?: () => Promise<void>;

  private constructor(
    /** The home folder of the user. */
    readonly home: string,
    /** What the test needs, and the user does not see. */
    readonly outside: string,
  ) {
    this.log = join(outside, 'application.log');
  }

  static async create() {
    const folder = await realpath(await mkdtemp(join(tmpdir(), 'scribouille-e2e-')));
    const computer = new Computer(join(folder, 'home'), folder);
    try {
      await mkdir(computer.home);
      computer.shutDown = await computer.system.prepare(computer);
      return computer;
    } catch (error) {
      await rm(folder, { recursive: true, force: true });
      throw error;
    }
  }

  /** The folder of a project. */
  readonly project = (name: string, ...path: string[]) => join(this.home, 'Documents', name, ...path);

  async write(path: string, content: string | Uint8Array) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }

  read(path: string) {
    return readFile(path, 'utf8');
  }

  get settingsFile() {
    return join(this.system.settingsFolder(this), 'settings.json');
  }

  get pluginsFolder() {
    return this.system.pluginsFolder(this);
  }

  async settings() {
    return JSON.parse(await this.read(this.settingsFile)) as { preferences: Record<string, unknown>; recentProjects: { folder: string }[] };
  }

  /** The folders of the projects opened before, the last one first, as the first version of the application wrote them. */
  async hasOpened(...folders: string[]) {
    const recentProjects = folders.map((folder, index) => ({ id: `project-${index}`, folder }));
    await this.write(this.settingsFile, JSON.stringify({ version: 1, preferences: { theme: 'light', provider: null }, recentProjects }));
  }

  /** Whether the web view wrote this value of `localStorage` on the disk, which it does a moment after the page. */
  async keeps(value: string) {
    const folder = dirname(this.pluginsFolder);
    const files = (await readdir(folder, { recursive: true })).filter(file => /local ?storage/i.test(file));
    const contents = await Promise.all(files.map(file => readFile(join(folder, file)).catch(() => Buffer.alloc(0))));
    return contents.some(content => content.includes(value) || content.includes(value, 0, 'utf16le'));
  }

  /** Installs a program that plays the role of Claude Code, without an account nor the network. */
  async installClaude() {
    const folder = join(this.outside, 'claude');
    await mkdir(folder);
    await this.system.installProgram(this, 'claude', `"${process.execPath}" "${join(import.meta.dirname, 'fake-claude.mjs')}" "${folder}"`);
    return {
      will: (behaviour: 'answer' | 'signedOut' | 'endless') => writeFile(join(folder, 'behaviour'), behaviour),
      /** The processes of the runs that do not end. */
      processes: async () => (existsSync(join(folder, 'runs')) ? (await this.read(join(folder, 'runs'))).trim().split('\n').map(Number) : []),
    };
  }

  async start() {
    if (!existsSync(binary)) throw new Error(`${binary} is missing: run \`npm run desktop:test\`, or give another one in SCRIBOUILLE_BINARY`);
    const { driver, window } = await this.system.start(this, binary);
    const application = new Application(driver, window);
    this.applications.push(application);
    await application.ready();
    return application;
  }

  /** Nothing went wrong in the pages, without a sign to the user. */
  async check() {
    for (const application of this.applications) await application.end(true);
  }

  /** Keeps what helps to understand a failure. */
  async report(name: string) {
    const folder = join(results, name.replace(/[^\p{L}\p{N}]+/gu, '-'));
    await rm(folder, { recursive: true, force: true });
    await mkdir(folder, { recursive: true });
    await this.applications.at(-1)?.capture(folder);
    await cp(this.log, join(folder, 'application.log')).catch(() => undefined);
    return folder;
  }

  async end() {
    for (const application of this.applications) await application.end();
    await this.shutDown?.();
    // The processes that just ended may still hold a file.
    await rm(this.outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

/** The application that runs, as the user sees it. */
export class Application {
  private isOver = false;
  private processes: number[] = [];

  constructor(
    private readonly driver: Driver,
    private readonly window: NativeWindow,
  ) {}

  /** The page is there, and the test listens to its problems. */
  async ready() {
    await this.until('the window with something in it', () => !!document.querySelector('sc-app .sc-welcome__body, sc-app .ds-tree__item, sc-app .sc-documents__empty'));
    this.processes = await this.window.processes();
    await this.run(() => {
      window.problems = [];
      document.addEventListener('securitypolicyviolation', ({ effectiveDirective, blockedURI }) =>
        window.problems.push(`Blocked by the content security policy: ${effectiveDirective} ${blockedURI}`),
      );
      window.addEventListener('error', event => window.problems.push(`Not caught: ${event.message}`));
      window.addEventListener('unhandledrejection', event => window.problems.push(`Not caught: ${event.reason?.stack ?? event.reason}`));
      window.steps = [];
      window.movedAt = 0;
      window.addEventListener('focusin', () => (window.movedAt = performance.now()), true);
      const name = (element: unknown) => (element instanceof Element ? `${element.localName}.${element.className} ${element.getAttribute('data-key') ?? ''}` : String(element));
      const note = (step: string) => (window.steps = [...window.steps.slice(-39), `${Math.round(performance.now())} ${step}, keyboard on ${name(document.activeElement)}`]);
      for (const type of ['pointerdown', 'click', 'keydown', 'focusin', 'focusout', 'scOpenDocument', 'scCurrentDocument'])
        window.addEventListener(type, ({ target }) => note(`${type} ${name(target)}`), true);
      note(`the test listens, the window ${document.hasFocus() ? 'has' : 'does not have'} the keyboard and is ${document.visibilityState}`);
      const { focus } = HTMLElement.prototype;
      HTMLElement.prototype.focus = function (options) {
        const isHidden = (element: Element | null) => !!element && getComputedStyle(element).visibility === 'hidden';
        let hiding: Element | null = isHidden(this) ? this : null;
        while (isHidden(hiding?.parentElement ?? null)) hiding = hiding!.parentElement;
        note(`focus() ${name(this)}${hiding ? `, hidden by ${name(hiding)}` : ''}`);
        focus.call(this, options);
      };
    });
  }

  /** The page loads again after this, and the test listens to the new one. */
  async reloads(act: () => Promise<void>) {
    await this.checkProblems();
    await act();
    await this.until('the page that loads again', () => !window.problems);
    await this.ready();
  }

  /** Runs a function in the page. It is sent as a text: it only knows its arguments, and what the page has. */
  run<T, A extends unknown[]>(script: (...values: A) => T, ...values: A) {
    return this.driver.run(script, ...values);
  }

  /** Waits for the page to be in a state. */
  until<T, A extends unknown[]>(what: string, script: (...values: A) => T, ...values: A) {
    return until(what, () => this.run(script, ...values));
  }

  /** The text of an element, once it is seen. */
  text(selector: string) {
    return this.until(
      `the text of ${selector}`,
      name => document.querySelector<HTMLElement>(name)?.checkVisibility() && document.querySelector<HTMLElement>(name)!.innerText,
      selector,
    );
  }

  sees(selector: string, text = '') {
    return this.until(
      `${selector} ${text && `with “${text}”`}`,
      (name, part) => [...document.querySelectorAll<HTMLElement>(name)].some(element => element.checkVisibility() && element.textContent!.includes(part)),
      selector,
      text,
    );
  }

  seesNo(selector: string) {
    return this.until(`no ${selector}`, name => ![...document.querySelectorAll(name)].some(element => element.checkVisibility()), selector);
  }

  /** Clicks with the mouse on the first element that has this text, once nothing covers it. */
  async click(selector: string, text = '') {
    const place = await this.until(
      `${selector} ${text && `with “${text}”`}, to click on`,
      (name, part) => {
        const element = [...document.querySelectorAll<HTMLElement>(name)].find(other => other.checkVisibility() && other.textContent!.includes(part));
        if (!element) return null;
        element.scrollIntoView({ block: 'nearest' });
        const box = element.getBoundingClientRect();
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
        return element.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
      },
      selector,
      text,
    );
    await this.window.click(place.x, place.y);
  }

  press(...keys: string[]) {
    return this.window.press(keys);
  }

  /**
   * Types a text, and waits for the page to have it. The web view keeps the keys while the page is busy, but not a click nor the end
   * of the window: these would come before the last letters.
   */
  async type(text: string) {
    await this.window.type(text);
    await this.until(
      `“${text}” where the keyboard is`,
      typed => {
        const field = document.activeElement;
        return (field instanceof HTMLInputElement ? field.value : (field?.textContent ?? '')).replaceAll('\u00a0', ' ').includes(typed);
      },
      text,
    );
  }

  /** Opens a document from the tree, by its name there, and waits for the keyboard to be in its text. */
  async open(name: string) {
    await this.click('.ds-tree__label', name);
    await this.canWrite(name);
  }

  /** The text of this document is in front, with the keyboard. The editor puts its selection back 20 ms after it gets the keyboard. */
  canWrite(name: string) {
    return this.until(
      `the keyboard in the text of “${name}”`,
      part => {
        const content = document.querySelector('sc-document:not([hidden]) .km-editor__content');
        const { anchorNode } = getSelection() ?? {};
        return (
          !!content &&
          content === document.activeElement &&
          performance.now() - window.movedAt > 50 &&
          !!anchorNode &&
          content.contains(anchorNode) &&
          !!document.querySelector('.sc-tab [aria-selected="true"]')?.textContent?.includes(part)
        );
      },
      name,
    );
  }

  /** The text of the document in front, a line for each paragraph. */
  writtenText() {
    return this.run(() => [...document.querySelectorAll<HTMLElement>('sc-document:not([hidden]) .km-editor__content > *')].map(block => block.textContent).join('\n'));
  }

  choosePath(title: string, path: string) {
    return this.window.choosePath(title, path);
  }

  answer(title: string, accept: boolean) {
    return this.window.answer(title, accept);
  }

  private async checkProblems() {
    expect(await this.run(() => window.problems)).toEqual([]);
  }

  /** Closes the window as the user does, and waits for the end of the application. */
  async close() {
    await this.checkProblems();
    await this.closeAtOnce();
  }

  /** The same, without a look at the page: right after `type`, the text is not saved yet. */
  async closeAtOnce() {
    await this.window.requestClose();
    await this.areOver();
    this.isOver = true;
    await this.driver.end();
  }

  /** Ends the application and its web view as the system does for the user, when the page does not answer. */
  async kill() {
    this.processes.forEach(kill);
    await this.areOver();
    this.isOver = true;
    await this.driver.end();
  }

  private areOver() {
    return until('the end of the application', () => !this.processes.some(isRunning));
  }

  async capture(folder: string) {
    await this.window.capture(join(folder, 'screen.png'));
    if (this.isOver) return;
    await this.driver.screenshot().then(
      image => writeFile(join(folder, 'page.png'), image),
      () => undefined,
    );
    const state = await this.run(() => ({
      problems: window.problems,
      steps: window.steps,
      hasFocus: document.hasFocus(),
      keyboard: document.activeElement?.outerHTML.slice(0, 200),
      selection: getSelection()?.anchorNode?.parentElement?.outerHTML.slice(0, 200),
      text: document.body.innerText.slice(0, 2000),
      now: Math.round(performance.now()),
      // The components that wait for their data or for their code, and what was answered last (only on Windows: WebKitGTK does not tell). A
      // request without an answer is not there.
      loading: [...document.querySelectorAll('*')]
        .filter(({ localName, classList }) => localName.includes('-') && !classList.contains('hydrated'))
        .map(({ localName }) => localName),
      requests: performance
        .getEntriesByType('resource')
        .slice(-25)
        .map(({ name, startTime, duration }) => `${Math.round(startTime)} +${Math.round(duration)} ${name}`),
    })).catch(String);
    await writeFile(join(folder, 'page.json'), JSON.stringify(state, null, 2));
  }

  /** At the end of a scenario, when the user did not close the window. */
  async end(check = false) {
    if (this.isOver) return;
    try {
      if (check) await this.checkProblems();
    } finally {
      this.isOver = true;
      await this.driver.end();
      // The web view may outlive a session that is cut short.
      this.processes.forEach(kill);
      await this.areOver();
    }
  }
}

const kill = (pid: number) => {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // It has ended.
  }
};

/** Whether a process is there. One that has ended, and that nobody asked about, is not. */
export const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (process.platform !== 'linux') return true;
  try {
    return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'));
  } catch {
    return false;
  }
};

/** What a user does, on a computer of its own. `onLinuxOnly`: it has a native dialog, or a program that only Linux can fake. */
export const scenario = (name: string, run: (computer: Computer) => Promise<void>, { onLinuxOnly = false } = {}) => {
  it.skipIf(onLinuxOnly && process.platform !== 'linux')(name, async () => {
    const computer = await Computer.create();
    try {
      await run(computer);
      await computer.check();
    } catch (error) {
      const folder = await computer.report(name);
      // An error of its own: the message of some, such as the end of a delay, cannot change.
      // The log of the CI is easier to reach than its files.
      const [page, log] = await Promise.all(['page.json', 'application.log'].map(file => readFile(join(folder, file), 'utf8').catch(() => '')));
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${message}\nIn ${folder}:\n${page}\n${log.slice(-2000)}`, { cause: error });
    } finally {
      await computer.end();
    }
  });
};
