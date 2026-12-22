import { Component, Host, State, h } from '@stencil/core';
import { fr as editorLabels } from 'k-meleon/labels/fr';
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

  /** The mode of the system, which applies until the user chooses one. */
  @State() systemMode: Mode = 'light';
  /** The mode the user chose with the button. */
  @State() chosenMode?: Mode;

  connectedCallback() {
    this.followSystem();
    this.systemDark.addEventListener('change', this.followSystem);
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

  private readonly toggleMode = () => {
    const previous = this.mode;
    this.chosenMode = previous === 'dark' ? 'light' : 'dark';
    document.documentElement.classList.remove(modeClass(previous));
    document.documentElement.classList.add(modeClass(this.chosenMode));
  };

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
