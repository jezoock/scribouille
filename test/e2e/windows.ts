import { execFile } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import type { Computer } from './computer';
import type { NativeWindow, System } from './system';
import { Driver, until } from './webdriver';

const run = promisify(execFile);

/** The codes that WebDriver has for the keys that are not a character. */
const keyCodes: Record<string, string> = {
  Control: '\uE009',
  Shift: '\uE008',
  Enter: '\uE007',
  Escape: '\uE00C',
  Tab: '\uE004',
  Home: '\uE011',
  End: '\uE010',
  ArrowLeft: '\uE012',
  ArrowUp: '\uE013',
  ArrowRight: '\uE014',
  ArrowDown: '\uE015',
};

const identifier = 'io.github.jezoock.scribouille';
const settingsFolder = () => join(process.env.APPDATA!, identifier);
const dataFolder = () => join(process.env.LOCALAPPDATA!, identifier);
const programsFolder = (computer: Computer) => join(computer.home, 'bin');

/** The window through Edge WebDriver, whose keys come in the page as those of the keyboard. No native dialog can be answered. */
class EdgeWindow implements NativeWindow {
  constructor(
    private readonly driver: Driver,
    private readonly pid: number,
  ) {}

  /** The first one of the web view ends the others, once it has written what the page keeps. */
  async processes() {
    const theirs = `Name = 'msedgewebview2.exe' AND CommandLine LIKE '%${identifier}%' AND NOT CommandLine LIKE '%--type=%'`;
    const { stdout } = await run('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "${theirs}").ProcessId`]);
    return [this.pid, ...stdout.split(/\s+/).filter(Boolean).map(Number)];
  }

  private keys(actions: { type: 'keyDown' | 'keyUp'; value: string }[]) {
    return this.driver.send('POST', '/actions', { actions: [{ type: 'key', id: 'keyboard', actions }] });
  }

  async press(keys: string[]) {
    for (const key of keys) {
      const parts = key.split('+').map(part => keyCodes[part] ?? part.toLowerCase());
      await this.keys([...parts.map(value => ({ type: 'keyDown' as const, value })), ...parts.reverse().map(value => ({ type: 'keyUp' as const, value }))]);
    }
  }

  async type(text: string) {
    await this.keys(
      [...text].flatMap(value => [
        { type: 'keyDown' as const, value },
        { type: 'keyUp' as const, value },
      ]),
    );
  }

  async click(x: number, y: number) {
    const move = { type: 'pointerMove', duration: 0, x: Math.round(x), y: Math.round(y), origin: 'viewport' };
    const actions = [move, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }];
    await this.driver.send('POST', '/actions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions }] });
  }

  async requestClose() {
    // Without `/F`: it asks the window to close, as its button does.
    await run('taskkill', ['/PID', String(this.pid)]);
  }

  choosePath(): Promise<void> {
    throw new Error('No native dialog can be answered on Windows');
  }

  answer(): Promise<void> {
    throw new Error('No native question can be answered on Windows');
  }

  async capture() {}
}

export const windows: System = {
  binary: 'scribouille.exe',

  settingsFolder,
  pluginsFolder: () => join(dataFolder(), 'plugins'),

  async installProgram(computer, name, script) {
    await mkdir(programsFolder(computer), { recursive: true });
    await writeFile(join(programsFolder(computer), `${name}.cmd`), `@echo off\r\n${script} %*\r\n`);
  },

  async prepare() {
    // The system gives the folder of the settings, and no variable moves it: these would be the real ones.
    if (!process.env.CI) throw new Error('On Windows, these tests erase the settings of Scribouille: they only run in the CI (CI=true)');
    const clean = async () => {
      for (const folder of [settingsFolder(), dataFolder()]) await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    };
    await clean();
    return clean;
  },

  async start(computer, binary) {
    const env = { ...process.env, ...computer.environment };
    // The name of this variable may have capitals or not.
    const path = Object.keys(env).find(name => name.toUpperCase() === 'PATH') ?? 'PATH';
    env[path] = [programsFolder(computer), env[path]].join(delimiter);
    const driver = await Driver.start({
      program: join(process.env.EDGEWEBDRIVER ?? '', 'msedgedriver.exe'),
      environment: env,
      // Without this folder, which is the one of the application, the driver gives an empty one at each start: nothing that the page keeps
      // would be there again.
      capabilities: { 'browserName': 'webview2', 'ms:edgeOptions': { binary, args: [], webviewOptions: { userDataFolder: dataFolder() } } },
      log: computer.log,
    });
    try {
      const pid = await until('the process of the application', async () => {
        const { stdout } = await run('tasklist', ['/FI', `IMAGENAME eq ${windows.binary}`, '/FO', 'CSV', '/NH']);
        return Number(/^"[^"]+","(\d+)"/m.exec(stdout)?.[1]);
      });
      return { driver, window: new EdgeWindow(driver, pid) };
    } catch (error) {
      await driver.end();
      throw error;
    }
  },
};
