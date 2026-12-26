// Plays the role of Claude Code, with the flow of events of the real one. It calls nothing. Its first argument is the folder where the
// test says what it does (`behaviour`) and reads what was started (`runs`).
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const folder = process.argv[2];
const behaviour = readFileSync(join(folder, 'behaviour'), 'utf8');
const prompt = readFileSync(0, 'utf8');
const say = event => process.stdout.write(`${JSON.stringify(event)}\n`);

say({ type: 'system', subtype: 'init', session_id: 'test', tools: [], mcp_servers: [] });

if (behaviour === 'endless') {
  // With a process of its own, which has to end too.
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  setInterval(() => {}, 1000);
  appendFileSync(join(folder, 'runs'), `${process.pid}\n${child.pid}\n`);
} else if (behaviour === 'signedOut') {
  say({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login', session_id: 'test' });
  process.exitCode = 1;
} else {
  const [, , text] = [...prompt.matchAll(/<(document[-\d]*)>\n(.*?)\n<\/\1>/gs)].at(-1);
  const result = text.replace(/(\S) {2,}/g, '$1 ').replaceAll('...', '…');
  for (const piece of result.match(/\S+\s*/g)) say({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } } });
  say({ type: 'result', subtype: 'success', is_error: false, result, session_id: 'test' });
}
