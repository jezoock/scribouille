import { Component, Element, Event, EventEmitter, Host, Method, Prop, State, h } from '@stencil/core';
import type { Project } from '../../backend/generated';
import { fr as texts } from '../../i18n/fr';
import type { PanelPlace, SettingsDialog, WelcomeScreen } from '../../plugins/api';
import type { Point } from '../../plugins/host';
import type { Filled } from '../../plugins/plugin';

/**
 * A place of the window that a plugin fills: a view, a panel, a line of the bar, a section of the settings, an action of the welcome screen. It starts the plugin, waits for
 * it without holding the window back, and says when it does not work. It is never moved: what the plugin puts there would start again.
 */
@Component({
  tag: 'sc-plugin-zone',
  styleUrl: 'sc-plugin-zone.scss',
})
export class ScPluginZone {
  private content?: HTMLElement;
  private filled?: Filled;
  private isGone = false;

  @Element() host!: HTMLElement;

  /** It never changes. */
  @Prop() point!: Point;

  @State() failed = false;

  /** The plugin cannot fill it, and the user was told. */
  @Event({ bubbles: false }) scZoneFailed!: EventEmitter<void>;
  /** A section of the settings has native dialogs open, or no longer has. */
  @Event({ bubbles: false }) scSettingsBusy!: EventEmitter<boolean>;
  /** Something in a panel waits for the user: the sentence that says it. Undefined: nothing does. */
  @Event({ bubbles: false }) scPanelWaiting!: EventEmitter<string | undefined>;
  /** An action of the welcome screen has a project to open. */
  @Event({ bubbles: false }) scActionProject!: EventEmitter<Project>;
  /** It is over, without a project. */
  @Event({ bubbles: false }) scActionClose!: EventEmitter<void>;

  componentDidLoad() {
    void this.fill();
  }

  disconnectedCallback() {
    this.isGone = true;
    this.filled?.empty();
  }

  /** The element around it has the keyboard: gives it to what the plugin made, now or once it is there. */
  @Method()
  async focusContent() {
    if (document.activeElement === this.host.parentElement) this.filled?.focus();
  }

  /** False: something could not be saved, and the user knows it. */
  @Method()
  async save() {
    return this.filled?.save() ?? true;
  }

  private async fill() {
    const { plugin, kind, id } = this.point;
    try {
      const registration = await plugin.use(kind, id);
      if (this.isGone) return;
      // Each kind has a part of it: see `api.ts`.
      this.filled = plugin.fill<SettingsDialog & PanelPlace & WelcomeScreen>(registration, this.content!, {
        setBusy: busy => this.scSettingsBusy.emit(busy),
        setWaiting: sentence => this.scPanelWaiting.emit(sentence),
        openProject: project => this.scActionProject.emit(project),
        close: () => this.scActionClose.emit(),
      });
    } catch {
      this.failed = true;
      this.scZoneFailed.emit();
      return;
    }
    await this.focusContent();
  }

  render() {
    const { failed, point } = this;
    return (
      <Host>
        <div key="content" class="sc-plugin-zone__content" hidden={failed} ref={element => (this.content = element)}></div>
        {/* The message of the window goes away, and a line of the bar has no room for one. */}
        {failed && point.kind !== 'bar' && (
          <p key="failed" class="sc-plugin-zone__failed">
            {texts.pluginFailed(point.plugin.manifest.name)}
          </p>
        )}
      </Host>
    );
  }
}
