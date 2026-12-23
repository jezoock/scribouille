import { h, render } from '@stencil/vitest';
import { describe, expect, it, vi } from 'vitest';
import './sc-menu';

// The keyboard, the focus, the place in the window and the clicks elsewhere need a real page: sc-documents.browser.ts.
describe('sc-menu', () => {
  it('has the roles of a menu, and tells the choice before it asks to be closed', async () => {
    const said = vi.fn();
    const groups = [
      { items: [{ id: 'rename', label: 'Renommer', hint: 'F2', shortcut: 'F2' }] },
      {
        label: 'Type',
        items: [
          { id: 'a', label: 'A', checked: true },
          { id: 'b', label: 'B', checked: false },
        ],
      },
    ];
    const { root } = await render(
      <sc-menu label="Actions" groups={groups} onScMenuSelect={(event: CustomEvent) => said(event.detail)} onScMenuClose={() => said('close')}></sc-menu>,
    );
    expect(root.querySelector('[role="menu"]')!.getAttribute('aria-label')).toBe('Actions');
    expect(root.querySelectorAll('[role="separator"]')).toHaveLength(1);
    expect(root.querySelector('[role="group"][aria-label="Type"]')).not.toBeNull();
    const items = Array.from(root.querySelectorAll<HTMLElement>('.sc-menu__item'));
    expect(items.map(item => [item.getAttribute('role'), item.getAttribute('aria-checked'), item.getAttribute('tabindex')])).toEqual([
      ['menuitem', null, '-1'],
      ['menuitemradio', 'true', '-1'],
      ['menuitemradio', 'false', '-1'],
    ]);
    expect(items[0].getAttribute('aria-keyshortcuts')).toBe('F2');
    items[2].click();
    expect(said.mock.calls).toEqual([['b'], ['close']]);
  });

  it('stays open for a box checked with the pointer, so that the next one can be', async () => {
    const said = vi.fn();
    const groups = [{ items: [{ id: 'a', label: 'A', checkbox: true, checked: false, mark: 'tag-red' }] }];
    const { root } = await render(<sc-menu label="Tags" groups={groups} onScMenuSelect={(event: CustomEvent) => said(event.detail)} onScMenuClose={() => said('close')}></sc-menu>);
    const item = root.querySelector<HTMLElement>('.sc-menu__item')!;
    expect([item.getAttribute('role'), item.getAttribute('aria-checked')]).toEqual(['menuitemcheckbox', 'false']);
    expect(root.querySelector('.sc-menu__mark')!.getAttribute('aria-hidden')).toBe('true');
    item.click();
    expect(said.mock.calls).toEqual([['a']]);
  });
});
