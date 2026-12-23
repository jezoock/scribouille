import { h, render } from '@stencil/vitest';
import { describe, expect, it, vi } from 'vitest';
import { fr as texts } from '../../i18n/fr';
import './sc-splitter';

const mount = async (side: 'left' | 'right' = 'left', collapsed = false) => {
  const resize = vi.fn();
  const step = vi.fn();
  const toggle = vi.fn();
  const { root } = await render(
    <sc-splitter
      side={side}
      label="Largeur"
      controls="panel"
      value={250}
      min={200}
      max={400}
      collapsed={collapsed}
      onScResize={(event: CustomEvent<number>) => resize(event.detail)}
      onScStep={(event: CustomEvent<number>) => step(event.detail)}
      onScToggle={toggle}
    ></sc-splitter>,
  );
  const press = (key: string, modifiers: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, ...modifiers });
    root.dispatchEvent(event);
    return event;
  };
  return { root, resize, step, toggle, press };
};

const attributes = (element: Element, names: string[]) => names.map(name => element.getAttribute(name));

describe('sc-splitter', () => {
  it('is a focusable separator with the value of its panel', async () => {
    const { root } = await mount();
    expect(attributes(root, ['role', 'tabindex', 'aria-orientation', 'aria-label', 'aria-controls', 'aria-valuenow', 'aria-valuemin', 'aria-valuemax'])).toEqual([
      'separator',
      '0',
      'vertical',
      'Largeur',
      'panel',
      '250',
      '0',
      '400',
    ]);
    expect(root.getAttribute('aria-valuetext')).toBe(texts.panelWidth(250));
  });

  it('has the value 0 while its panel is folded', async () => {
    const { root } = await mount('left', true);
    expect(root.getAttribute('aria-valuenow')).toBe('0');
    expect(root.getAttribute('aria-valuetext')).toBe(texts.panelFolded);
  });

  it.each([
    ['left', 'ArrowRight', 16],
    ['left', 'ArrowLeft', -16],
    ['right', 'ArrowLeft', 16],
    ['right', 'ArrowRight', -16],
  ] as const)('of the %s panel, on %s, asks to widen it by %i', async (side, key, by) => {
    const { press, step } = await mount(side);
    press(key);
    expect(step).toHaveBeenCalledExactlyOnceWith(by);
  });

  it.each([
    ['Home', 200],
    ['End', 400],
  ])('on %s, asks for the width %i', async (key, width) => {
    const { press, resize } = await mount();
    press(key);
    expect(resize).toHaveBeenCalledExactlyOnceWith(width);
  });

  it('asks to fold or unfold on Enter, and to resize nothing while folded', async () => {
    const { press, resize, step, toggle } = await mount('left', true);
    press('ArrowRight');
    press('End');
    expect(step).not.toHaveBeenCalled();
    expect(resize).not.toHaveBeenCalled();
    press('Enter');
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('leaves the other keys, and those with a modifier, to the page', async () => {
    const { press, resize, step, toggle } = await mount();
    for (const key of ['Tab', 'a', 'ArrowUp']) press(key);
    press('ArrowLeft', { altKey: true });
    press('Enter', { ctrlKey: true });
    expect(step).not.toHaveBeenCalled();
    expect(resize).not.toHaveBeenCalled();
    expect(toggle).not.toHaveBeenCalled();
  });
});
