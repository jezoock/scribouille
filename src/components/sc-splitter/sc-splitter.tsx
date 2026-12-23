import { Component, Element, Event, EventEmitter, Host, Prop, State, h } from '@stencil/core';
import type { Side } from '../sc-app/layout';

/** How far one press of an arrow moves the separator, in pixels. */
const step = 16;

/**
 * The separator between a side panel and the text, which resizes the panel and folds it: the WAI-ARIA window splitter pattern.
 * Left and Right move it, Home and End give the panel its smallest and largest width, Enter folds or unfolds the panel. It
 * changes nothing by itself: its parent gives the new `value` and `collapsed`.
 */
@Component({
  tag: 'sc-splitter',
  styleUrl: 'sc-splitter.scss',
})
export class ScSplitter {
  private drag?: { pointer: number; x: number; width: number };

  @Element() host!: HTMLElement;

  /** The side of the panel it resizes. */
  @Prop() side!: Side;
  /** The accessible name: the one of the panel. */
  @Prop() label!: string;
  /** The id of the panel. */
  @Prop() controls!: string;
  /** The width of the panel, in pixels, and its bounds. */
  @Prop() value!: number;
  @Prop() min!: number;
  @Prop() max!: number;
  /** The panel is folded. */
  @Prop() collapsed = false;

  @State() dragging = false;

  /** The width the user asks for, within the bounds. A folded panel is unfolded by its parent. */
  @Event() scResize!: EventEmitter<number>;
  /** The user asks to fold or unfold the panel. */
  @Event() scToggle!: EventEmitter<void>;

  /** A move of the separator to the right, in pixels, as a change of the width of the panel. */
  private widen(width: number, distance: number) {
    const wanted = width + (this.side === 'left' ? distance : -distance);
    this.scResize.emit(Math.round(Math.min(Math.max(wanted, this.min), this.max)));
  }

  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'Enter') this.scToggle.emit();
    // A folded panel has no width to change.
    else if (this.collapsed) return;
    else if (event.key === 'ArrowLeft') this.widen(this.value, -step);
    else if (event.key === 'ArrowRight') this.widen(this.value, step);
    else if (event.key === 'Home') this.scResize.emit(this.min);
    else if (event.key === 'End') this.scResize.emit(this.max);
    else return;
    event.preventDefault();
  };

  private readonly onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    // No selection of text while dragging; the focus still goes to the separator.
    event.preventDefault();
    this.host.focus();
    this.host.setPointerCapture?.(event.pointerId);
    this.drag = { pointer: event.pointerId, x: event.clientX, width: this.collapsed ? 0 : this.value };
    this.dragging = true;
  };

  private readonly onPointerMove = (event: PointerEvent) => {
    if (event.pointerId !== this.drag?.pointer) return;
    const distance = event.clientX - this.drag.x;
    // A folded panel comes back once it is pulled far enough to be seen.
    if (this.collapsed && (this.side === 'left' ? distance : -distance) < this.min / 2) return;
    this.widen(this.drag.width, distance);
  };

  private readonly onPointerEnd = (event: PointerEvent) => {
    if (event.pointerId !== this.drag?.pointer) return;
    this.drag = undefined;
    this.dragging = false;
  };

  render() {
    return (
      <Host
        role="separator"
        tabindex="0"
        aria-orientation="vertical"
        aria-label={this.label}
        aria-controls={this.controls}
        aria-valuenow={String(this.collapsed ? 0 : this.value)}
        aria-valuemin="0"
        aria-valuemax={String(this.max)}
        class={{ '--left': this.side === 'left', '--right': this.side === 'right', '--collapsed': this.collapsed, '--dragging': this.dragging }}
        onKeyDown={this.onKeyDown}
        onPointerDown={this.onPointerDown}
        onPointerMove={this.onPointerMove}
        onPointerUp={this.onPointerEnd}
        onPointerCancel={this.onPointerEnd}
        onLostPointerCapture={this.onPointerEnd}
      />
    );
  }
}
