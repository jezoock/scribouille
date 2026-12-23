import { Component, Host, Prop, State, h } from '@stencil/core';
import { fr as editorLabels } from 'k-meleon/labels/fr';
import type { Backend } from '../../backend/backend';
import { loadBackend } from '../../backend/load';
import { fr as texts } from '../../i18n/fr';

type Mode = 'light' | 'dark';

/** The class that forces a mode on the root element. The one of k-meleon, so that the editor and the application agree. */
const modeClass = (mode: Mode) => `km-theme-${mode}`;

/** The application. For now, the proof that the libraries, the theme and the desktop shell work together. */
@Component({
  tag: 'sc-app',
  styleUrl: 'sc-app.scss',
})
export class ScApp {
  private readonly systemDark = window.matchMedia('(prefers-color-scheme: dark)');

  /**
   * What gives access to the files, the settings and the LLMs. By default, the one of the page (`loadBackend`); a test gives its own.
   * A component that needs it gets it from its parent in the same property.
   */
  @Prop({ mutable: true }) backend?: Backend;

  /** The mode of the system, which applies until the user chooses one. */
  @State() systemMode: Mode = 'light';
  /** The mode the user chose with the button. */
  @State() chosenMode?: Mode;

  connectedCallback() {
    this.followSystem();
    this.systemDark.addEventListener('change', this.followSystem);
  }

  async componentWillLoad() {
    this.backend ??= await loadBackend();
    try {
      const { theme } = (await this.backend.settings.read()).preferences;
      if (theme !== 'system') this.chooseMode(theme);
    } catch {
      // The mode of the system is a good default: nothing to tell the user.
    }
  }

  disconnectedCallback() {
    this.systemDark.removeEventListener('change', this.followSystem);
  }

  private get mode(): Mode {
    return this.chosenMode ?? this.systemMode;
  }

  private readonly followSystem = () => {
    this.systemMode = this.systemDark.matches ? 'dark' : 'light';
  };

  private chooseMode(mode: Mode) {
    this.chosenMode = mode;
    document.documentElement.classList.remove(modeClass('light'), modeClass('dark'));
    document.documentElement.classList.add(modeClass(mode));
  }

  private readonly toggleMode = () => this.chooseMode(this.mode === 'dark' ? 'light' : 'dark');

  render() {
    return (
      <Host>
        <header class="sc-app__header">
          <h1 class="sc-app__name">{texts.appName}</h1>
          <ds-trigger type="button" mods="sm,stl-2" onClick={this.toggleMode}>
            {this.mode === 'dark' ? texts.themeToLight : texts.themeToDark}
          </ds-trigger>
        </header>
        <main class="sc-app__page">
          <km-editor type="markdown" toolbar label={texts.editorLabel} labels={editorLabels} value={texts.sampleText}></km-editor>
        </main>
      </Host>
    );
  }
}
