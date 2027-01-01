import type { Llm } from '../backend';
import type { ProviderId, RunEvent, RunRequest } from '../generated';
import { fail, type State } from './state';

const installed: Record<Exclude<ProviderId, 'custom'>, boolean> = { claude: true, codex: false, antigravity: false, ollama: true };

const cleaned = (text: string) =>
  text
    .replace(/([^ \n]) {2,}/g, '$1 ')
    .replaceAll('...', '…')
    .replaceAll("'", '’');

const answerTo = ({ action, text }: RunRequest) => {
  switch (action.kind) {
    case 'clean':
      return cleaned(text);
    case 'improve':
      return cleaned(text).replaceAll('très ', '');
    case 'modify':
      return `${cleaned(text).trimEnd()}\n\n[${action.instruction}]\n`;
  }
};

/** A piece of about four words: what a real program sends at once. */
const piecesOf = (text: string) => text.match(/(\S*\s*){1,4}/g)?.filter(piece => piece !== '') ?? [];

export const simulateLlm = (state: State): Llm => {
  let current: { id: string; end: (event: RunEvent) => void } | undefined;
  let count = 0;

  const isAvailable = (id: ProviderId) => (id === 'custom' ? state.choice.customCommand !== null : installed[id]);

  return {
    async providers() {
      await state.start();
      return ([...Object.keys(installed), 'custom'] as ProviderId[]).map(id => ({ id, available: isAvailable(id) }));
    },
    async run(request, onEvent) {
      await state.start();
      const { provider } = request;
      if (!isAvailable(provider)) fail({ code: 'llmUnavailable', provider });
      if (current) fail({ code: 'llmBusy' });

      const script = state.nextRun;
      state.nextRun = {};
      const text = script.answer ?? answerTo(request);
      const pieces = piecesOf(text);
      const id = `run-${++count}`;
      let timer: ReturnType<typeof setTimeout>;
      const end = (event: RunEvent) => {
        clearTimeout(timer);
        current = undefined;
        state.busy.llm = false;
        onEvent(event);
      };
      const next = (index: number) => {
        if (index > 0 && script.error) return end({ kind: 'failed', error: script.error });
        if (index > 0 && script.endless) return;
        if (index >= pieces.length) return end({ kind: 'done', text });
        onEvent({ kind: 'output', text: pieces[index] });
        const go = () => current?.id === id && (timer = setTimeout(next, state.pace, index + 1));
        if (index === 0 && script.until) void script.until.then(go);
        else go();
      };
      current = { id, end };
      state.busy.llm = true;
      timer = setTimeout(next, state.pace, 0);
      return id;
    },
    async cancel(id) {
      await state.start();
      if (current?.id === id) current.end({ kind: 'cancelled' });
    },
    async choice() {
      await state.start();
      return { ...state.choice };
    },
    async choose(provider) {
      await state.start();
      state.choice = { ...state.choice, provider };
    },
    async chooseCommand(args) {
      await state.start();
      // What the native question could not show entirely.
      if (args.length > 16 || args.join('').length > 600) fail({ code: 'invalidArgument', name: 'arguments' });
      if (!state.acceptsDialog()) return null;
      const customCommand = { program: '/usr/local/bin/mon-llm', arguments: [...args] };
      state.choice = { provider: 'custom', customCommand };
      return customCommand;
    },
  };
};
