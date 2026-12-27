import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

/** How long a state may take to come: long, as it only counts for a scenario that fails. */
export const patience = 20_000;

/** Waits for something to be true, and gives it. `what` says what never came. */
export const until = async <T>(what: string, look: () => T | Promise<T>, timeout = patience): Promise<NonNullable<T>> => {
  const end = Date.now() + timeout;
  for (;;) {
    const found = await look();
    if (found) return found;
    if (Date.now() > end) throw new Error(`Never came, in ${timeout / 1000} s: ${what}`);
    await delay(50);
  }
};

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

export interface DriverOptions {
  program: string;
  environment: NodeJS.ProcessEnv;
  capabilities: Record<string, unknown>;
  /** Where the driver and the application write what they have to say. */
  log: string;
}

/** A WebDriver program and its only session: the application it started. */
export class Driver {
  private constructor(
    private readonly process: ChildProcess,
    private readonly url: string,
  ) {}

  static async start({ program, environment, capabilities, log }: DriverOptions) {
    const port = await freePort();
    const child = spawn(program, [`--port=${port}`], { env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
    const output = createWriteStream(log, { flags: 'a' });
    child.stdout.pipe(output, { end: false });
    child.stderr.pipe(output, { end: false });
    let failure: Error | undefined;
    child.on('error', error => (failure = error));
    const url = `http://127.0.0.1:${port}`;
    try {
      await until(`${program}, ready`, async () => {
        if (failure) throw failure;
        if (child.exitCode !== null) throw new Error(`${program} ended with the status ${child.exitCode}`);
        return fetch(`${url}/status`).then(
          answer => answer.ok,
          () => false,
        );
      });
      const { sessionId } = (await request(url, 'POST', '/session', { capabilities: { alwaysMatch: capabilities } })) as { sessionId: string };
      return new Driver(child, `${url}/session/${sessionId}`);
    } catch (error) {
      child.kill();
      throw error;
    }
  }

  get pid() {
    return this.process.pid!;
  }

  send(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown) {
    return request(this.url, method, path, body);
  }

  /** Runs a function in the page. It is sent as a text: it only knows its arguments, and what the page has. */
  run<T, A extends unknown[]>(script: (...values: A) => T, ...values: A): Promise<Awaited<T>> {
    return this.send('POST', '/execute/sync', { script: `return (${script}).apply(null, arguments)`, args: values }) as Promise<Awaited<T>>;
  }

  async screenshot() {
    return Buffer.from((await this.send('GET', '/screenshot')) as string, 'base64');
  }

  /** Ends the session, with the application if it still runs, then the driver. */
  async end() {
    if (this.process.exitCode !== null || this.process.signalCode !== null) return;
    const ended = new Promise(resolve => this.process.once('exit', resolve));
    await this.send('DELETE', '').catch(() => undefined);
    this.process.kill();
    await ended;
  }
}

const request = async (url: string, method: string, path: string, body?: unknown): Promise<unknown> => {
  const answer = await fetch(url + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const { value } = (await answer.json()) as { value: unknown };
  if (answer.ok) return value;
  const { error, message } = value as { error: string; message: string };
  throw new Error(`WebDriver, ${method} ${path || '/'}: ${error}. ${message}`);
};
