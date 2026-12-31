import { expect, it } from 'vitest';
import { createSimulation } from '../../src/backend/simulation/simulation';
import { officialLoader, officialPlugins } from '../../test/plugins/official';

const scene = 'Scénario/La gare.fountain';

it('shows a screenplay as one', async () => {
  const backend = createSimulation();
  backend.controls.setPlugins(await officialPlugins('screenplay'));
  const [{ id }] = await backend.projects.recent();
  localStorage.setItem(`sc-tabs:${id}`, JSON.stringify({ paths: [scene], front: scene }));
  document.body.append(Object.assign(document.createElement('sc-app'), { backend, pluginLoader: officialLoader }));
  await expect.poll(() => document.querySelector('.km-editor--screenplay')?.checkVisibility() ?? false).toBe(true);
});
