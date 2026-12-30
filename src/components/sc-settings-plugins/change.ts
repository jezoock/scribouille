// A change of the plugins, which ends with the page that loads again, and what the new page says of it.

/**
 * Saves every text, does the change, then loads the page again, which says this sentence. False when a text cannot be saved: nothing is then
 * changed. Rejects when the change fails.
 */
export type ChangePlugins = (change: () => Promise<unknown>, news: string) => Promise<boolean>;

const key = 'sc-plugins:news';

export const keepNews = (news: string) => globalThis.sessionStorage?.setItem(key, news);

export const hasNews = () => !!globalThis.sessionStorage?.getItem(key);

export const takeNews = () => {
  const news = globalThis.sessionStorage?.getItem(key) ?? undefined;
  globalThis.sessionStorage?.removeItem(key);
  return news;
};
