import type { AppSettings } from '../backend';
import type { State } from './state';

export const simulateSettings = (state: State): AppSettings => ({
  async read() {
    await state.start();
    return { preferences: state.preferences, lastProject: state.last?.project.id ?? null };
  },
  async write(preferences) {
    await state.start();
    state.preferences = { ...preferences };
  },
});
