import { h, render } from '@stencil/vitest';
import { describe, expect, it, vi } from 'vitest';
import { fr as texts } from '../../i18n/fr';
import './sc-theme';

describe('sc-theme', () => {
  it('is a group of three named radios, one checked, and says the one the user takes', async () => {
    const change = vi.fn();
    const { root } = await render(<sc-theme value="dark" onScThemeChange={(event: CustomEvent) => change(event.detail)}></sc-theme>);
    expect(root.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe(texts.theme);
    const radios = Array.from(root.querySelectorAll('input'));
    expect(radios.map(radio => radio.closest('label')!.textContent!.trim())).toEqual([texts.themeSystem, texts.themeLight, texts.themeDark]);
    expect(radios.map(radio => radio.checked)).toEqual([false, false, true]);
    radios[1].dispatchEvent(new Event('change'));
    expect(change).toHaveBeenCalledExactlyOnceWith('light');
  });
});
