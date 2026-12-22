import type { AppSettings } from '../backend';
import type { State } from './state';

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
    if (!state.acceptsDialog()) return null;
    state.customCommand = { program: '/usr/local/bin/mon-llm', arguments: [...args] };
    return state.customCommand;
  },
});
