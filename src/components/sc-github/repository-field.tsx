import { FunctionalComponent, h } from '@stencil/core';
import { fr } from '../../i18n/fr';
import { readRepository } from './address';

const texts = fr.github;

/** The field where the user names a repository of GitHub, in a dialog. */
export const RepositoryField: FunctionalComponent<{ value: string; disabled: boolean; onValue: (value: string) => void }> = ({ value, disabled, onValue }) => (
  <ds-field label={texts.field} hint={texts.fieldHint}>
    <input
      type="text"
      name="repository"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      readOnly={disabled}
      value={value}
      onInput={(event: Event) => {
        const input = event.target as HTMLInputElement;
        input.setCustomValidity?.('');
        onValue(input.value);
      }}
    />
  </ds-field>
);

/** The repository the field names. Null when it names none: the field then says why. */
export const readField = (host: HTMLElement, value: string) => {
  const repository = readRepository(value);
  if (repository) return repository;
  const input = host.querySelector('input');
  input?.setCustomValidity?.(value.trim() ? texts.fieldInvalid : texts.fieldMissing);
  input?.reportValidity?.();
  input?.focus();
  return null;
};
