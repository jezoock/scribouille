import { describe, expect, it } from 'vitest';
import { BackendError } from '../../backend/errors';
import { fr } from '../../i18n/fr';
import { failureOf, progressText, repositoryName, stateText, type Linked } from './words';

const texts = fr.github;

const linked = (changes: Partial<Linked> = {}): Linked => ({ kind: 'repository', remote: 'github.com/moi/roman', changes: 0, ahead: 0, behind: 0, conflicts: [], ...changes });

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
    expect(failureOf(new BackendError({ code: 'gitSignedOut' })).help).toBe('signedOut');
    expect(failureOf(new BackendError({ code: 'gitTooOld', version: '2.34.1' })).help).toBe('install');
    expect(failureOf(new BackendError({ code: 'gitAccessDenied' })).help).toBeUndefined();
    expect(failureOf(new BackendError({ code: 'gitOffline' })).text).toContain(texts.safeHere);
  });
});
