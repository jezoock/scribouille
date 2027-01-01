import { Component, Element, Event, EventEmitter, Host, Listen, Prop, State, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import type { Preferences, Project } from '../../backend/generated';
import { fr } from '../../i18n/fr';
import type { PluginHost, Point } from '../../plugins/host';
import { Dialog, openDialog } from '../dialog';
import type { ChangePlugins } from '../sc-settings-plugins/change';
import { SavedPreferences } from './saved-preferences';
import { Shortcuts } from './shortcuts';
import { settingsTabs, type SettingsTab } from './tabs';

const texts = fr.settings;

/** Under this width, the tabs are above the panel. The same as in sc-settings.scss. */
const narrowBelow = 640;

/**
 * The settings: a dialog with a tab for each part of the application, which are components of their own. Each choice is applied and saved at
 * once. A panel is made when its tab is first shown, then kept: what is typed there is still there.
 */
@Component({
  tag: 'sc-settings',
  styleUrls: ['../dialog.scss', 'sc-settings.scss'],
})
export class ScSettings {
  private saved!: SavedPreferences;
  private readonly seen = new Set<string>();
  /** The sections of the plugins, by their tab. */
  private sections = new Map<string, Point<'settings'>>();

  @Element() host!: HTMLElement;

  @Prop() backend!: Backend;
  /** The open one, if any. */
  @Prop() project?: Project;
  /** Those the window shows. */
  @Prop() preferences!: Preferences;
  /** Shows others in the whole window. */
  @Prop() apply!: (preferences: Preferences) => void;
  @Prop() changePlugins!: ChangePlugins;
  /** Those that run, if any. */
  @Prop() plugins?: PluginHost;
  /** The tab that is shown: a section of the application, or the key of one of a plugin. */
  @Prop({ mutable: true }) tab: SettingsTab | string = 'appearance';

  /** Native dialogs are open over this one. */
  @State() busy = false;
  @State() viewport = window.innerWidth;

  @Event() scSettingsClose!: EventEmitter<void>;
  /** The user goes to another tab. */
  @Event() scSettingsTab!: EventEmitter<string>;
  /** The project was linked to a repository. */
  @Event() scProjectLinked!: EventEmitter<void>;

  componentWillLoad() {
    this.saved = new SavedPreferences(this.backend.settings, this.preferences, preferences => this.apply(preferences));
    this.sections = new Map(this.plugins?.points('settings').map(point => [point.key, point]));
  }

  private get tabs(): string[] {
    return [...settingsTabs, ...this.sections.keys()];
  }

  componentDidLoad() {
    void openDialog(this.host, '[role="tab"][aria-selected="true"]');
  }

  @Listen('resize', { target: 'window' })
  onResize() {
    this.viewport = window.innerWidth;
  }

  private readonly close = () => {
    if (!this.busy) this.scSettingsClose.emit();
  };

  private show(tab: string) {
    if (tab === this.tab) return;
    this.tab = tab;
    this.scSettingsTab.emit(tab);
  }

  /** The arrows of both directions: the tabs are in a column or in a row. */
  private readonly onTabKey = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const { tabs } = this;
    const { length } = tabs;
    const index = tabs.indexOf(this.tab);
    const next = { ArrowDown: index + 1, ArrowRight: index + 1, ArrowUp: index - 1, ArrowLeft: index - 1, Home: 0, End: length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const tab = tabs[(next + length) % length];
    this.show(tab);
    this.host.querySelector<HTMLElement>(`#sc-settings-tab-${tab}`)?.focus();
  };

  private renderPanel(tab: string) {
    const section = this.sections.get(tab);
    if (section) return <sc-plugin-zone point={section} onScSettingsBusy={(event: CustomEvent<boolean>) => (this.busy = event.detail)} />;
    switch (tab as SettingsTab) {
      case 'appearance':
        return <sc-settings-appearance saved={this.saved} preferences={this.preferences} />;
      case 'ai':
        return (
          <sc-settings-ai
            backend={this.backend}
            saved={this.saved}
            provider={this.preferences.provider}
            onScSettingsBusy={(event: CustomEvent<boolean>) => (this.busy = event.detail)}
          />
        );
      case 'data':
        return <sc-settings-data backend={this.backend} project={this.project} shown={this.tab === tab} onScLinked={() => this.scProjectLinked.emit()} />;
      case 'plugins':
        return <sc-settings-plugins backend={this.backend} change={this.changePlugins} onScSettingsBusy={(event: CustomEvent<boolean>) => (this.busy = event.detail)} />;
      case 'shortcuts':
        return <Shortcuts plugins={this.plugins} />;
    }
  }

  render() {
    const { tab: current, seen } = this;
    seen.add(current);
    return (
      <Host>
        <Dialog id="sc-settings-title" title={texts.title} busy={this.busy} onClose={this.close}>
          <button type="button" class="sc-icon-button sc-settings__close" data-answer="cancel" aria-label={texts.close} title={texts.close} onClick={this.close}>
            <ds-icon type="cancel"></ds-icon>
          </button>
          <div
            class="sc-settings__tabs"
            role="tablist"
            aria-labelledby="sc-settings-title"
            aria-orientation={this.viewport < narrowBelow ? 'horizontal' : 'vertical'}
            onKeyDown={this.onTabKey}
          >
            {this.tabs.map(tab => (
              <button
                key={tab}
                type="button"
                role="tab"
                id={`sc-settings-tab-${tab}`}
                aria-controls={`sc-settings-panel-${tab}`}
                aria-selected={String(tab === current)}
                tabindex={tab === current ? 0 : -1}
                onClick={() => this.show(tab)}
              >
                {this.sections.get(tab)?.label ?? texts.tabs[tab as SettingsTab]}
              </button>
            ))}
          </div>
          {this.tabs.map(tab => (
            <div
              key={tab}
              class="sc-settings__panel"
              role="tabpanel"
              id={`sc-settings-panel-${tab}`}
              aria-labelledby={`sc-settings-tab-${tab}`}
              tabindex="0"
              hidden={tab !== current}
            >
              {seen.has(tab) && this.renderPanel(tab)}
            </div>
          ))}
        </Dialog>
      </Host>
    );
  }
}
