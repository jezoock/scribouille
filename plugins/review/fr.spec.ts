import { describe, expect, it } from 'vitest';
import { BackendError } from '../../src/backend/errors';
import { fr, programError } from './fr';

describe('programError', () => {
  it('names the program, as an event of a run or a rejected command has it', () => {
    expect(programError({ code: 'llmTimedOut', provider: 'codex' })).toContain(fr.programs.codex);
    expect(programError(new BackendError({ code: 'llmFailed', provider: 'claude', detail: 'quota' }))).toBe('Claude a échoué\u00a0: quota');
  });

  it('says what to do in a terminal', () => {
    expect(programError({ code: 'llmSignedOut', provider: 'claude' })).toContain('/login');
    expect(programError({ code: 'llmSignedOut', provider: 'custom' })).toContain('et connectez-y ce programme');
  });

  it('says what to do with an online service that does not answer, and what it says', () => {
    const refusal = { code: 'llmRefused', provider: 'openai', detail: '' } as const;
    for (const reason of ['key', 'access', 'credit', 'rate', 'overloaded', 'offline', 'model'] as const) expect(programError({ ...refusal, reason })).toContain('OpenAI');
    expect(programError({ ...refusal, reason: 'key' })).not.toContain('Sa réponse');
    expect(programError({ ...refusal, reason: 'tooLong', detail: 'Max 8000.' })).toMatch(/passage.* Sa réponse\u00a0: «\u00a0Max 8000\u00a0»\.$/);
    expect(programError({ code: 'llmUnavailable', provider: 'mistral' })).toContain('Services en ligne');
    expect(fr.programGone('codex')).toContain('sur cet ordinateur');
  });

  it('leaves the others to the application', () => {
    for (const reason of [{ code: 'llmBusy' }, new Error('no'), undefined]) expect(programError(reason)).toBeUndefined();
  });
});
