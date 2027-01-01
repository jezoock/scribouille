// The shortcuts of the plugins, and those that are refused because something has them already. See docs/plugins.md.
import { ariaKeys, isMac } from '../components/keys';
import { shortcutGroups } from '../components/sc-settings/shortcut-list';
import { fr } from '../i18n/fr';
import type { RunningPlugin } from './plugin';

const texts = fr.settings.shortcuts.plugins;

export interface PluginShortcut {
  /** The one of its point. */
  key: string;
  id: string;
  label: string;
  keys: string;
  plugin: RunningPlugin;
  /** Goes to a view or to a panel in the text, and back. Without it, the plugin says what it does. */
  goesTo?: 'views' | 'editorPanels';
  /** What has these keys already: it does not run. */
  takenBy?: string;
}

export const pointKey = (plugin: string, id: string) => `${plugin}--${id}`;

/** What the settings do not list: the keys of the system, of the tree and of the toolbar. */
const others: Record<keyof typeof texts.others, string[]> = {
  copy: ['Mod-c'],
  cut: ['Mod-x'],
  paste: ['Mod-v', 'Mod-Shift-v'],
  place: ['Alt-ArrowUp', 'Alt-ArrowDown'],
  toolbar: ['Alt-F10'],
};

/** The same text for the same keys, however they are written. */
const normal = (keys: string, mac: boolean) => ariaKeys(keys, mac).toLowerCase();

/** What each plugin declares, the first one that has the keys being the one that runs. */
export const findShortcuts = (plugins: RunningPlugin[], mac = isMac()): PluginShortcut[] => {
  const taken = new Map<string, string>();
  for (const { label, keys } of shortcutGroups.flatMap(({ shortcuts }) => shortcuts)) for (const key of keys) taken.set(normal(key, mac), label);
  for (const name of Object.keys(others) as (keyof typeof others)[]) for (const key of others[name]) taken.set(normal(key, mac), texts.others[name]);
  // Those of a text type are for its editor, and those of a panel for what is in it: they have them before the window.
  for (const { label, keys } of plugins.flatMap(({ manifest }) => [...manifest.textTypes, ...manifest.panels].flatMap(({ shortcuts }) => shortcuts)))
    if (!taken.has(normal(keys, mac))) taken.set(normal(keys, mac), label);
  return plugins.flatMap(plugin => {
    const { id: name, shortcuts } = plugin.manifest;
    const places = (['views', 'editorPanels'] as const).flatMap(goesTo =>
      plugin.manifest[goesTo].flatMap(({ id, label, shortcut }) => (shortcut ? [{ id, label, keys: shortcut, goesTo }] : [])),
    );
    const declared: Pick<PluginShortcut, 'id' | 'label' | 'keys' | 'goesTo'>[] = [...places, ...shortcuts];
    return declared.map(shortcut => {
      const keys = normal(shortcut.keys, mac);
      const takenBy = taken.get(keys);
      if (!takenBy) taken.set(keys, shortcut.label);
      return { ...shortcut, key: pointKey(name, shortcut.id), plugin, takenBy };
    });
  });
};
