import type { Backend } from './backend';
import type { Plugin } from './generated';

/** The backend of the page: the desktop application, or a simulation when the page is in a browser (`npm start`). */
export const loadBackend = async (): Promise<Backend> => {
  // What `isTauri()` reads: its module is not needed in a browser.
  if ((globalThis as { isTauri?: boolean }).isTauri) {
    const { createTauriBackend } = await import('./tauri');
    return createTauriBackend();
  }
  const { createSimulation } = await import('./simulation/simulation');
  const simulation = createSimulation();
  // The official plugins, where the page is served with them.
  const plugins: Plugin[] = await fetch('/plugins/list.json')
    .then(answer => answer.json())
    .catch(() => []);
  simulation.controls.setPlugins(plugins);
  return simulation;
};
