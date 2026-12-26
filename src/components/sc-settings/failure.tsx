import { FunctionalComponent, h } from '@stencil/core';

/** What could not be done, where it was asked. Always there: what is put in it is read out. */
export const Failure: FunctionalComponent<{ name: string; text?: string }> = ({ name, text }) => (
  <p key={`failure-${name}`} class="sc-dialog__error" role="alert" data-failure={name}>
    {text}
  </p>
);
