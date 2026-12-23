import { mockIPC } from '@tauri-apps/api/mocks';
import { expect, it, vi } from 'vitest';
import { loadBackend } from './load';

it('is the desktop client in the desktop application, and the simulation elsewhere', async () => {
  expect(await loadBackend()).toHaveProperty('controls');

  vi.stubGlobal('isTauri', true);
  const commands: string[] = [];
  mockIPC(command => void commands.push(command));
  const backend = await loadBackend();
  await backend.settings.read();
  expect(backend).not.toHaveProperty('controls');
  expect(commands).toEqual(['settings_read']);
});
