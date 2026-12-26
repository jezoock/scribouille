import { Component, Element, Event, EventEmitter, Host, Prop, State, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import { errorText, toBackendError } from '../../backend/errors';
import type { CustomCommand, Provider, ProviderId } from '../../backend/generated';
import { fr } from '../../i18n/fr';
import { Programs, currentProgram, knownPrograms } from '../programs';
import { Failure } from '../sc-settings/failure';
import type { SavedPreferences } from '../sc-settings/saved-preferences';

const texts = fr.settings;

type Section = 'program' | 'command';

/** The settings of the review: the program that does it, and the custom command. */
@Component({
  tag: 'sc-settings-ai',
  styleUrls: ['../choices.scss', 'sc-settings-ai.scss'],
})
export class ScSettingsAi {
  /** One at a time: the last answer is the last one asked for. */
  private reading: Promise<void> = Promise.resolve();
  /** What gets the keyboard once it is there. */
  private toFocus?: string;

  @Element() host!: HTMLElement;

  @Prop() backend!: Backend;
  @Prop() saved!: SavedPreferences;
  /** The one the user chose. */
  @Prop() provider: ProviderId | null = null;

  @State() command: CustomCommand | null = null;
  /** The programs, once they are known. */
  @State() providers?: Provider[];
  @State() failures: Partial<Record<Section, string>> = {};
  /** The arguments of the next command, while the user types them. */
  @State() draft?: string;
  /** The native dialogs are open. */
  @State() busy = false;
  @State() announcement = '';

  /** The native dialogs are open, or no longer are: the settings stay there meanwhile. */
  @Event({ bubbles: false }) scSettingsBusy!: EventEmitter<boolean>;

  componentWillLoad() {
    // Not waited for: the section is there at once.
    void this.read();
  }

  componentDidRender() {
    const element = this.toFocus && this.host.querySelector<HTMLElement>(this.toFocus);
    if (!element) return;
    this.toFocus = undefined;
    element.focus();
  }

  private setBusy(busy: boolean) {
    this.busy = busy;
    this.scSettingsBusy.emit(busy);
  }

  private read() {
    this.reading = this.reading.then(async () => {
      try {
        const [providers, { customCommand }] = await Promise.all([this.backend.llm.providers(), this.saved.read()]);
        this.providers = providers;
        this.command = customCommand;
      } catch (reason) {
        this.fail('program', texts.programFailed, reason);
      }
    });
    return this.reading;
  }

  private fail(section: Section, context: string, reason: unknown) {
    this.failures = { ...this.failures, [section]: `${context} ${errorText(reason)}` };
  }

  private async choose(provider: ProviderId) {
    this.announcement = '';
    this.failures = { ...this.failures, program: undefined };
    try {
      await this.saved.change({ provider });
      if (this.saved.shown.provider === provider) this.announcement = texts.programChosen(provider);
    } catch (reason) {
      this.fail('program', fr.review.programNotSaved, reason);
    }
  }

  private readonly edit = () => {
    this.draft = this.command?.arguments.join('\n') ?? '';
    this.toFocus = 'textarea';
  };

  private readonly chooseCommand = async () => {
    if (this.busy) return;
    this.setBusy(true);
    this.failures = { ...this.failures, command: undefined };
    this.announcement = '';
    try {
      await this.saved.settled();
      // An empty line is not something the user sees: it is not an argument.
      const command = await this.backend.settings.chooseCommand(this.draft!.split('\n').filter(line => line.trim()));
      if (command) {
        this.command = command;
        this.draft = undefined;
        this.toFocus = '[data-action="command"]';
        this.announcement = texts.programChosen('custom');
        // Not waited for: the native dialogs are closed, and Escape has to close this one.
        void this.read();
      }
    } catch (reason) {
      const isTooLong = toBackendError(reason).details.code === 'invalidArgument';
      this.failures = { ...this.failures, command: isTooLong ? texts.tooLong : `${errorText(reason)} ${texts.commandNotSaved}` };
    }
    this.setBusy(false);
  };

  private renderPrograms() {
    const { providers, provider } = this;
    if (!providers) return !this.failures.program && <p class="sc-settings__note">{fr.review.looking}</p>;
    const isKnown = knownPrograms(providers).some(({ available }) => available);
    const isGone = provider && !currentProgram(providers, provider);
    return [
      isGone && <p key="gone">{fr.review.programGone(fr.review.programs[provider])}</p>,
      !isKnown && <p key="none">{fr.review.noProgram}</p>,
      <Programs providers={providers} chosen={provider} onChoose={id => this.choose(id)} />,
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
        <section class="sc-settings__section">
          <h3>{fr.review.programTitle}</h3>
          {this.renderPrograms()}
          <Failure name="program" text={this.failures.program} />
        </section>
        <section class="sc-settings__section">
          <h3>{texts.command}</h3>
          {this.renderCommand()}
          <Failure name="command" text={this.failures.command} />
        </section>
        <p class="ds-visually-hidden" role="status">
          {this.announcement}
        </p>
      </Host>
    );
  }
}
