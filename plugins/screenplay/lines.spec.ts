import type { TextType } from 'k-meleon';
import { screenplay } from 'k-meleon/types/screenplay';
import { beforeAll, describe, expect, it } from 'vitest';
import { join, split } from '../../src/components/sc-editor/parts';
import { loadRewrite, protectionOf } from '../../src/components/sc-editor/protection';
import { declareTextType } from '../../src/plugins/text-types';
import { lines } from './lines';
import manifest from './plugin.json';

// What is protected in a screenplay: see "The protection" in docs/editor.md.

let rewrite: Awaited<ReturnType<typeof loadRewrite>>;

beforeAll(async () => {
  await declareTextType('screenplay', async () => ({ type: screenplay, lines }));
  rewrite = await loadRewrite('screenplay');
});

const protection = (text: string) => protectionOf(split(text, 'screenplay'), 'screenplay', rewrite);
/** What is on the disk after an edit in the rich view: the editor writes the whole body again. */
const afterEdit = (text: string, from: string, to: string) => {
  const parts = split(text, 'screenplay');
  expect(parts.body).toContain(from);
  return join({ ...parts, body: rewrite('screenplay', parts.body.replace(from, to)) });
};

describe('a harmless rewrite is', () => {
  it.each<[name: string, source: string, written: string]>([
    ['the indentation of the title page', 'Title:\n\t_**LA GARE**_\n\tUn film\nAuthor: A. B.', 'Title:\n    **_LA GARE_**\n    Un film\nAuthor: A. B.'],
    ['the only value of a key of the title page', 'Title:\n\t_**LA GARE**_\nAuthor: A. B.', 'Title: **_LA GARE_**\nAuthor: A. B.'],
    ['the blank lines around a scene heading', 'Il part.\n\n\nEXT. QUAI - NUIT\nIl attend.', 'Il part.\n\nEXT. QUAI - NUIT\n\nIl attend.'],
    ['a page break', 'Un.\n\n=====\n\nDeux.', 'Un.\n\n===\n\nDeux.'],
    ['the spaces of a centred text', '>FIN<', '> FIN <'],
    ['the spaces at the end of a line', 'ANNA \nOui. ', 'ANNA\nOui.'],
  ])('%s', (_name, source, written) => {
    expect(rewrite('screenplay', source)).toBe(written);
    expect(protection(source)).toEqual({ kind: 'free' });
  });
});

describe('a real change protects the document', () => {
  it.each<[name: string, source: string, line: number]>([
    ['a forced action', 'Un.\n\n!CRAC', 3],
    ['the tabs of a dialogue', 'ANNA\n\tOui.', 2],
    ['a backslash', 'un\\*deux', 1],
    ['a third blank line in the action', 'Un.\n\n\nDeux.', 3],
  ])('%s', (_name, source, line) => {
    expect(protection(source)).toMatchObject({ kind: 'protected', line });
  });
});

it('changes nothing else in a real document when one word is edited', () => {
  const text = `Title:
    LA GARE
    Un film
Author: A. B.
Draft date: 1/1/2026

# Acte I

= Anna part.

INT. GARE - NUIT #1#

Un quai désert. [[À revoir]]

ANNA (V.O.)
(bas)
Je pars.

PAUL ^
Moi aussi.

.PLUS TARD

> FONDU AU NOIR.

> FIN <
`;
  expect(protection(text)).toEqual({ kind: 'free' });
  expect(afterEdit(text, 'désert', 'vide')).toBe(text.replace('désert', 'vide'));
});

it('lists the shortcuts as k-meleon has them', () => {
  const { keymap = {} } = screenplay as TextType;
  // Enter and Tab depend on the element: they are not in its list.
  const listed = manifest.textTypes[0].shortcuts.filter(({ keys }) => !['Enter', 'Tab'].includes(keys));
  expect(Object.fromEntries(listed.map(({ id, keys }) => [keys, id]))).toEqual(keymap);
});
