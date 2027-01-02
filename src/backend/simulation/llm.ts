import type { Llm } from '../backend';
import type { ProviderId, RunEvent, RunRequest, ServiceModel, ServiceState } from '../generated';
import { fail, type State } from './state';

const installed: Partial<Record<ProviderId, boolean>> = { claude: true, codex: false, antigravity: false, ollama: true };
const services: ProviderId[] = ['anthropic', 'openai', 'mistral'];
const models: ServiceModel[] = [
  { id: 'grand', name: 'Grand modèle', limit: 64_000 },
  { id: 'petit', name: 'Petit modèle', limit: 8_000 },
];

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

  const serviceOf = (id: ProviderId): ServiceState | null =>
    services.includes(id) ? (state.services[id] ?? { supported: state.hasKeychain, hasKey: false, model: null, models: [] }) : null;
  const isAvailable = (id: ProviderId) => (id === 'custom' ? state.choice.customCommand !== null : (installed[id] ?? typeof serviceOf(id)?.model === 'string'));
  const withKey = (provider: ProviderId) => state.services[provider] ?? fail({ code: 'llmUnavailable', provider });

  return {
    async providers() {
      await state.start();
      const ids = [...Object.keys(installed), 'custom', ...services] as ProviderId[];
      return ids.map(id => ({ id, available: isAvailable(id), service: serviceOf(id) }));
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
    async saveKey(provider, text) {
      const key = text.trim();
      if (!/^[!-~]{8,1000}$/.test(key)) fail({ code: 'invalidArgument', name: 'key' });
      const service = serviceOf(provider) ?? fail({ code: 'invalidArgument', name: 'provider' });
      if (!service.supported) fail({ code: 'llmUnavailable', provider });
      if (!state.acceptsDialog()) return false;
      const hold = state.nextCheck;
      state.nextCheck = undefined;
      await hold;
      await state.start();
      state.services[provider] = { ...service, hasKey: true, models };
      return true;
    },
    async removeKey(provider) {
      await state.start();
      delete state.services[provider];
      if (state.choice.provider === provider) state.choice = { ...state.choice, provider: null };
    },
    async readModels(provider) {
      await state.start();
      withKey(provider);
    },
    async chooseModel(provider, model) {
      await state.start();
      const service = withKey(provider);
      if (!service.models.some(({ id }) => id === model)) fail({ code: 'invalidArgument', name: 'model' });
      state.services[provider] = { ...service, model };
      state.choice = { ...state.choice, provider };
    },
  };
};
