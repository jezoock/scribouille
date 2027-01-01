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

  it('leaves the others to the application', () => {
    for (const reason of [{ code: 'llmBusy' }, new Error('no'), undefined]) expect(programError(reason)).toBeUndefined();
  });
});
