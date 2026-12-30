import { expect, it } from 'vitest';
import { copyPaths } from './names';

it('a copy has a name of its own, with the same extension', () => {
  const paths = copyPaths('Notes 1.0/L’été.fin.md', number => (number === 1 ? 'copie' : `copie ${number}`));
  expect([paths.next().value, paths.next().value]).toEqual(['Notes 1.0/L’été.fin (copie).md', 'Notes 1.0/L’été.fin (copie 2).md']);
});
