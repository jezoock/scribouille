import { Component, Element, Event, EventEmitter, Host, Prop, State, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import { errorText, toBackendError } from '../../backend/errors';
import type { AvailablePlugin, Plugin, PluginNeed, PluginRefusal } from '../../backend/generated';
import { fr } from '../../i18n/fr';
import { isNewer } from '../../versions';
import { Dialog, openDialog } from '../dialog';
import { Failure } from '../sc-settings/failure';
import { takeNews, type ChangePlugins } from './change';

const texts = fr.settings.plugins;

/** Those that a new download mends. */
const mendable: PluginRefusal['code'][] = ['missing', 'signature', 'file', 'manifest'];

/** What a change needs: where it is told that it fails, what it says meanwhile and once it is done. */
interface Change {
  at: string;
  progress: string;
  news: string;
  run: () => Promise<unknown>;
}

interface Question {
  title: string;
  text: string;
  answer: string;
  change: Change;
}

const nameOf = ({ id, name }: Plugin) => name ?? id;

const manifestOf = ({ state }: Plugin) => (state.kind === 'refused' ? undefined : state.manifest);

/** The settings of the plugins: those that are installed, and the catalogue, which is only asked for when the user wants it. */
@Component({
  tag: 'sc-settings-plugins',
  styleUrl: 'sc-settings-plugins.scss',
})
export class ScSettingsPlugins {
  @Element() host!: HTMLElement;

  @Prop() backend!: Backend;
  @Prop() change!: ChangePlugins;

  @State() installed?: Plugin[];
  /** The catalogue, once the user opened it. */
  @State() available?: AvailablePlugin[];
  @State() isOpening = false;
  /** The change in progress. When it succeeds, it ends with the page. */
  @State() working?: Change;
  @State() question?: Question;
  @State() failure?: { at: string; text: string };
  @State() news?: string;
  @State() announcement = '';

  /** The settings stay there during a change. */
  @Event({ bubbles: false }) scSettingsBusy!: EventEmitter<boolean>;

  componentWillLoad() {
    // Not waited for: the section is there at once.
    void this.read();
    const news = takeNews();
    // Once the dialog is open: what a live region has from the start is not read out.
    if (news) setTimeout(() => (this.news = news), 100);
  }

  componentDidRender() {
    if (this.question && !this.host.querySelector('dialog')?.open) void openDialog(this.host, '[data-answer="cancel"]');
  }

  private async read() {
    try {
      this.installed = await this.backend.plugins.list();
    } catch (reason) {
      this.failure = { at: 'installed', text: `${texts.unread} ${errorText(reason)}` };
    }
  }

  private readonly openCatalogue = async () => {
    if (this.isOpening || this.working) return;
    this.isOpening = true;
    this.failure = undefined;
    this.announcement = texts.opening;
    try {
      this.available = await this.backend.plugins.catalogue();
      this.announcement = this.available.length ? texts.opened(this.available.length) : '';
    } catch (reason) {
      this.failure = { at: 'catalogue', text: `${texts.unopened} ${errorText(reason)}` };
      this.announcement = '';
    }
    this.isOpening = false;
  };

  private async start(change: Change) {
    if (this.working) return;
    this.working = change;
    this.failure = this.news = undefined;
    this.announcement = change.progress;
    this.scSettingsBusy.emit(true);
    let failure: string;
    try {
      // The page is about to load again: nothing else can be done here.
      if (await this.change(change.run, change.news)) return;
      failure = texts.unsaved;
    } catch (reason) {
      failure = toBackendError(reason).details.code === 'llmBusy' ? texts.llmBusy : errorText(reason);
    }
    this.failure = { at: change.at, text: `${failure} ${texts.notChanged}` };
    this.announcement = '';
    this.working = undefined;
    this.scSettingsBusy.emit(false);
  }

  private readonly answer = (accepted: boolean) => {
    const { question } = this;
    // It gives the keyboard back to the button that asked.
    this.host.querySelector('dialog')?.close?.();
    this.question = undefined;
    if (accepted && question) void this.start(question.change);
  };

  private turn(plugin: Plugin, on: boolean) {
    const name = nameOf(plugin);
    void this.start({
      at: `installed-${plugin.id}`,
      progress: texts.turning(name, on),
      news: texts.wasTurned(name, on),
      run: () => this.backend.plugins.switch(plugin.id, on),
    });
  }

  private askToRemove(plugin: Plugin) {
    if (this.working) return;
    const name = nameOf(plugin);
    this.question = {
      title: texts.removeTitle(name),
      text: texts.removeKeeps,
      answer: texts.remove,
      change: { at: `installed-${plugin.id}`, progress: texts.removing(name), news: texts.wasRemoved(name), run: () => this.backend.plugins.remove(plugin.id) },
    };
  }

  private install({ id, version, name, needs }: AvailablePlugin, before?: Plugin) {
    if (this.working) return;
    const change = { at: `catalogue-${id}`, progress: texts.installing(name), news: texts.wasInstalled(name, version), run: () => this.backend.plugins.install(id, version) };
    const known = before && (manifestOf(before)?.needs ?? []);
    const more = known ? needs.filter(need => !known.includes(need)) : [];
    if (more.length) this.question = { title: texts.updateTitle(name), text: texts.updateAsks(more), answer: texts.update, change };
    else void this.start(change);
  }

  private get isLocked() {
    return this.working || this.isOpening ? 'true' : undefined;
  }

  private renderFailure(at: string) {
    return <Failure name={at} text={this.failure?.at === at ? this.failure.text : undefined} />;
  }

  private renderNeeds(needs: PluginNeed[] = []) {
    return needs.length > 0 && <p class="sc-settings__note">{texts.can(needs)}</p>;
  }

  private renderInstalled(plugin: Plugin) {
    const { id, version, state } = plugin;
    const name = nameOf(plugin);
    const manifest = manifestOf(plugin);
    return (
      <li key={id} class="sc-settings-plugins__plugin" data-plugin={id}>
        <h4>
          {name} <small>{texts.version(version)}</small>
        </h4>
        {manifest && <p>{manifest.description}</p>}
        {this.renderNeeds(manifest?.needs)}
        {state.kind === 'refused' && <p class="sc-dialog__error">{texts.refused(state.reason)}</p>}
        <div class="sc-settings-plugins__actions">
          {manifest && (
            <button
              type="button"
              class="sc-settings-plugins__switch"
              role="switch"
              aria-checked={String(state.kind === 'ready')}
              aria-disabled={this.isLocked}
              onClick={() => this.turn(plugin, state.kind !== 'ready')}
            >
              {state.kind === 'ready' ? texts.on : texts.off} <span class="ds-visually-hidden">{name}</span>
            </button>
          )}
          <ds-trigger type="button" mods="stl-3" data-action="remove" aria-disabled={this.isLocked} onClick={() => this.askToRemove(plugin)}>
            {texts.remove} <span class="ds-visually-hidden">{name}</span>
          </ds-trigger>
        </div>
        {this.renderFailure(`installed-${id}`)}
      </li>
    );
  }

  /** What can be done with a plugin of the catalogue. None: it is there, in its last version. */
  private actionFor({ version }: AvailablePlugin, installed?: Plugin) {
    if (!installed) return texts.install;
    if (isNewer(version, installed.version)) return texts.update;
    const { state } = installed;
    return state.kind === 'refused' && mendable.includes(state.reason.code) && version === installed.version ? texts.installAgain : undefined;
  }

  private renderAvailable(plugin: AvailablePlugin) {
    const { id, name, version, size, description, needs, refusal } = plugin;
    const installed = this.installed?.find(other => other.id === id);
    const action = this.actionFor(plugin, installed);
    const at = `catalogue-${id}`;
    return (
      <li key={id} class="sc-settings-plugins__plugin" data-plugin={id}>
        <h4>
          {name}{' '}
          <small>
            {texts.version(version)}, {texts.size(size)}
          </small>
        </h4>
        <p>{description}</p>
        {this.renderNeeds(needs)}
        {action && refusal && <p>{texts.refused(refusal)}</p>}
        {!action && <p class="sc-settings__note">{texts.upToDate}</p>}
        {action && !refusal && (
          <div class="sc-settings-plugins__actions">
            <ds-trigger type="button" mods="stl-2" data-action="install" aria-disabled={this.isLocked} onClick={() => this.install(plugin, installed)}>
              {action} <span class="ds-visually-hidden">{name}</span>
            </ds-trigger>
            {this.working?.at === at && <span aria-hidden="true">{this.working.progress}</span>}
          </div>
        )}
        {this.renderFailure(at)}
      </li>
    );
  }

  private renderQuestion({ title, text, answer }: Question) {
    return (
      <Dialog id="sc-settings-plugins-question" title={title} onClose={() => this.answer(false)}>
        <p>{text}</p>
        <div class="sc-dialog__buttons">
          <ds-trigger type="button" mods="stl-2" data-answer="cancel" onClick={() => this.answer(false)}>
            {fr.cancel}
          </ds-trigger>
          <ds-trigger type="button" mods="stl-1" data-answer="confirm" onClick={() => this.answer(true)}>
            {answer}
          </ds-trigger>
        </div>
      </Dialog>
    );
  }

  render() {
    const { installed, available, isOpening, question, failure } = this;
    return (
      <Host>
        <p class="sc-settings-plugins__news" role="status">
          {this.news}
        </p>
        <section class="sc-settings__section">
          <h3>{texts.installed}</h3>
          <p>{texts.about}</p>
          <p class="sc-settings__note">{texts.reloads}</p>
          {!installed && !failure && <p class="sc-settings__note">{texts.reading}</p>}
          {installed?.length === 0 && <p>{texts.none}</p>}
          {!!installed?.length && <ul class="sc-settings-plugins__list">{installed.map(plugin => this.renderInstalled(plugin))}</ul>}
          {this.renderFailure('installed')}
        </section>
        <section class="sc-settings__section">
          <h3>{texts.catalogue}</h3>
          <p class="sc-settings__note" id="sc-settings-plugins-network">
            {texts.asksGithub}
          </p>
          <ds-trigger type="button" mods="stl-3" data-action="catalogue" aria-disabled={this.isLocked} onClick={this.openCatalogue}>
            {available ? texts.openAgain : texts.open}
          </ds-trigger>
          {isOpening && (
            <p class="sc-settings__note" aria-hidden="true">
              {texts.opening}
            </p>
          )}
          {this.renderFailure('catalogue')}
          {available?.length === 0 && <p role="status">{texts.empty}</p>}
          {!!available?.length && <ul class="sc-settings-plugins__list">{available.map(plugin => this.renderAvailable(plugin))}</ul>}
        </section>
        {question && this.renderQuestion(question)}
        <p class="ds-visually-hidden" role="status">
          {this.announcement}
        </p>
      </Host>
    );
  }
}
