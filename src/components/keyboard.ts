/**
 * What takes the keyboard after a wait must not take it from the user, who may have gone elsewhere meanwhile. Call it before the
 * wait, then what it gives after: whether something new has the keyboard, out of `zone`.
 */
export const watchKeyboard = (zone: Element) => {
  const from = document.activeElement;
  return () => {
    const active = document.activeElement;
    return !!active && active !== from && active !== document.body && !zone.contains(active);
  };
};

export const isHidden = (element?: Element | null) => !!element?.isConnected && getComputedStyle(element).visibility === 'hidden';

/**
 * Stencil hides a component until all that is in it is loaded, and what is hidden cannot get the keyboard: nothing says so. `find`
 * is called again each time, since the element may become another one meanwhile.
 */
export const untilSeen = async (find: () => Element | null | undefined) => {
  while (isHidden(find())) await new Promise(requestAnimationFrame);
};
