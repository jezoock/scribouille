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
