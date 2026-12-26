import { Component, Element, Event, EventEmitter, Host, Prop, State, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import { errorText, toBackendError } from '../../backend/errors';
import type { CustomCommand, Preferences, Provider, ProviderId, Theme } from '../../backend/generated';
import { fr } from '../../i18n/fr';
import { Dialog, openDialog } from '../dialog';
import { Programs, currentProgram, knownPrograms } from '../programs';

const texts = fr.settings;

type Section = 'theme' | 'program' | 'command';

/**
 * The settings: the theme, the program that reviews the texts, and the custom command. Each choice is applied and saved at once. One
 * that cannot be saved comes back to what is saved, and its section says why.
 */
@Component({
  tag: 'sc-settings',
  styleUrls: ['../dialog.scss', '../choices.scss', 'sc-settings.scss'],
})
export class ScSettings {
  /** What the disk has, once read. */
  private saved!: Preferences;
  /** The changes are saved one after the other: each one starts from what the disk has. */
  private saving: Promise<unknown> = Promise.resolve();
  private changes = 0;
  /** What gets the keyboard once it is there. */
  private toFocus?: string;

  @Element() host!: HTMLElement;

  @Prop() backend!: Backend;
  /** The one of the window. */
  @Prop() theme: Theme = 'system';
  /** Shows a theme in the whole window. */
  @Prop() applyTheme!: (theme: Theme) => void;

  @State() provider: ProviderId | null = null;
  @State() command: CustomCommand | null = null;
  /** The programs, once they are known. */
  @State() providers?: Provider[];
  /** What could not be done, in the section where it was asked. */
  @State() failures: Partial<Record<Section, string>> = {};
  /** The arguments of the next command, while the user types them. */
  @State() draft?: string;
  /** The native dialogs are open. */
  @State() busy = false;
  @State() announcement = '';

  @Event() scSettingsClose!: EventEmitter<void>;

  componentWillLoad() {
    this.saved = { theme: this.theme, provider: null };
    // Not waited for: the dialog is there at once.
    this.saving = this.read();
  }

  componentDidLoad() {
    void openDialog(this.host, 'input:checked');
  }

  componentDidRender() {
    const element = this.toFocus && this.host.querySelector(this.toFocus);
    if (!element) return;
    void openDialog(this.host, this.toFocus!);
    this.toFocus = undefined;
  }

  private async read() {
    try {
      const [providers, { preferences, customCommand }] = await Promise.all([this.backend.llm.providers(), this.backend.settings.read()]);
      this.saved = preferences;
      this.providers = providers;
      this.command = customCommand;
      if (!this.changes) this.show(preferences);
    } catch (reason) {
      this.fail('program', texts.programFailed, reason);
    }
  }

  private show({ theme, provider }: Preferences) {
    if (theme !== this.theme) this.applyTheme(theme);
    this.provider = provider;
  }

  private fail(section: Section, context: string, reason: unknown) {
    this.failures = { ...this.failures, [section]: `${context} ${errorText(reason)}` };
  }

  private async change(change: Partial<Preferences>, section: Section, context: string) {
    this.changes++;
    this.failures = { ...this.failures, [section]: undefined };
    this.show({ theme: this.theme, provider: this.provider, ...change });
    const write = this.saving.then(async () => {
      const { preferences } = await this.backend.settings.read();
      this.saved = preferences;
      const next = { ...preferences, ...change };
      await this.backend.settings.write(next);
      this.saved = next;
    });
    // The next one starts whatever becomes of this one.
    this.saving = write.catch(reason => this.fail(section, context, reason));
    await this.saving;
    // While others wait, what they chose stays shown.
    if (--this.changes === 0) this.show(this.saved);
  }

  private readonly chooseTheme = (event: CustomEvent<Theme>) => this.change({ theme: event.detail }, 'theme', fr.themeNotSaved);

  private async chooseProgram(provider: ProviderId) {
    this.announcement = '';
    await this.change({ provider }, 'program', fr.review.programNotSaved);
    if (!this.failures.program && this.provider === provider) this.announcement = texts.programChosen(provider);
  }

  private readonly edit = () => {
    this.draft = this.command?.arguments.join('\n') ?? '';
    this.toFocus = 'textarea';
  };

  private readonly chooseCommand = async () => {
    if (this.busy) return;
    this.busy = true;
    this.failures = { ...this.failures, command: undefined };
    this.announcement = '';
    try {
      await this.saving;
      // An empty line is not something the user sees: it is not an argument.
      const command = await this.backend.settings.chooseCommand(this.draft!.split('\n').filter(line => line.trim()));
      if (command) {
        this.command = command;
        this.draft = undefined;
        this.toFocus = '[data-action="command"]';
        this.announcement = texts.programChosen('custom');
        // Not waited for: the native dialogs are closed, and Escape has to close this one.
        this.saving = this.saving.then(() => this.read());
      }
    } catch (reason) {
      const isTooLong = toBackendError(reason).details.code === 'invalidArgument';
      this.failures = { ...this.failures, command: isTooLong ? texts.tooLong : `${errorText(reason)} ${texts.commandNotSaved}` };
    }
    this.busy = false;
  };

  private readonly close = () => this.scSettingsClose.emit();

  private renderFailure(section: Section) {
    return (
      <p key={`failure-${section}`} class="sc-dialog__error" role="alert">
        {this.failures[section]}
      </p>
    );
  }

  private renderPrograms() {
    const { providers, provider } = this;
    if (!providers) return !this.failures.program && <p class="sc-settings__note">{fr.review.looking}</p>;
    const isKnown = knownPrograms(providers).some(({ available }) => available);
    const isGone = provider && !currentProgram(providers, provider);
    return [
      isGone && <p key="gone">{fr.review.programGone(fr.review.programs[provider])}</p>,
      !isKnown && <p key="none">{fr.review.noProgram}</p>,
      <Programs providers={providers} chosen={provider} onChoose={id => this.chooseProgram(id)} />,
    ];
  }

  private renderCommand() {
    const { command, providers, draft } = this;
    const isGone = command && providers?.some(({ id, available }) => id === 'custom' && !available);
    return [
      command ? (
        <dl key="command" class="sc-settings__command">
          <dt>{texts.program}</dt>
          <dd>
            <code>{command.program}</code>
          </dd>
          <dt>{texts.arguments}</dt>
          {command.arguments.map(argument => (
            <dd>
              <code>{argument}</code>
            </dd>
          ))}
          {!command.arguments.length && <dd>{texts.noArgument}</dd>}
        </dl>
      ) : (
        draft === undefined && (
          <p key="hint" class="sc-settings__note">
            {texts.commandHint}
          </p>
        )
      ),
      isGone && <p key="gone">{texts.commandGone}</p>,
      draft === undefined ? (
        <ds-trigger key="edit" type="button" mods="stl-3" data-action="command" onClick={this.edit}>
          {command ? texts.replaceCommand : texts.addCommand}
        </ds-trigger>
      ) : (
        <div key="form" class="sc-settings__form">
          <p>{texts.commandGives}</p>
          <label htmlFor="sc-settings-arguments">{texts.argumentsField}</label>
          <textarea
            id="sc-settings-arguments"
            rows={3}
            spellcheck={false}
            autocapitalize="off"
            aria-describedby="sc-settings-arguments-hint"
            value={draft}
            onInput={(event: Event) => (this.draft = (event.target as HTMLTextAreaElement).value)}
          ></textarea>
          <p id="sc-settings-arguments-hint" class="sc-settings__note">
            {texts.argumentsHint} {texts.noPassword}
          </p>
          <ds-trigger type="button" mods="stl-2" data-action="program" onClick={this.chooseCommand}>
            {texts.chooseProgram}
          </ds-trigger>
        </div>
      ),
    ];
  }

  render() {
    return (
      <Host>
        <Dialog id="sc-settings-title" title={texts.title} busy={this.busy} onClose={this.close}>
          <section class="sc-settings__section">
            <h3>{fr.theme}</h3>
            <sc-theme value={this.theme} onScThemeChange={this.chooseTheme} />
            {this.renderFailure('theme')}
          </section>
          <section class="sc-settings__section">
            <h3>{fr.review.programTitle}</h3>
            {this.renderPrograms()}
            {this.renderFailure('program')}
          </section>
          <section class="sc-settings__section">
            <h3>{texts.command}</h3>
            {this.renderCommand()}
            {this.renderFailure('command')}
          </section>
          <div class="sc-dialog__buttons">
            <ds-trigger type="button" mods="stl-2" data-answer="cancel" onClick={() => !this.busy && this.close()}>
              {fr.close}
            </ds-trigger>
          </div>
          <p class="ds-visually-hidden" role="status">
            {this.announcement}
          </p>
        </Dialog>
      </Host>
    );
  }
}
