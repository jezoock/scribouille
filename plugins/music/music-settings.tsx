import { Component, Element, Host, State, h } from '@stencil/core';
import type { PlayerSnapshot } from 'mplay3r';
import { version } from 'mplay3r/package.json';
import { Segments } from '../../src/components/segments';
import { fr as texts } from './fr';

/**
 * The settings of the player, which is the one of the panel: it applies them, says when they change, and saves them itself. The
 * equalizer is its own component.
 */
@Component({
  tag: 'music-settings',
  styleUrls: ['../../src/components/segments.scss', 'music-settings.scss'],
})
export class MusicSettings {
  private player?: HTMLMplay3rAppElement;
  private isGone = false;

  @Element() host!: HTMLElement;

  /** What the player has, once it is there. */
  @State() sound?: PlayerSnapshot;

  connectedCallback() {
    void this.follow();
  }

  disconnectedCallback() {
    this.isGone = true;
    this.player?.removeEventListener('mpStateChange', this.onChange);
  }

  componentDidRender() {
    // They follow the user by themselves, but not a value that the player gives.
    this.host.querySelectorAll('ds-range').forEach(range => void range.refresh?.());
  }

  private async follow() {
    // The player comes after the window, and may still be reading its files.
    await document.querySelector('music-panel')?.ready();
    const player = document.querySelector<HTMLMplay3rAppElement>('#music-player');
    if (!player || this.isGone) return;
    this.player = player;
    player.addEventListener('mpStateChange', this.onChange);
    this.sound = await player.getState();
  }

  private readonly onChange = (event: Event) => (this.sound = (event as CustomEvent<PlayerSnapshot>).detail);

  private async showTime(remaining: boolean) {
    if (remaining === this.sound!.showRemaining) return;
    await this.player!.toggleTimeDisplay();
    // The only change that the player does not tell.
    this.sound = await this.player!.getState();
  }

  private renderRange(id: string, title: string, [min, max, step]: [number, number, number], value: number, text: (value: number) => string, set: (value: number) => void) {
    return (
      <section class="sc-settings__section">
        <div class="music-settings__title">
          <h3>
            <label htmlFor={id}>{title}</label>
          </h3>
          <span aria-hidden="true">{text(value)}</span>
        </div>
        <ds-range formatter={({ value }) => text(value)}>
          <input id={id} type="range" min={min} max={max} step={step} value={String(value)} onInput={(event: Event) => set(Number((event.target as HTMLInputElement).value))} />
        </ds-range>
      </section>
    );
  }

  render() {
    const { player, sound } = this;
    if (!player || !sound) {
      return (
        <Host>
          <p class="sc-settings__note">{texts.waiting}</p>
        </Host>
      );
    }
    return (
      <Host>
        {this.renderRange('music-settings-volume', texts.volume, [0, 100, 1], sound.muted ? 0 : Math.round(sound.volume * 100), texts.percent, value =>
          player.setVolume(value / 100),
        )}
        {this.renderRange('music-settings-speed', texts.speed, [0.5, 2, 0.05], sound.playbackRate ?? 1, texts.times, value => player.setPlaybackRate(value))}
        <section class="sc-settings__section">
          <h3>{texts.time}</h3>
          <Segments
            name="music-settings-time"
            label={texts.time}
            value={sound.showRemaining ? 'remaining' : 'elapsed'}
            options={[
              { value: 'elapsed', label: texts.elapsed },
              { value: 'remaining', label: texts.remaining },
            ]}
            onChoose={value => this.showTime(value === 'remaining')}
          />
        </section>
        {/* The classes of the player: its styles are for what is in it. */}
        <section class="sc-settings__section mp-app --inherit" lang="en">
          <mp-equalizer
            playerTarget="#music-player"
            equalizer={sound.equalizer}
            onMpEqToggle={event => void player.setEqualizerEnabled(event.detail)}
            onMpPreampChange={event => void player.setPreamp(event.detail)}
            onMpBandChange={event => void player.setEqBand(event.detail.index, event.detail.gain)}
            onMpPresetChange={event => void player.applyEqPreset(event.detail)}
          />
        </section>
        <p class="sc-settings__note">{texts.mediaKeys}</p>
        <p class="sc-settings__note">{texts.about(version)}</p>
      </Host>
    );
  }
}
