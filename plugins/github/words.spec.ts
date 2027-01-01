import { describe, expect, it } from 'vitest';
import { BackendError, errorText } from '../../src/backend/errors';
import { fr as texts } from './fr';
import type { CommandError } from '../../src/backend/generated';
import { failureOf, progressText, repositoryName, stateText, type Linked } from './words';

const linked = (changes: Partial<Linked> = {}): Linked => ({ kind: 'repository', remote: 'github.com/moi/roman', changes: 0, ahead: 0, behind: 0, conflicts: [], ...changes });

const failure = (error: CommandError) => failureOf(new BackendError(error), errorText);

describe('the words of a state', () => {
  it('says what is to send and to receive', () => {
    expect(stateText(linked(), false)).toBe(texts.nothingToSend);
    expect(stateText(linked(), true)).toBe(texts.upToDate);
    expect(stateText(linked({ changes: 2 }), false)).toBe(texts.toSend);
    expect(stateText(linked({ ahead: 1 }), false)).toBe(texts.toSend);
    expect(stateText(linked({ behind: 1 }), false)).toBe(texts.toReceive);
    expect(stateText(linked({ changes: 1, behind: 1 }), false)).toBe(texts.toExchange);
    const conflicts = [{ path: 'a.md', kind: 'bothChanged' as const }];
    expect(stateText(linked({ ahead: 1, behind: 1, conflicts }), false)).toBe(texts.waiting(1));
  });

  it('shows the repository only, never an address nor an account', () => {
    expect(repositoryName('github.com/moi/roman')).toBe('moi/roman');
    expect(repositoryName('github.com/moi/roman.git')).toBe('moi/roman');
    for (const remote of [null, '', 'gitlab.com/moi/roman', 'git@example.org:moi/roman', 'github.com/moi:jeton@x/roman', '/tmp/roman']) {
      expect(repositoryName(remote)).toBeUndefined();
    }
  });

  it('says the steps, with the percentage when there is one', () => {
    expect(progressText(null)).toBe(texts.saving);
    expect(progressText({ step: 'pull', percent: null })).toBe(texts.steps.pull);
    expect(progressText({ step: 'push', percent: 40 })).toBe(texts.percent(texts.steps.push, 40));
  });

  it('gives the way out of a failure', () => {
    expect(failure({ code: 'gitSignedOut' }).help).toBe('signedOut');
    expect(failure({ code: 'gitTooOld', version: '2.34.1' }).help).toBe('install');
    expect(failure({ code: 'gitAccessDenied' }).help).toBeUndefined();
    expect(failure({ code: 'gitOffline' }).text).toContain(texts.safeHere);
  });
});
