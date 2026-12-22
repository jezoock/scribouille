import { describe, expect, it } from 'vitest';
import { BackendError, errorText } from '../../src/backend/errors';
import { fr as texts } from '../../src/i18n/fr';
import { errors } from './samples';

describe('the texts of the errors', () => {
  it('has a sample of each code', () => {
    expect(errors.map(({ code }) => code).sort()).toEqual(Object.keys(texts.errors).sort());
  });

  it.each(errors.map(error => [error.code, error] as const))('says %s with its parameters', (_code, error) => {
    const text = errorText(new BackendError(error));
    expect(text).toMatch(/^[A-ZÀ-Ü«].+[.\d]$/);
    expect(text).not.toMatch(/undefined|\[object/);
    // The other parameters are the name of a command or of an argument, not shown, and the provider, which has a name of its own.
    for (const [name, value] of Object.entries(error)) if (['path', 'detail'].includes(name)) expect(text).toContain(value);
  });

  it('says an error of another kind', () => {
    expect(errorText(new TypeError('boom'))).toBe('Une erreur inattendue s’est produite : TypeError: boom');
  });
});
