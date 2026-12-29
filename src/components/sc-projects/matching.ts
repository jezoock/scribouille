import type { Project } from '../../backend/generated';

/** A name without its case nor its accents. */
const plain = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr');

/** The projects whose name has what was typed. */
export const matching = (projects: Project[], query: string) => {
  const part = plain(query.trim());
  return projects.filter(({ name }) => plain(name).includes(part));
};
