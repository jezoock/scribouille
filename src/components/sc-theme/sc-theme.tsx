import { Component, Event, EventEmitter, Host, Prop, h } from '@stencil/core';
import type { Theme } from '../../backend/generated';
import { fr as texts } from '../../i18n/fr';

const options: { value: Theme; icon: string; label: string }[] = [
  { value: 'system', icon: 'monitor', label: texts.themeSystem },
  { value: 'light', icon: 'sun', label: texts.themeLight },
  { value: 'dark', icon: 'moon', label: texts.themeDark },
];

/** The choice of the theme: three radio buttons drawn as small icons. */
@Component({
  tag: 'sc-theme',
  styleUrl: 'sc-theme.scss',
})
export class ScTheme {
  @Prop() value: Theme = 'system';

  @Event() scThemeChange!: EventEmitter<Theme>;

  render() {
    return (
      <Host>
        <div class="sc-theme__options" role="radiogroup" aria-label={texts.theme}>
          {options.map(({ value, icon, label }) => (
            <ds-tooltip position={'bottom' as HTMLDsTooltipElement['position']} mods="sc-tooltip">
              <label class="sc-theme__option">
                <input type="radio" name="sc-theme" value={value} aria-label={label} checked={this.value === value} onChange={() => this.scThemeChange.emit(value)} />
                <ds-icon type={icon}></ds-icon>
              </label>
              <span slot="message">{label}</span>
            </ds-tooltip>
          ))}
        </div>
      </Host>
    );
  }
}
