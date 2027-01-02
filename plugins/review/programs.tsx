import { FunctionalComponent, h } from '@stencil/core';
import type { Provider, ProviderId } from '../../src/backend/generated';
import { fr as texts } from './fr';

/** The programs to show: the custom command and the online services only when they can run. */
export const knownPrograms = (providers: Provider[] = []) => providers.filter(({ id, available, service }) => available || (id !== 'custom' && !service));

/** The program that the user chose, if it can run. */
export const currentProgram = (providers: Provider[] = [], chosen: ProviderId | null) => providers.find(({ id, available }) => available && id === chosen)?.id;

/** The name of the model that an online service uses. */
export const modelOf = (providers: Provider[] = [], id: ProviderId) => {
  const service = providers.find(provider => provider.id === id)?.service;
  return service?.models.find(model => model.id === service.model)?.name;
};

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
  const describe = (id: ProviderId) => {
    const model = modelOf(known, id);
    return model ? `${texts.model(model)} ${texts.destinations[id]}` : texts.destinations[id];
  };
  const first = current ?? known.find(({ available }) => available)?.id;
  return (
    <ul key="programs" class="review-choices">
      {known.map(({ id, available }) => (
        <li key={id}>
          {available ? (
            <button
              type="button"
              class="review-choice"
              data-program={id}
              data-first={id === first || undefined}
              aria-current={id === current ? 'true' : undefined}
              onClick={() => onChoose(id)}
            >
              <strong>
                {texts.programs[id]}
                {id === current && <em> ({texts.currentProgram})</em>}
              </strong>
              <span>{describe(id)}</span>
            </button>
          ) : (
            <div class="review-choice --missing" data-program={id}>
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
