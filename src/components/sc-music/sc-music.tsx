import { Component, Host, Prop, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import { fr as texts } from '../../i18n/fr';

/**
 * The right panel: the music. A placeholder until T15 puts mPlay3r in it. `sc-app` keeps one for the whole life of the
 * application, hidden but never removed when the panel folds: what plays keeps playing.
 */
@Component({
  tag: 'sc-music',
  styleUrl: 'sc-music.scss',
})
export class ScMusic {
  @Prop() backend!: Backend;

  render() {
    return (
      <Host>
        <h2 class="sc-music__title">{texts.music}</h2>
        <p class="sc-music__empty">{texts.musicPlaceholder}</p>
      </Host>
    );
  }
}
