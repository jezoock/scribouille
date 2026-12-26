import { Component, Host, Prop, State, h } from '@stencil/core';
import { errorText } from '../../backend/errors';
import type { Preferences } from '../../backend/generated';
import { fr } from '../../i18n/fr';
import { textFonts, textSizes, themes } from '../../preferences';
import { Failure } from '../sc-settings/failure';
import type { SavedPreferences } from '../sc-settings/saved-preferences';
import { Segments } from '../segments';

const texts = fr.settings.appearance;

type Field = 'theme' | 'textSize' | 'textFont';

const icons: Record<string, string> = { system: 'monitor', light: 'sun', dark: 'moon' };

/** The settings of what is seen: the theme, the size and the font of the text. A sample shows them, since the dialog is over the text. */
@Component({
  tag: 'sc-settings-appearance',
  styleUrls: ['../segments.scss', 'sc-settings-appearance.scss'],
})
export class ScSettingsAppearance {
  @Prop() saved!: SavedPreferences;
  /** Those the page shows. */
  @Prop() preferences!: Preferences;

  @State() failures: Partial<Record<Field, string>> = {};

  private async choose(field: Field, value: string) {
    this.failures = { ...this.failures, [field]: undefined };
    try {
      await this.saved.change({ [field]: value });
    } catch (reason) {
      this.failures = { ...this.failures, [field]: `${texts.notSaved[field]} ${errorText(reason)}` };
    }
  }

  private renderChoice(field: Field, values: readonly string[]) {
    const names: Record<string, string> = texts.names[field];
    return (
      <section class="sc-settings__section">
        <h3>{texts.titles[field]}</h3>
        <Segments
          name={`sc-settings-${field}`}
          label={texts.titles[field]}
          value={this.preferences[field]}
          options={values.map(value => ({ value, label: names[value], icon: icons[value] }))}
          onChoose={value => this.choose(field, value)}
        />
        <Failure name={field} text={this.failures[field]} />
      </section>
    );
  }

  render() {
    return (
      <Host>
        {this.renderChoice('theme', themes)}
        {this.renderChoice('textSize', textSizes)}
        {this.renderChoice('textFont', textFonts)}
        <p class="sc-settings-appearance__sample" aria-hidden="true">
          {texts.sample}
        </p>
        <p class="sc-settings__note">{texts.screenplayFont}</p>
      </Host>
    );
  }
}
