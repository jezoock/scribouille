// The official plugins, in a browser test: the window runs what `npm run build` made of `plugins/`.
import type { Plugin } from '../../src/backend/generated';
import { pageLoader, type PluginLoader } from '../../src/plugins/host';

const built = (address: string) => address.replace('/plugins/', '/plugins/dist/');

/** For `sc-app`: `controls.setPlugins(await officialPlugins('screenplay'))`, and `app.pluginLoader = officialLoader`. */
export const officialPlugins = async (...ids: string[]) => {
  const answer = await fetch('/plugins/dist/list.json');
  if (!answer.headers.get('content-type')?.includes('json')) throw new Error('run `npm run build` first: the plugins are not built');
  const plugins = (await answer.json()) as Plugin[];
  return ids.map(id => {
    const plugin = plugins.find(plugin => plugin.id === id);
    if (!plugin) throw new Error(`There is no official plugin ${id}`);
    return plugin;
  });
};

export const officialLoader: Partial<PluginLoader> = {
  importModule: address => pageLoader.importModule(built(address)),
  addStyle: address => pageLoader.addStyle(built(address)),
};
