import { Component, Event, Host, Listen, h, type EventEmitter } from '@stencil/core';
import { createTauriPluginBridge } from 'mplay3r';

/** The native dialogs, the files and the saved state of the player. In a browser, it gives the player of a web page. */
const platform = createTauriPluginBridge();

/**
 * The right panel: the music, played by mPlay3r. `sc-app` keeps one for the whole life of the application, hidden but never
 * removed when the panel folds: what plays keeps playing. The line of the bar controls it too, by the id of the player.
 */
@Component({
  tag: 'sc-music',
  styleUrl: 'sc-music.scss',
})
export class ScMusic {
  /** A track cannot be played, with what the player says of it; undefined once one plays again. */
  @Event() scMusicFailed!: EventEmitter<string | undefined>;
  /** The user asks for the settings of the player: those of the application have them. */
  @Event() scMusicSettings!: EventEmitter<void>;

  /** On the way down, before the button of the player opens its own window. */
  @Listen('click', { capture: true })
  onClick(event: MouseEvent) {
    const trigger = (event.target as Element).closest<HTMLDsTriggerElement>('ds-trigger');
    if (trigger?.action !== 'toggleSettings') return;
    event.stopPropagation();
    this.scMusicSettings.emit();
  }

  render() {
    return (
      <Host>
        <mplay3r-app
          id="sc-player"
          palette="inherit"
          allowPlugins={false}
          platform={platform}
          onMpError={event => this.scMusicFailed.emit(event.detail.message)}
          onMpStateChange={event => {
            if (event.detail.status === 'playing') this.scMusicFailed.emit(undefined);
          }}
        />
      </Host>
    );
  }
}
