import { FunctionalComponent, h } from '@stencil/core';
import type { Provider, ProviderId } from '../backend/generated';
import { fr } from '../i18n/fr';

const texts = fr.review;

/** The programs to show: the custom command only when it can run. */
export const knownPrograms = (providers: Provider[] = []) => providers.filter(({ id, available }) => available || id !== 'custom');

/** The program that the user chose, if it can run. */
export const currentProgram = (providers: Provider[] = [], chosen: ProviderId | null) => providers.find(({ id, available }) => available && id === chosen)?.id;

interface Props {
  providers: Provider[];
  /** The one the user chose. */
  chosen: ProviderId | null;
  onChoose: (id: ProviderId) => void;
}

/** The programs that can review a text, with where each one sends it. Those that are not installed are named, and not a choice. */
export const Programs: FunctionalComponent<Props> = ({ providers, chosen, onChoose }) => {
  const known = knownPrograms(providers);
  const current = currentProgram(known, chosen);
  const first = current ?? known.find(({ available }) => available)?.id;
  return (
    <ul key="programs" class="sc-choices">
      {known.map(({ id, available }) => (
        <li key={id}>
          {available ? (
            <button
              type="button"
              class="sc-choice"
              data-program={id}
              data-first={id === first || undefined}
              aria-current={id === current ? 'true' : undefined}
              onClick={() => onChoose(id)}
            >
              <strong>
                {texts.programs[id]}
                {id === current && <em> ({texts.currentProgram})</em>}
              </strong>
              <span>{texts.destinations[id]}</span>
            </button>
          ) : (
            <div class="sc-choice --missing" data-program={id}>
              <strong>
                {texts.programs[id]} <em>({texts.notInstalled})</em>
              </strong>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
};
