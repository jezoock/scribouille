import { Component, Element, Event, EventEmitter, Host, Method, Prop, State, h } from '@stencil/core';
import { fr as texts } from '../../i18n/fr';
import type { Point } from '../../plugins/host';
import type { EditorPlace } from '../../plugins/api';
import type { Filled } from '../../plugins/plugin';

/**
 * A place of the window that a plugin fills: a view, a panel, a line of the bar, a section of the settings, a panel in the text. It starts
 * the plugin, waits for it without holding the window back, and says when it does not work. It is never moved: what the plugin puts there
 * would start again.
 */
@Component({
  tag: 'sc-plugin-zone',
  styleUrl: 'sc-plugin-zone.scss',
})
export class ScPluginZone {
  private content?: HTMLElement;
  private filled?: Filled;
  private filling?: Promise<void>;
  private isGone = false;
  private busy = false;

  @Element() host!: HTMLElement;

  /** It never changes. */
  @Prop() point!: Point;
  /** What a panel in the text gets. */
  @Prop() place?: EditorPlace;

  @State() failed = false;

  /** The plugin cannot fill it, and the user was told. */
  @Event({ bubbles: false }) scZoneFailed!: EventEmitter<void>;
  /** A section of the settings has native dialogs open, or no longer has. */
  @Event({ bubbles: false }) scSettingsBusy!: EventEmitter<boolean>;

  componentDidLoad() {
    this.filling = this.fill();
  }

  disconnectedCallback() {
    this.isGone = true;
    this.setBusy(false);
    this.filled?.empty();
  }

  /** This element, or the one around it, has the keyboard: gives it to what the plugin made, now or once it is there. */
  @Method()
  async focusContent() {
    const { activeElement } = document;
    if (!this.filled || (activeElement !== this.host && activeElement !== this.host.parentElement)) return;
    if (!(await this.filled.focus()) && this.place) this.fail();
  }

  /** Once the plugin filled it, or could not. */
  @Method()
  async whenFilled() {
    await this.filling;
  }

  /** For a panel in the text: what its button does. */
  @Method()
  async toggle() {
    if (this.filled && !(await this.filled.toggle())) this.fail();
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
      const given = this.place ?? { setBusy: (busy: boolean) => !this.isGone && !this.failed && this.setBusy(busy) };
      this.filled = plugin.fill<unknown>(registration, this.content!, given);
    } catch {
      return this.fail();
    }
    await this.focusContent();
  }

  private setBusy(busy: boolean) {
    if (busy === this.busy) return;
    this.busy = busy;
    this.scSettingsBusy.emit(busy);
  }

  private fail() {
    // What does not work does not keep the settings open.
    this.setBusy(false);
    this.failed = true;
    this.scZoneFailed.emit();
  }

  render() {
    const { failed, point } = this;
    return (
      <Host>
        <div key="content" class="sc-plugin-zone__content" hidden={failed} ref={element => (this.content = element)}></div>
        {/* The message of the window goes away, and a line of the bar has no room for one. */}
        {failed && !['bar', 'editorPanels'].includes(point.kind) && (
          <p key="failed" class="sc-plugin-zone__failed">
            {texts.pluginFailed(point.plugin.manifest.name)}
          </p>
        )}
      </Host>
    );
  }
}
