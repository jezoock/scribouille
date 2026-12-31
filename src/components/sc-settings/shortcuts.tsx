import { FunctionalComponent, h } from '@stencil/core';
import { fr } from '../../i18n/fr';
import type { PluginHost } from '../../plugins/host';
import { isMac, keyLabel } from '../keys';
import { windowKeys } from '../sc-app/shortcuts';
import { shortcutGroups, type Group } from './shortcut-list';

const texts = fr.settings.shortcuts.plugins;

/** Those of the application. The right side is there with a plugin that fills it. */
const groups = (plugins?: PluginHost): Group[] =>
  plugins?.points('panels').some(({ side }) => side === 'right')
    ? shortcutGroups
    : shortcutGroups.map(group => ({ ...group, shortcuts: group.shortcuts.filter(({ keys }) => !keys.includes(windowKeys.rightPanel)) }));

/** What does the same thing is on the same line. */
const byLabel = (shortcuts: { label: string; keys: string }[]) =>
  [...new Set(shortcuts.map(({ label }) => label))].map(label => ({ label, keys: shortcuts.filter(shortcut => shortcut.label === label).map(({ keys }) => keys) }));

/** A group for each type of document that has some, then one for each plugin, and one for each panel that has its own keys. */
const groupsOf = (plugins: PluginHost): Group[] => [
  ...plugins.textTypes.filter(({ shortcuts }) => shortcuts.length).map(({ label, shortcuts }) => ({ title: texts.ofType(label), shortcuts: byLabel(shortcuts) })),
  ...[...new Set(plugins.shortcuts.map(({ plugin }) => plugin))].map(plugin => ({
    title: plugin.manifest.name,
    shortcuts: plugins.shortcuts.filter(shortcut => shortcut.plugin === plugin).map(({ label, keys, takenBy }) => ({ label, keys: [keys], takenBy })),
  })),
  ...plugins
    .points('panels')
    .filter(({ shortcuts }) => shortcuts.length)
    .map(({ label, shortcuts }) => ({ title: label, note: texts.inPanel, shortcuts: byLabel(shortcuts) })),
];

/** The keyboard shortcuts of every feature, to read. */
export const Shortcuts: FunctionalComponent<{ plugins?: PluginHost }> = ({ plugins }) => {
  const mac = isMac();
  return (
    <div>
      {[...groups(plugins), ...(plugins ? groupsOf(plugins) : [])].map(({ title, note, shortcuts }) => (
        <section class="sc-settings__section">
          <h3>{title}</h3>
          {note && <p class="sc-settings__note">{note}</p>}
          <dl class="sc-settings__shortcuts">
            {shortcuts.map(({ label, keys, takenBy }) => (
              <div>
                <dt>
                  {label}
                  {takenBy && <p class="sc-settings__note">{texts.refused(takenBy)}</p>}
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
