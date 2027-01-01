// What the user types or pastes to name a repository of GitHub. The page only sends `owner/name` to the backend.

const owner = /^[a-z\d][a-z\d-]{0,38}$/i;
const name = /^[\w.-]{1,100}$/;

/** `https://…`, `ssh://…`, `github.com/…` and `git@github.com:…`, with or without an account, which is dropped. */
const address = /^(?:(?:(?:https?|ssh):\/\/)?(?:[^/@\s]+@)?(?:www\.|ssh\.)?github\.com(?::443)?\/|[\w.-]+@github\.com:)(.*)$/i;

/** `owner/name` from that, from an address of the repository or of one of its pages. Null: it is neither. */
export const readRepository = (typed: string): string | null => {
  const text = typed.trim();
  const path = address.exec(text)?.[1];
  const parts = (path ?? text)
    .replace(path === undefined ? /$/ : /[?#].*$/, '')
    .replace(/\/+$/, '')
    .split('/');
  // An address may be the one of a page inside the repository.
  if (parts.length < 2 || (path === undefined && parts.length > 2)) return null;
  const [first, second] = [parts[0], parts[1].replace(/\.git$/i, '')];
  return owner.test(first) && name.test(second) && second !== '.' && second !== '..' ? `${first}/${second}` : null;
};
