import type { AppSettings } from '../backend';
import { fail, type State } from './state';

export const simulateSettings = (state: State): AppSettings => ({
  async read() {
    await state.start();
    return { preferences: state.preferences, customCommand: state.customCommand, lastProject: state.last?.project.id ?? null };
  },
  async write(preferences) {
    await state.start();
    state.preferences = { ...preferences };
  },
  async chooseCommand(args) {
    await state.start();
    // What the native question could not show entirely.
    if (args.length > 16 || args.join('').length > 600) fail({ code: 'invalidArgument', name: 'arguments' });
    if (!state.acceptsDialog()) return null;
    state.customCommand = { program: '/usr/local/bin/mon-llm', arguments: [...args] };
    state.preferences = { ...state.preferences, provider: 'custom' };
    return state.customCommand;
  },
});
