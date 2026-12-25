import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fit, limits, loadPanels, maxWidth, narrowBelow, savePanels, textMin, type Panels } from './layout';

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
});

const initial: Panels = { left: { open: true, width: limits.left.initial }, right: { open: false, width: limits.right.initial } };

const panels = (left: number, right: number, open: [boolean, boolean] = [true, true]): Panels => ({
  left: { open: open[0], width: left },
  right: { open: open[1], width: right },
});

describe('the side panels', () => {
  it('start with their initial widths, the music closed', () => {
    expect(loadPanels()).toEqual(initial);
  });

  it('are kept between two starts', () => {
    savePanels(panels(300, 320, [false, true]));
    expect(loadPanels()).toEqual(panels(300, 320, [false, true]));
  });

  it.each(['', 'not JSON', 'null', '12', '"left"', '[]', '{}', '{"left":null,"right":7}', '{"left":{"open":"yes","width":"wide"},"right":{"width":null}}'])(
    'take their initial values from the stored %o',
    stored => {
      storage.set('sc-layout', stored);
      expect(loadPanels()).toEqual(initial);
    },
  );

  it('keep what is right and clamp the widths', () => {
    storage.set('sc-layout', JSON.stringify({ left: { open: false, width: 10 }, right: { open: true, width: 9999 } }));
    expect(loadPanels()).toEqual(panels(limits.left.min, limits.right.max, [false, true]));
  });

  it('do without a storage', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('full');
      },
    });
    expect(loadPanels()).toEqual(initial);
    expect(() => savePanels(initial)).not.toThrow();
  });

  it('keep their widths while the text has room', () => {
    expect(fit(panels(248, 296), 1280)).toEqual({ left: 248, right: 296 });
  });

  it.each([narrowBelow, 1000, 1100])('leave the text its minimum in a window of %i pixels', viewport => {
    const { left, right } = fit(panels(limits.left.max, limits.right.max), viewport);
    expect(viewport - left - right).toBeGreaterThanOrEqual(textMin);
    expect(left).toBeGreaterThanOrEqual(limits.left.min);
    expect(right).toBeGreaterThanOrEqual(limits.right.min);
  });

  it('give all the room to the only one that is open', () => {
    expect(fit(panels(limits.left.max, limits.right.max, [true, false]), narrowBelow).left).toBe(limits.left.max);
  });

  it('cannot be widened into the minimum of the text', () => {
    expect(maxWidth('left', initial, 1280)).toBe(limits.left.max);
    const both = panels(limits.left.initial, limits.right.initial);
    expect(maxWidth('left', both, 1000)).toBe(1000 - textMin - fit(both, 1000).right);
    expect(maxWidth('right', panels(248, 296, [false, true]), 1000)).toBe(limits.right.max);
    expect(maxWidth('left', both, narrowBelow)).toBeGreaterThanOrEqual(limits.left.min);
  });
});
