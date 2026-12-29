/* global document */
// The plugin of the trial, written by hand: a text type (the screenplay of k-meleon) and a view.
import { screenplay } from './screenplay.js';
import './card.js';

export const activate = api => {
  api.registerTextType(screenplay);
  api.registerView('list', {
    mount(element) {
      const list = document.createElement('ul');
      list.className = 'essai-list';
      element.append(list);
      const files = entries => entries.flatMap(entry => (entry.kind === 'folder' ? files(entry.children) : [entry]));
      void api.documents.tree().then(entries => {
        for (const { path } of files(entries)) {
          const item = document.createElement('li');
          const card = Object.assign(document.createElement('essai-card'), { api, path });
          item.append(card);
          list.append(item);
        }
      });
      return () => element.replaceChildren();
    },
  });
  globalThis.essai = [...(globalThis.essai ?? []), 'start'];
  return () => globalThis.essai.push('stop');
};
