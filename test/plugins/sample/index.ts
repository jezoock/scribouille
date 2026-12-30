// The plugin of the tests: a text type, that is the screenplay of k-meleon under another name, and one of each thing that the window shows.
import { screenplay } from 'k-meleon/types/screenplay';
import type { Activate, Mounted, PluginApi } from '../../../src/plugins/api';
import { count } from './count';

declare global {
  interface Window {
    /** What the scenarios see of the plugin. */
    sample?: { api: PluginApi; steps: string[]; count: () => number };
  }
}

/** Fills a place with elements, and empties it. */
const showing = (elements: () => Element[]): Mounted => ({
  mount: place => {
    place.append(...elements());
    return () => place.replaceChildren();
  },
});

const make = (tag: string, text: string) => Object.assign(document.createElement(tag), { className: `sample-${tag}`, textContent: text });

export const activate: Activate = api => {
  const steps = [...(window.sample?.steps ?? []), `start in ${api.project?.name}`];
  window.sample = { api, steps, count };
  api.registerTextType({ ...screenplay, name: 'sample' });

  let card: (HTMLElement & { takeKeyboard(): Promise<void> }) | undefined;
  api.registerView('card', {
    mount: element => {
      card = document.createElement('sample-card') as typeof card;
      element.append(make('h2', 'Les cartes'), card!);
      return () => element.replaceChildren();
    },
    focus: () => card?.takeKeyboard(),
    save: async () => {
      steps.push('save');
      return true;
    },
  });
  api.registerPanel(
    'notes',
    showing(() => [make('p', 'Penser au train de nuit.')]),
  );
  api.registerPanel(
    'goal',
    showing(() => [make('p', 'Objectif : 500 mots')]),
  );
  api.registerBar(
    'line',
    showing(() => [make('span', 'Essai en cours')]),
  );
  api.registerSettings('main', {
    mount: element => {
      const button = make('button', 'Oublier les notes');
      button.addEventListener('click', async () => {
        const yes = await api.confirm({ title: 'Oublier les notes ?', text: 'Elles ne reviendront pas.', action: 'Oublier' });
        steps.push(`answer ${yes}`);
      });
      element.append(button);
      return () => element.replaceChildren();
    },
  });
  api.registerShortcut('hello', () => {
    steps.push('hello');
    api.announce('Bonjour');
  });
  api.onProject(project => steps.push(`project ${project?.name}`));
  return () => steps.push('stop');
};
