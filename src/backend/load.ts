import type { Backend } from './backend';

/** The backend of the page: the desktop application, or a simulation when the page is in a browser (`npm start`). */
export const loadBackend = async (): Promise<Backend> => {
  // What `isTauri()` reads: its module is not needed in a browser.
  if ((globalThis as { isTauri?: boolean }).isTauri) {
    const { createTauriBackend } = await import('./tauri');
    return createTauriBackend();
  }
  const { createSimulation } = await import('./simulation/simulation');
  return createSimulation();
};
