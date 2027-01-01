import { describe, expect, it } from 'vitest';
import { readRepository } from './address';

describe('the address of a repository', () => {
  it.each([
    'moi/roman',
    '  moi/roman  ',
    'https://github.com/moi/roman',
    'https://github.com/moi/roman.git',
    'https://github.com/moi/roman/',
    'http://www.github.com/moi/roman',
    'github.com/moi/roman',
    'https://moi:jeton@github.com/moi/roman.git',
    'git@github.com:moi/roman.git',
    'ssh://git@github.com/moi/roman.git',
    'ssh://git@ssh.github.com:443/moi/roman.git',
    'https://github.com/moi/roman/tree/main/Chapitres',
    'https://github.com/moi/roman?tab=readme-ov-file#readme',
  ])('reads %s', typed => {
    expect(readRepository(typed)).toBe('moi/roman');
  });

  it('keeps the dots and dashes of a name', () => {
    expect(readRepository('a-b/c.d_e-f')).toBe('a-b/c.d_e-f');
  });

  it.each([
    '',
    'roman',
    '/roman',
    'moi/',
    'moi/..',
    'moi/roman/plus',
    'moi/a b',
    '-moi/roman',
    'https://gitlab.com/moi/roman',
    'https://github.com/moi',
    'https://github.com.example.org/moi/roman',
    'https://example.org/github.com/moi/roman',
    'git@gitlab.com:moi/roman.git',
    'ext::sh -c id/name',
    '<img src=x>/roman',
  ])('refuses %j', typed => {
    expect(readRepository(typed)).toBeNull();
  });
});
