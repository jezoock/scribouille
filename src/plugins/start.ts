// A plugin that stops the page at each start would lock the user out: a start with plugins that never ends makes the next one go without
// them. The one after has them again. Kept in `localStorage`, that the web view writes even when the page no longer answers.

const key = 'sc-start';

/** How long the page has to live after its first display for the start to be over: what starts by itself has started, or has failed. */
export const startsWithin = 10_000;

/** Whether the plugins can run this time. */
export const beginStart = () => {
  try {
    const isSafe = localStorage.getItem(key) === null;
    if (isSafe) localStorage.setItem(key, new Date().toISOString());
    else localStorage.removeItem(key);
    return isSafe;
  } catch {
    return true;
  }
};

export const endStart = () => {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing was written either.
  }
};
