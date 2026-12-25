import { expect, it } from 'vitest';
import { countWords } from './words';

it.each([
  ['', 0],
  ['Il pleut.', 2],
  ['# Un\n\n- deux — trois…\n', 3],
  ['L’été « 2026 » !', 2],
])('counts the words of %j', (text, count) => {
  expect(countWords(text)).toBe(count);
});
