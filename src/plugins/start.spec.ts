import { beforeEach, expect, it, vi } from 'vitest';
import { beginStart, endStart } from './start';

beforeEach(() => localStorage.clear());

it('leaves the plugins out of the start that follows one that never ended, and only of this one', () => {
  expect(beginStart()).toBe(true);
  endStart();
  expect(beginStart()).toBe(true);
  expect(beginStart()).toBe(false);
  expect(beginStart()).toBe(true);
});

it('starts with the plugins when nothing can be kept', () => {
  vi.stubGlobal('localStorage', undefined);
  expect(beginStart()).toBe(true);
  endStart();
});
