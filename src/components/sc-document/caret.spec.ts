import { expect, it } from 'vitest';
import { follow } from './caret';

/** The caret is `|` in the first text; the second one has it where it goes. */
it.each([
  ['Il pl|eut.', 'Il pl|eut.'],
  ['Il pleut|.', 'Il pleut| encore.'],
  ['Il pl|eut.', 'Un titre. Il pl|eut.'],
  ['Il pleut. Il ven|te.', 'Il neige. Il ven|te.'],
  // In what was replaced: at its start.
  ['Il ple|ut fort.', 'Il |neige fort.'],
  ['Il pleut|', '|'],
  ['|', '|Il pleut'],
  ['aaa|a', 'aa|'],
])('the caret of %j follows to %j', (before, after) => {
  const plain = (text: string) => text.replace('|', '');
  expect(follow(plain(before), plain(after), before.indexOf('|'))).toBe(after.indexOf('|'));
});
