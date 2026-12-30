import { compareEntries } from '../../names';
import type { Beside } from '../generated';
import type { Node } from './pairs';
import type { ProjectFile } from './tags';

// The order of the entries, as in src-tauri/src/order.rs: a rank between those of its neighbours.

const digits = '0123456789abcdefghijklmnopqrstuvwxyz';
const longest = 64;

const isRank = (rank: unknown): rank is string => typeof rank === 'string' && rank.length <= longest && /^[0-9a-z]*[1-9a-z]$/.test(rank);

/** A rank between two others: '' and undefined for none. After the last one, the step is small, so that a long list has short ranks. */
const between = (low: string, high?: string): string => {
  let rank = '';
  let top = high;
  for (let at = 0; ; at++) {
    const from = at < low.length ? digits.indexOf(low[at]) : 0;
    const to = top === undefined ? digits.length : digits.indexOf(top[at]);
    if (to - from > 1) return rank + digits[low && high === undefined ? from + 1 : (from + to) >> 1];
    rank += digits[from];
    if (to > from) top = undefined;
  }
};

/** This many ranks after another one. */
const after = (low: string, count: number): string[] => {
  if (count === 1) return [between(low)];
  const start = low && between(low);
  const width = count.toString(36).length;
  return Array.from({ length: count }, (_, at) => `${start}${(at + 1).toString(36).padStart(width, '0')}i`);
};

/** The rank of a pair is the one of its document, or else of its folder, which had it before. */
export const rankOf = (file: ProjectFile, { path, folder, hasFolder }: Node): string | undefined =>
  [path, ...(hasFolder ? [folder!] : [])].map(each => file.entries[each]?.rank).find(isRank);

export const setRank = (file: ProjectFile, node: Node, rank?: string) => {
  for (const path of [node.path, ...(node.hasFolder ? [node.folder!] : [])]) {
    const entry = { ...file.entries[path] };
    delete entry.rank;
    if (rank !== undefined && path === node.path) file.entries[path] = { tags: [], ...entry, rank };
    else if (!Object.keys(entry).some(field => field !== 'tags') && !entry.tags?.length) delete file.entries[path];
    else file.entries[path] = entry;
  }
};

export const sortNodes = (file: ProjectFile, nodes: Node[]) =>
  nodes
    .map(node => ({ node, rank: rankOf(file, node) }))
    .sort(
      (a, b) =>
        Number(a.rank === undefined) - Number(b.rank === undefined) || compare(a.rank ?? '', b.rank ?? '') || compareEntries(a.node, b.node) || compare(a.node.path, b.node.path),
    )
    .map(({ node }) => node);

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Puts one of the entries of a folder before or after another one, with as few new ranks as it takes. */
export const putBeside = (file: ProjectFile, nodes: Node[], node: Node, { path, side }: Beside) => {
  const others = sortNodes(
    file,
    nodes.filter(other => other !== node),
  );
  const ranks = others.map(other => rankOf(file, other));
  const at = others.findIndex(other => other.path === path || (other.hasFolder && other.folder === path)) + Number(side === 'after');
  const wanted = [...others.slice(0, at), node, ...others.slice(at)];
  const isThere = sortNodes(file, nodes).every((other, index) => other === wanted[index]);
  if (isThere && (rankOf(file, node) !== undefined || ranks.every(rank => rank === undefined))) return;

  const ranked = ranks.filter(rank => rank !== undefined).length;
  const low = ranks[Math.min(at, ranked) - 1] ?? '';
  const high = ranks[at];
  if (high === undefined || low < high) {
    const added = high === undefined ? after(low, at - Math.min(at, ranked) + 1) : [between(low, high)];
    if (added.every(isRank)) return added.forEach((rank, index) => setRank(file, wanted[at - added.length + 1 + index], rank));
  }
  // Two entries of one rank, after a synchronisation, or no more room: everything that has a rank gets a new one.
  after('', Math.max(ranked, at) + 1).forEach((rank, index) => setRank(file, wanted[index], rank));
};
