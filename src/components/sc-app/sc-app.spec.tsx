import { h, render } from '@stencil/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fr as texts } from '../../i18n/fr';
import './sc-app';

/** The dark mode of the system, that a test switches. */
const system = { matches: false, listeners: new Set<() => void>() };

const setSystemDark = (dark: boolean) => {
  system.matches = dark;
  system.listeners.forEach(listener => listener());
};

beforeEach(() => {
  system.matches = false;
  system.listeners.clear();
  document.documentElement.classList.remove('km-theme-light', 'km-theme-dark');
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return system.matches;
    },
    addEventListener: (_type: string, listener: () => void) => system.listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => system.listeners.delete(listener),
  }));
});

const mount = async () => {
  const { root, waitForChanges } = await render(<sc-app></sc-app>);
  const button = root.querySelector('ds-trigger') as HTMLElement;
  return { root, button, waitForChanges };
};

const isForced = (mode: 'light' | 'dark') => document.documentElement.classList.contains(`km-theme-${mode}`);

describe('sc-app', () => {
  it('shows the name of the application and a Markdown editor', async () => {
    const { root } = await mount();
    expect(root.querySelector('h1')?.textContent).toBe('Scribouille');
    expect(root.querySelector('km-editor')?.getAttribute('type')).toBe('markdown');
  });

  it('follows the system until the user chooses a mode', async () => {
    const { button, waitForChanges } = await mount();
    expect(button.textContent).toBe(texts.themeToDark);

    setSystemDark(true);
    await waitForChanges();
    expect(button.textContent).toBe(texts.themeToLight);
    expect(isForced('light') || isForced('dark')).toBe(false);

    button.click();
    await waitForChanges();
    expect(button.textContent).toBe(texts.themeToDark);
    expect(isForced('light')).toBe(true);

    setSystemDark(false);
    setSystemDark(true);
    await waitForChanges();
    expect(button.textContent).toBe(texts.themeToDark);
  });

  it('forces one mode at a time', async () => {
    const { button, waitForChanges } = await mount();
    button.click();
    await waitForChanges();
    expect([isForced('light'), isForced('dark')]).toEqual([false, true]);
    button.click();
    await waitForChanges();
    expect([isForced('light'), isForced('dark')]).toEqual([true, false]);
  });

  it('stops listening to the system when it leaves the page', async () => {
    const { root } = await mount();
    expect(system.listeners.size).toBe(1);
    root.remove();
    expect(system.listeners.size).toBe(0);
  });
});
