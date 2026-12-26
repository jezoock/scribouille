import { FunctionalComponent, h } from '@stencil/core';

interface Props {
  /** The name of the radio buttons, unique in the page. */
  name: string;
  /** What is chosen, for a screen reader. */
  label: string;
  value: string;
  options: { value: string; label: string; icon?: string }[];
  /** A value of `options`. */
  onChoose: (value: string) => void;
}

/** A choice between a few things, side by side: radio buttons drawn as one bar. */
export const Segments: FunctionalComponent<Props> = ({ name, label, value: chosen, options, onChoose }) => (
  <div class="sc-segments" role="radiogroup" aria-label={label}>
    {options.map(({ value, label, icon }) => (
      <label key={value} class="sc-segments__option" data-value={value}>
        <input type="radio" name={name} value={value} checked={value === chosen} onChange={() => onChoose(value)} />
        {icon && <ds-icon type={icon}></ds-icon>}
        {label}
      </label>
    ))}
  </div>
);
