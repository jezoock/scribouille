import { fr as texts } from '../i18n/fr';
import type { CommandError } from './generated';

export type ErrorCode = CommandError['code'];

/** A text for each code. A type that needs every key: a code without a text is an error of the type check. */
export type ErrorTexts = { [Code in ErrorCode]: (error: Extract<CommandError, { code: Code }>) => string };

/** What a method of the backend rejects with. `details` has the code and its parameters. */
export class BackendError extends Error {
  readonly name = 'BackendError';

  constructor(readonly details: CommandError) {
    super(JSON.stringify(details));
  }
}

const isCommandError = (value: unknown): value is CommandError =>
  typeof value === 'object' && value !== null && 'code' in value && typeof value.code === 'string' && value.code in texts.errors;

/** The error of a rejected command. Tauri itself rejects with a text, for a command without permission for example. */
export const toBackendError = (reason: unknown): BackendError =>
  reason instanceof BackendError ? reason : new BackendError(isCommandError(reason) ? reason : { code: 'internal', detail: String(reason) });

/** The text to show for anything a method of the backend rejected with. */
export const errorText = (reason: unknown): string => {
  const { details } = toBackendError(reason);
  // The type of the table ties each function to the error of its code, which TypeScript cannot follow through an index.
  return (texts.errors[details.code] as (error: CommandError) => string)(details);
};
