import { FunctionalComponent, h } from '@stencil/core';

interface Props {
  /** A type of `ds-icon` (dot-stash, or one of scss/_icons.scss). */
  icon: string;
  /** The accessible name. */
  label: string;
  /** What the tooltip says; by default, the name. */
  tooltip?: string;
  /** Where the tooltip opens: `bottom-left` at the left edge of the window, `bottom-right` at its right edge. */
  position?: 'bottom' | 'bottom-left' | 'bottom-right';
  [attribute: string]: unknown;
}

/** A small button with an icon only, with its tooltip. The other properties are attributes of the button. */
export const IconButton: FunctionalComponent<Props> = ({ icon, label, tooltip = label, position = 'bottom', ...attributes }) => (
  <ds-tooltip position={position as HTMLDsTooltipElement['position']} mods="sc-tooltip">
    <button type="button" class="sc-icon-button" aria-label={label} {...attributes}>
      <ds-icon type={icon}></ds-icon>
    </button>
    <span slot="message">{tooltip}</span>
  </ds-tooltip>
);
