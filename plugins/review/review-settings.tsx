import { Component, Element, Host, Prop, State, h } from '@stencil/core';
import type { CustomCommand, Provider, ProviderId } from '../../src/backend/generated';
import { Failure } from '../../src/components/sc-settings/failure';
import type { PluginApi, SettingsDialog } from '../../src/plugins/api';
import { errorOf, fr, programError } from './fr';
import { Programs, currentProgram, knownPrograms } from './programs';

const texts = fr.settings;

type Section = 'program' | 'command';

/** The settings of the review: the program that does it, the custom command, and the online services. */
@Component({
  tag: 'review-settings',
  styleUrls: ['choices.scss', 'review-settings.scss'],
})
export class ReviewSettings {
  /** One at a time: the last answer is the last one asked for. */
  private last: Promise<unknown> = Promise.resolve();
  /** The choices that are not saved yet: what is on the disk is not what is shown. */
  private changes = 0;
  /** What gets the keyboard once it is there. */
  private toFocus?: string;

  @Element() host!: HTMLElement;

  @Prop() api!: PluginApi;
  @Prop() dialog!: SettingsDialog;

  /** The one the user chose. */
  @State() provider: ProviderId | null = null;
  @State() command: CustomCommand | null = null;
  /** The programs, once they are known. */
  @State() providers?: Provider[];
  @State() failures: Partial<Record<Section, string>> = {};
  /** The arguments of the next command, while the user types them. */
  @State() draft?: string;
  /** The native dialogs are open. */
  @State() busy = false;
  @State() announcement = '';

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
    // The settings stay there meanwhile.
    this.dialog.setBusy(busy);
  }

  private get llm() {
    return this.api.native.llm!;
  }

  private queue<Result>(task: () => Promise<Result>) {
    const result = this.last.then(task);
    this.last = result.catch(() => undefined);
    return result;
  }

  private async read() {
    try {
      const [providers, { provider, customCommand }] = await this.queue(() => Promise.all([this.llm.providers(), this.llm.choice()]));
      if (!this.changes) this.provider = provider;
      this.providers = providers;
      this.command = customCommand;
    } catch (reason) {
      this.fail('program', texts.programFailed, reason);
    }
  }

  private errorText(reason: unknown) {
    return programError(reason) ?? this.api.errorText(reason);
  }

  private fail(section: Section, context: string, reason: unknown) {
    this.failures = { ...this.failures, [section]: `${context} ${this.errorText(reason)}` };
  }

  private async choose(provider: ProviderId) {
    this.announcement = '';
    this.failures = { ...this.failures, program: undefined };
    const before = this.provider;
    this.provider = provider;
    this.changes++;
    try {
      await this.queue(() => this.llm.choose(provider));
      if (this.provider === provider) this.announcement = texts.programChosen(provider);
    } catch (reason) {
      if (this.provider === provider) this.provider = before;
      this.fail('program', fr.programNotSaved, reason);
    }
    this.changes--;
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
      // An empty line is not something the user sees: it is not an argument.
      const args = this.draft!.split('\n').filter(line => line.trim());
      const command = await this.queue(() => this.llm.chooseCommand(args));
      if (command) {
        this.command = command;
        this.provider = 'custom';
        this.draft = undefined;
        this.toFocus = '[data-action="command"]';
        this.announcement = texts.programChosen('custom');
        // Not waited for: the native dialogs are closed, and Escape has to close this one.
        void this.read();
      }
    } catch (reason) {
      const isTooLong = errorOf(reason)?.code === 'invalidArgument';
      this.failures = { ...this.failures, command: isTooLong ? texts.tooLong : `${this.errorText(reason)} ${texts.commandNotSaved}` };
    }
    this.setBusy(false);
  };

  private renderPrograms() {
    const { providers, provider } = this;
    if (!providers) return !this.failures.program && <p class="sc-settings__note">{fr.looking}</p>;
    const isKnown = knownPrograms(providers).some(({ available }) => available);
    const isGone = provider && !currentProgram(providers, provider);
    return [
      isGone && <p key="gone">{fr.programGone(provider)}</p>,
      !isKnown && <p key="none">{fr.noProgram}</p>,
      <Programs providers={providers} chosen={provider} onChoose={id => this.choose(id)} />,
    ];
  }

  private renderCommand() {
    const { command, providers, draft } = this;
    const isGone = command && providers?.some(({ id, available }) => id === 'custom' && !available);
    return [
      command ? (
        <dl key="command" class="review-settings__command">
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
        <div key="form" class="review-settings__form">
          <p>{texts.commandGives}</p>
          <label htmlFor="review-settings-arguments">{texts.argumentsField}</label>
          <textarea
            id="review-settings-arguments"
            rows={3}
            spellcheck={false}
            autocapitalize="off"
            aria-describedby="review-settings-arguments-hint"
            value={draft}
            onInput={(event: Event) => (this.draft = (event.target as HTMLTextAreaElement).value)}
          ></textarea>
          <p id="review-settings-arguments-hint" class="sc-settings__note">
            {texts.argumentsHint} {texts.noPassword}
          </p>
          <ds-trigger type="button" mods="stl-2" data-action="program" onClick={this.chooseCommand}>
            {texts.chooseProgram}
          </ds-trigger>
        </div>
      ),
    ];
  }

  private renderServices() {
    const services = this.providers?.filter(({ service }) => service) ?? [];
    if (!services.some(({ service }) => service!.supported)) return <p class="sc-settings__note">{fr.services.unsupported}</p>;
    return [
      <p key="intro">{fr.services.intro}</p>,
      services.map(provider => (
        <review-service key={provider.id} api={this.api} dialog={this.dialog} provider={provider} onReviewServiceChange={() => this.read()}></review-service>
      )),
    ];
  }

  render() {
    return (
      <Host>
        <section class="sc-settings__section">
          <h3>{fr.programTitle}</h3>
          {this.renderPrograms()}
          <Failure name="program" text={this.failures.program} />
        </section>
        <section class="sc-settings__section">
          <h3>{texts.command}</h3>
          {this.renderCommand()}
          <Failure name="command" text={this.failures.command} />
        </section>
        {this.providers && (
          <section class="sc-settings__section">
            <h3>{fr.services.title}</h3>
            {this.renderServices()}
          </section>
        )}
        <p class="ds-visually-hidden" role="status">
          {this.announcement}
        </p>
      </Host>
    );
  }
}
