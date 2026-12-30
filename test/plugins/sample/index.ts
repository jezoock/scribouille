// The plugin of the tests: a text type, that is the screenplay of k-meleon under another name, and a view with a component.
import { screenplay } from 'k-meleon/types/screenplay';
import type { Activate, PluginApi } from '../../../src/plugins/api';
import { count } from './count';

declare global {
  interface Window {
    /** What the scenarios see of the plugin. */
    sample?: { api: PluginApi; steps: string[]; count: () => number };
  }
}

export const activate: Activate = api => {
  const steps = [...(window.sample?.steps ?? []), `start in ${api.project?.name}`];
  window.sample = { api, steps, count };
  api.registerTextType({ ...screenplay, name: 'sample' });
  api.registerView('card', {
    mount: element => {
      element.append(document.createElement('sample-card'));
      return () => element.replaceChildren();
    },
  });
  api.onProject(project => steps.push(`project ${project?.name}`));
  return () => steps.push('stop');
};
