import type { Preferences, TextFont, TextSize, Theme } from './backend/generated';

/** Those of a new computer. */
export const defaultPreferences: Preferences = { theme: 'system', textSize: 'normal', textFont: 'serif', provider: null };

export const themes: Theme[] = ['system', 'light', 'dark'];
export const textSizes: TextSize[] = ['small', 'normal', 'large', 'extraLarge'];
export const textFonts: TextFont[] = ['serif', 'sansSerif', 'typewriter'];

/** Shows them in the whole page: the root element says them, and the stylesheet does the rest (scss/_modes.scss, scss/_writing.scss). */
export const applyPreferences = ({ theme, textSize, textFont }: Preferences) => {
  const { classList, dataset } = document.documentElement;
  // The classes of k-meleon, so that the editor and the application agree. Without one, the mode of the system applies.
  classList.remove('km-theme-light', 'km-theme-dark');
  if (theme !== 'system') classList.add(`km-theme-${theme}`);
  dataset.textSize = textSize;
  dataset.textFont = textFont;
};
