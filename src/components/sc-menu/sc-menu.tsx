import { Component, Element, Event, EventEmitter, Host, Listen, Prop, h } from '@stencil/core';

export interface MenuItem {
  id: string;
  label: string;
  /** The shortcut that does the same, as shown. */
  hint?: string;
  /** The same shortcut, as `aria-keyshortcuts` takes it. */
  shortcut?: string;
  /** With it, the item is one choice among those of its group, and this one is taken or not. */
  checked?: boolean;
  /**
   * With `checked`, several items of the group can be taken: choosing one with the pointer or Space leaves the menu open, for the
   * next one. The page then gives the groups with the new state.
   */
  checkbox?: boolean;
  /** A role of the palette (`--sc-color-<mark>`): a mark of this color beside the label, which says the same. */
  mark?: string;
}

/** Items that go together, under their name if they have one. */
export interface MenuGroup {
  label?: string;
  items: MenuItem[];
}

/** The space left around the menu, in pixels. */
const margin = 4;

/**
 * A menu of actions at a point of the window (WAI-ARIA menu pattern): arrows, Home, End and first letters to walk it, Enter or
 * Space to choose, Escape, Tab or a click elsewhere to close it. It takes the focus when it appears and, unless the user went
 * elsewhere, gives it back. The page renders it where it wants it and removes it on `scMenuClose`.
 */
@Component({
  tag: 'sc-menu',
  styleUrl: 'sc-menu.scss',
})
export class ScMenu {
  private invoker?: HTMLElement | null;

  @Element() host!: HTMLElement;

  /** The name of the menu. */
  @Prop() label!: string;
  @Prop() groups!: MenuGroup[];
  /** Where to open it, in pixels of the viewport: it stays inside the window. */
  @Prop() x = 0;
  @Prop() y = 0;
  /** What opens and closes the menu: a click on it is not a click elsewhere. */
  @Prop() anchor?: HTMLElement;

  /** The user chose an item: its id. `scMenuClose` follows. */
  @Event() scMenuSelect!: EventEmitter<string>;
  @Event() scMenuClose!: EventEmitter<void>;

  /** Whether the keyboard was in the menu before it rendered again. */
  private hadFocus = false;

  componentWillRender() {
    this.hadFocus = this.host.contains(document.activeElement);
  }

  componentDidUpdate() {
    this.place();
    // The item that had the keyboard may be gone.
    if (this.hadFocus && !this.host.contains(document.activeElement)) this.items()[0]?.focus({ preventScroll: true });
  }

  componentWillLoad() {
    this.invoker = document.activeElement as HTMLElement | null;
  }

  componentDidLoad() {
    this.place();
    this.items()[0]?.focus({ preventScroll: true });
  }

  private place() {
    const { style } = this.host;
    const box = this.host.getBoundingClientRect?.();
    if (!style) return;
    const width = box?.width ?? 0;
    const height = box?.height ?? 0;
    const left = Math.min(this.x, window.innerWidth - width - margin);
    // Above the point when there is no room under it.
    const top = this.y + height + margin > window.innerHeight ? this.y - height : this.y;
    style.left = `${Math.max(left, margin)}px`;
    style.top = `${Math.max(top, margin)}px`;
  }

  private items() {
    return Array.from(this.host.querySelectorAll<HTMLElement>('.sc-menu__item'));
  }

  private close(giveFocusBack: boolean) {
    if (giveFocusBack && this.invoker?.isConnected) this.invoker.focus({ preventScroll: true });
    this.scMenuClose.emit();
  }

  private choose({ id, checkbox }: MenuItem, stay = !!checkbox) {
    if (stay) return void this.scMenuSelect.emit(id);
    if (this.invoker?.isConnected) this.invoker.focus({ preventScroll: true });
    this.scMenuSelect.emit(id);
    this.scMenuClose.emit();
  }

  private readonly onKeyDown = (event: KeyboardEvent) => {
    // The keys of the menu are its own, and so are the shortcuts of the window while it is open.
    event.stopPropagation();
    const items = this.items();
    const at = items.indexOf(event.target as HTMLElement);
    const move = (index: number) => {
      event.preventDefault();
      items[(index + items.length) % items.length]?.focus();
    };
    const { key } = event;
    const id = items[at]?.getAttribute('data-id');
    const item = this.groups.flatMap(group => group.items).find(other => other.id === id);
    if (item?.checkbox && (key === 'Enter' || key === ' ')) {
      // Without the click a button makes of these keys: Space goes on in the menu, Enter leaves it.
      event.preventDefault();
      if (!event.repeat) this.choose(item, key === ' ');
    } else if (key === 'ArrowDown') move(at + 1);
    else if (key === 'ArrowUp') move(at < 0 ? -1 : at - 1);
    else if (key === 'Home') move(0);
    else if (key === 'End') move(-1);
    else if (key === 'Escape') {
      event.preventDefault();
      this.close(true);
    } else if (key === 'Tab') {
      // From what opened the menu, the focus then goes on.
      this.close(true);
    } else if (key.length === 1 && key !== ' ' && !event.ctrlKey && !event.metaKey) {
      const next = [...items.slice(at + 1), ...items.slice(0, at + 1)].find(item => item.textContent?.trim().toLocaleLowerCase().startsWith(key.toLocaleLowerCase()));
      next?.focus();
    }
  };

  @Listen('pointerdown', { target: 'document', capture: true })
  onPointerElsewhere(event: PointerEvent) {
    const target = event.target as Node;
    if (!this.host.contains(target) && !this.anchor?.contains(target)) this.close(false);
  }

  @Listen('wheel', { target: 'document', capture: true, passive: true })
  onScrollElsewhere(event: WheelEvent) {
    if (!this.host.contains(event.target as Node)) this.close(true);
  }

  @Listen('resize', { target: 'window' })
  @Listen('blur', { target: 'window' })
  onWindowChange() {
    this.close(true);
  }

  render() {
    return (
      <Host class="sc-menu" style={{ left: `${this.x}px`, top: `${this.y}px` }} onKeyDown={this.onKeyDown} onContextMenu={(event: Event) => event.preventDefault()}>
        <div class="sc-menu__list" role="menu" aria-label={this.label}>
          {this.groups.map((group, index) => [
            index > 0 && <div class="sc-menu__separator" role="separator" />,
            <div class="sc-menu__group" role="group" aria-label={group.label}>
              {group.label && (
                <div class="sc-menu__heading" aria-hidden="true">
                  {group.label}
                </div>
              )}
              {group.items.map(item => {
                const { id, label, hint, shortcut, checked, checkbox, mark } = item;
                const role = checked === undefined ? 'menuitem' : checkbox ? 'menuitemcheckbox' : 'menuitemradio';
                return (
                  <button
                    key={id}
                    type="button"
                    class="sc-menu__item"
                    role={role}
                    aria-checked={checked === undefined ? undefined : String(checked)}
                    aria-keyshortcuts={shortcut}
                    tabindex="-1"
                    data-id={id}
                    onClick={() => this.choose(item)}
                    // The pointer and the keyboard share one highlight.
                    onPointerMove={(event: PointerEvent) => (event.currentTarget as HTMLElement).focus({ preventScroll: true })}
                  >
                    {mark && <span class="sc-menu__mark" style={{ '--sc-menu-mark': `var(--sc-color-${mark})` }} aria-hidden="true"></span>}
                    <span class="sc-menu__label">{label}</span>
                    {hint && (
                      <span class="sc-menu__hint" aria-hidden="true">
                        {hint}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>,
          ])}
        </div>
      </Host>
    );
  }
}
