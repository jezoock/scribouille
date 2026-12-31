import { Component, Event, Host, Listen, Method, h, type EventEmitter } from '@stencil/core';
import { createTauriPluginBridge } from 'mplay3r';

/** The native dialogs, the files and the saved state of the player. In a browser, it gives the player of a web page. */
const platform = createTauriPluginBridge();

/** The player, for the whole life of the window. The line of the bar and the settings find it by its id. */
@Component({
  tag: 'music-panel',
  styleUrl: 'music-panel.scss',
})
export class MusicPanel {
  private loaded!: () => void;
  private readonly loading = new Promise<void>(resolve => (this.loaded = resolve));

  /** A track cannot be played, with what the player says of it; undefined once one plays again. */
  @Event() musicFailed!: EventEmitter<string | undefined>;
  /** The user asks for the settings of the player: those of the application have them. */
  @Event() musicSettings!: EventEmitter<void>;

  /** Stencil says so once the player, which it contains, has read its state and looked for its files. */
  componentDidLoad() {
    this.loaded();
  }

  @Method()
  async ready() {
    await this.loading;
  }

  /** On the way down, before the button of the player opens its own window. */
  @Listen('click', { capture: true })
  onClick(event: MouseEvent) {
    const trigger = (event.target as Element).closest<HTMLDsTriggerElement>('ds-trigger');
    if (trigger?.action !== 'toggleSettings') return;
    event.stopPropagation();
    this.musicSettings.emit();
  }

  render() {
    return (
      <Host>
        <mplay3r-app
          id="music-player"
          palette="inherit"
          allowPlugins={false}
          platform={platform}
          onMpError={event => this.musicFailed.emit(event.detail.message)}
          onMpStateChange={event => {
            if (event.detail.status === 'playing') this.musicFailed.emit(undefined);
          }}
        />
      </Host>
    );
  }
}
