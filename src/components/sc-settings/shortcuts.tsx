import { FunctionalComponent, h } from '@stencil/core';
import { isMac, keyLabel } from '../keys';
import { shortcutGroups } from './shortcut-list';

/** The keyboard shortcuts of every feature, to read. */
export const Shortcuts: FunctionalComponent = () => {
  const mac = isMac();
  return (
    <div>
      {shortcutGroups.map(({ title, note, shortcuts }) => (
        <section class="sc-settings__section">
          <h3>{title}</h3>
          {note && <p class="sc-settings__note">{note}</p>}
          <dl class="sc-settings__shortcuts">
            {shortcuts.map(({ label, keys }) => (
              <div>
                <dt>{label}</dt>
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
