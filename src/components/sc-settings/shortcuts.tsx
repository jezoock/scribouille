import { FunctionalComponent, h } from '@stencil/core';
import { fr } from '../../i18n/fr';
import type { PluginShortcut } from '../../plugins/shortcuts';
import { isMac, keyLabel } from '../keys';
import { shortcutGroups, type Group } from './shortcut-list';

/** A group for each plugin. */
const groupsOf = (shortcuts: PluginShortcut[]): Group[] =>
  [...new Set(shortcuts.map(({ plugin }) => plugin))].map(plugin => ({
    title: plugin.manifest.name,
    shortcuts: shortcuts.filter(shortcut => shortcut.plugin === plugin).map(({ label, keys, takenBy }) => ({ label, keys: [keys], takenBy })),
  }));

/** The keyboard shortcuts of every feature, to read. */
export const Shortcuts: FunctionalComponent<{ ofPlugins?: PluginShortcut[] }> = ({ ofPlugins = [] }) => {
  const mac = isMac();
  return (
    <div>
      {[...shortcutGroups, ...groupsOf(ofPlugins)].map(({ title, note, shortcuts }) => (
        <section class="sc-settings__section">
          <h3>{title}</h3>
          {note && <p class="sc-settings__note">{note}</p>}
          <dl class="sc-settings__shortcuts">
            {shortcuts.map(({ label, keys, takenBy }) => (
              <div>
                <dt>
                  {label}
                  {takenBy && <p class="sc-settings__note">{fr.settings.shortcuts.plugins.refused(takenBy)}</p>}
                </dt>
                <dd>
                  {keys.map(key => (
                    <kbd>{keyLabel(key, mac)}</kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
};
