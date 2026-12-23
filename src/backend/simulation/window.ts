import type { AppWindow } from '../backend';
import type { State } from './state';

export const simulateWindow = (state: State): AppWindow => ({
  onCloseRequest(listener) {
    const { listeners } = state.window;
    // Each call has its own, as with Tauri: the same function can listen twice.
    const heard = () => listener();
    listeners.add(heard);
    return Promise.resolve(() => void listeners.delete(heard));
  },
  async close(saved) {
    await state.start();
    if (!state.window.closing) return;
    state.window.closing = false;
    // Asked, the user closes without saving, unless a test gives up the dialog.
    if (saved || state.acceptsDialog()) state.window.closed = true;
  },
});
