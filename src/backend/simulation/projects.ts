import type { Projects } from '../backend';
import { isEntryPath } from './paths';
import { fail, type State } from './state';

export const simulateProjects = (state: State): Projects => ({
  async open() {
    await state.start();
    const folder = state.nextFolder ?? state.folders[0];
    state.nextFolder = undefined;
    return state.acceptsDialog() ? state.open(folder) : null;
  },
  async create(name) {
    await state.start();
    if (!isEntryPath(name) || name.includes('/')) fail({ code: 'invalidPath', path: name });
    if (!state.acceptsDialog()) return null;
    if (state.folders.some(({ project }) => project.name === name)) fail({ code: 'alreadyExists', path: name });
    return state.open(state.addFolder(name, {}));
  },
  async recent() {
    await state.start();
    return state.recent.map(({ project }) => project);
  },
  async reopen(id) {
    await state.start();
    return state.open(state.recent.find(({ project }) => project.id === id) ?? fail({ code: 'projectNotOpen' }));
  },
  async close(project) {
    await state.startIn(project);
    state.opened = state.last = undefined;
  },
  async onChange(listener) {
    // A function of its own, so that a listener given twice is called twice.
    const added: typeof listener = change => listener(change);
    state.listeners.add(added);
    return () => void state.listeners.delete(added);
  },
});
