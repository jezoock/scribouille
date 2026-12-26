import { execFile, spawn } from 'node:child_process';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { Computer } from './computer';
import type { NativeWindow, System } from './system';
import { Driver, until } from './webdriver';

const run = promisify(execFile);

/** The names that X has for the keys, where they are not those of the web. */
const keyNames: Record<string, string> = {
  'Control': 'ctrl',
  'Shift': 'shift',
  'Enter': 'Return',
  'ArrowUp': 'Up',
  'ArrowDown': 'Down',
  'ArrowLeft': 'Left',
  'ArrowRight': 'Right',
  ',': 'comma',
};

/**
 * The keys of a French keyboard for the letters with an accent, by their place. By their name, or with `type`, xdotool changes the
 * keyboard for each of them, and the application may read the key after the keyboard is changed back: the letter is lost.
 */
const accentKeys: Record<string, string> = { é: '11', è: '16', ç: '18', à: '19', ù: '48' };

/** Asks a window to close, as a window manager does: there is none here, and xdotool only destroys. */
const closeScript = `
import ctypes as c, sys
x = c.CDLL('libX11.so.6')
class Message(c.Structure): _fields_ = [('type', c.c_int), ('serial', c.c_ulong), ('send_event', c.c_int), ('display', c.c_void_p), ('window', c.c_ulong), ('message_type', c.c_ulong), ('format', c.c_int), ('data', c.c_long * 5)]
class Event(c.Union): _fields_ = [('message', Message), ('pad', c.c_long * 24)]
x.XOpenDisplay.restype = c.c_void_p
x.XInternAtom.argtypes, x.XInternAtom.restype = [c.c_void_p, c.c_char_p, c.c_int], c.c_ulong
x.XSendEvent.argtypes = [c.c_void_p, c.c_ulong, c.c_int, c.c_long, c.c_void_p]
x.XSync.argtypes = [c.c_void_p, c.c_int]
display, window, event = x.XOpenDisplay(None), int(sys.argv[1]), Event()
event.message.type, event.message.window, event.message.format = 33, window, 32
event.message.message_type = x.XInternAtom(display, b'WM_PROTOCOLS', 0)
event.message.data[0] = x.XInternAtom(display, b'WM_DELETE_WINDOW', 0)
x.XSendEvent(display, window, 0, 0, c.byref(event))
x.XSync(display, 0)
`;

/** The variables of the application: nothing of the user who runs the tests, but the system and its language. */
const environment = (computer: Computer): NodeJS.ProcessEnv => ({
  HOME: computer.home,
  PATH: [join(computer.home, '.local/bin'), '/usr/bin', '/bin'].join(':'),
  DISPLAY: computer.display,
  LANG: 'C.UTF-8',
  XDG_RUNTIME_DIR: join(computer.home, '.runtime'),
  // Neither the bus of the session nor the one of the assistive technologies.
  DBUS_SESSION_BUS_ADDRESS: 'disabled:',
  NO_AT_BRIDGE: '1',
  GSETTINGS_BACKEND: 'memory',
  GDK_BACKEND: 'x11',
  // The name is the one of Tauri: it lets a WebDriver in.
  TAURI_WEBVIEW_AUTOMATION: 'true',
});

const childrenOf = async (pid: number) => {
  const text = await readFile(`/proc/${pid}/task/${pid}/children`, 'utf8').catch(() => '');
  return text.split(' ').filter(Boolean).map(Number);
};

class XWindow implements NativeWindow {
  private constructor(
    private readonly env: NodeJS.ProcessEnv,
    private readonly pid: number,
    private readonly id: string,
  ) {}

  static async of(env: NodeJS.ProcessEnv, driver: Driver) {
    // The driver starts one program.
    const pid = await until('the process of the application', async () => (await childrenOf(driver.pid))[0]);
    const id = await until('the window of the application', async () => (await XWindow.search(env, 'Scribouille')).at(-1));
    const window = new XWindow(env, pid, id);
    await window.focus(id);
    return window;
  }

  async processes() {
    const all = [this.pid];
    for (const pid of all) all.push(...(await childrenOf(pid)));
    return all;
  }

  private static async search(env: NodeJS.ProcessEnv, title: string) {
    // It fails when it finds nothing.
    const { stdout } = await run('xdotool', ['search', '--onlyvisible', '--name', title], { env }).catch(() => ({ stdout: '' }));
    return stdout.split('\n').filter(Boolean);
  }

  private xdotool(...options: string[]) {
    return run('xdotool', options, { env: this.env });
  }

  /** Without a window manager, nothing gives the keyboard to a window. */
  private async focus(id: string) {
    await until('the keyboard in the window', async () => {
      await this.xdotool('windowfocus', id).catch(() => undefined);
      return (await this.xdotool('getwindowfocus').catch(() => ({ stdout: '' }))).stdout.trim() === id;
    });
  }

  async press(keys: string[]) {
    const names = keys.map(key =>
      key
        .split('+')
        .map(part => keyNames[part] ?? (part.length === 1 ? part.toLowerCase() : part))
        .join('+'),
    );
    await this.xdotool('key', '--delay', '20', ...names);
  }

  async type(text: string) {
    const names = [...text].map(letter => {
      const code = letter.codePointAt(0)!;
      if (code > 127 && !accentKeys[letter]) throw new Error(`The keyboard of the tests has no “${letter}”`);
      return accentKeys[letter] ?? `U${code.toString(16).padStart(4, '0')}`;
    });
    await this.xdotool('key', '--delay', '10', ...names);
  }

  async click(x: number, y: number) {
    await this.xdotool('mousemove', '--window', this.id, String(Math.round(x)), String(Math.round(y)), 'click', '1');
  }

  async requestClose() {
    await run('python3', ['-c', closeScript, this.id], { env: this.env });
  }

  /** Does something in a native window, which goes away after it. */
  private async inDialog(title: string, act: () => Promise<void>) {
    const dialog = await until(`the native window “${title}”`, async () => (await XWindow.search(this.env, title)).find(id => id !== this.id));
    await this.focus(dialog);
    await act();
    await until(`the end of the native window “${title}”`, async () => !(await XWindow.search(this.env, title)).includes(dialog));
    await this.focus(this.id);
  }

  async choosePath(title: string, path: string) {
    await this.inDialog(title, async () => {
      // Its first letter opens the field of the path, which may lose the next ones: what it holds is read again, and typed again.
      await this.type('/');
      await until('the path in the native dialog', async () => {
        await this.press(['Control+a']);
        await this.type(path);
        await this.press(['Control+a']);
        // The field may complete the path of a folder.
        return [path, `${path}/`].includes(await this.selectedText());
      });
      await this.press(['Enter']);
    });
  }

  /** What is selected in a field of GTK: X gives it to whoever asks. */
  private async selectedText() {
    return (await run('xclip', ['-out', '-selection', 'primary'], { env: this.env }).catch(() => ({ stdout: '' }))).stdout;
  }

  async answer(title: string, accept: boolean) {
    await this.inDialog(title, async () => {
      // The application asks again when it is accepted in less than a second (`READING_TIME`): the time to read is part of the use.
      if (accept) await delay(1200);
      await this.press([accept ? 'Enter' : 'Escape']);
    });
  }

  async capture(file: string) {
    // ImageMagick may not be there.
    await run('import', ['-window', 'root', file], { env: this.env }).catch(() => undefined);
  }
}

export const linux: System = {
  binary: 'scribouille',

  settingsFolder: ({ home }) => join(home, '.config/io.github.jezoock.scribouille'),

  async installProgram({ home }, name, script) {
    const folder = join(home, '.local/bin');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, name), `#!/bin/sh\nexec ${script} "$@"\n`);
    await chmod(join(folder, name), 0o755);
  },

  async prepare(computer) {
    await mkdir(join(computer.home, '.runtime'), { recursive: true, mode: 0o700 });
    // The server chooses a display that is free, and writes its number once it is ready.
    const server = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
    const number = await new Promise<string>((resolve, reject) => {
      let text = '';
      server.on('error', reject);
      server.on('exit', code => reject(new Error(`Xvfb ended with the status ${code}`)));
      server.stdio[3]!.on('data', data => {
        text += data;
        if (text.includes('\n')) resolve(text.trim());
      });
    });
    computer.display = `:${number}`;
    // A keyboard that has the letters of the texts.
    await run('setxkbmap', ['fr'], { env: { PATH: '/usr/bin:/bin', DISPLAY: computer.display } });
    return async () => {
      const ended = new Promise(resolve => server.once('exit', resolve));
      server.kill();
      await ended;
    };
  },

  async start(computer, binary) {
    const env = environment(computer);
    const driver = await Driver.start({
      program: 'WebKitWebDriver',
      environment: env,
      capabilities: { 'webkitgtk:browserOptions': { binary, args: [] } },
      log: computer.log,
    });
    try {
      return { driver, window: await XWindow.of(env, driver) };
    } catch (error) {
      await driver.end();
      throw error;
    }
  },
};
