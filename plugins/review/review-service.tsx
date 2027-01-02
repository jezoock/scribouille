import { Component, Element, Event, EventEmitter, Host, Prop, State, h } from '@stencil/core';
import type { Provider } from '../../src/backend/generated';
import { Failure } from '../../src/components/sc-settings/failure';
import type { PluginApi, SettingsDialog } from '../../src/plugins/api';
import { errorOf, fr, programError } from './fr';
import { modelOf } from './programs';

const texts = fr.services;

/** An online service, in the settings of the review: its key, which goes once to the application and never comes back, and its model. */
@Component({
  tag: 'review-service',
  styleUrl: 'review-service.scss',
})
export class ReviewService {
  /** One at a time: the last model is the last one chosen. */
  private last: Promise<unknown> = Promise.resolve();
  /** What gets the keyboard once it is there. */
  private toFocus?: string;

  @Element() host!: HTMLElement;

  @Prop() api!: PluginApi;
  @Prop() dialog!: SettingsDialog;
  @Prop() provider!: Provider;

  /** The field of a key is there. */
  @State() isAsking = false;
  /** What the service is asked, while it answers. */
  @State() waiting?: string;
  @State() failure?: string;
  @State() news = '';

  /** Something changed: the key, the models or the choice. */
  @Event({ bubbles: false }) reviewServiceChange!: EventEmitter<void>;

  componentDidRender() {
    const element = this.toFocus && this.host.querySelector<HTMLElement>(this.toFocus);
    if (!element) return;
    this.toFocus = undefined;
    element.focus();
  }

  private get llm() {
    return this.api.native.llm!;
  }

  private fail(reason: unknown, context = '') {
    const error = errorOf(reason);
    const isKey = error?.code === 'invalidArgument' && error.name === 'key';
    const text = isKey ? texts.notAKey : (programError(reason) ?? this.api.errorText(reason));
    this.failure = `${text} ${context}`.trim();
  }

  /** Does one thing at a time, with the settings that stay there meanwhile. */
  private async during(waiting: string, work: () => Promise<void>, context?: string) {
    if (this.waiting !== undefined) return;
    this.waiting = waiting;
    this.failure = undefined;
    this.news = '';
    this.dialog.setBusy(true);
    try {
      await work();
    } catch (reason) {
      this.fail(reason, context);
    }
    // After a failure too: the key may have gone by another hand.
    this.reviewServiceChange.emit();
    this.dialog.setBusy(false);
    this.waiting = undefined;
  }

  private readonly ask = () => {
    if (this.waiting !== undefined) return;
    this.isAsking = true;
    this.failure = undefined;
    this.news = '';
    this.toFocus = 'input';
  };

  private readonly cancel = () => {
    if (this.waiting !== undefined) return;
    this.isAsking = false;
    this.failure = undefined;
    this.toFocus = '[data-action="key"]';
  };

  private readonly save = async (event?: Event) => {
    event?.preventDefault();
    const field = this.host.querySelector('input')!;
    const key = field.value;
    if (this.waiting !== undefined) return;
    if (!key.trim()) {
      this.failure = texts.missing;
      field.focus();
      return;
    }
    // It does not stay in the page.
    field.value = '';
    const { id } = this.provider;
    await this.during(
      texts.checking(id),
      async () => {
        if (!(await this.llm.saveKey(id, key))) return;
        // With another key, the model may still be in the list.
        const model = modelOf(await this.llm.providers(), id);
        this.isAsking = false;
        this.news = model ? texts.replaced(model) : texts.saved;
        this.toFocus = 'select';
      },
      texts.notSaved,
    );
    if (this.isAsking) field.focus();
  };

  private readonly removeKey = () =>
    this.during('', async () => {
      await this.llm.removeKey(this.provider.id);
      this.news = texts.removed;
      this.toFocus = '[data-action="key"]';
    });

  private readonly refresh = () =>
    this.during(texts.refreshing, async () => {
      await this.llm.readModels(this.provider.id);
      this.news = texts.refreshed;
    });

  private readonly chooseModel = async (event: Event) => {
    const field = event.target as HTMLSelectElement;
    const { id, service } = this.provider;
    const model = field.value;
    if (!model) return;
    this.failure = undefined;
    const chosen = this.last.then(() => this.llm.chooseModel(id, model));
    this.last = chosen.catch(() => undefined);
    try {
      await chosen;
      this.news = texts.chosen(id, service!.models.find(known => known.id === model)!.name);
      this.reviewServiceChange.emit();
    } catch (reason) {
      field.value = service!.model ?? '';
      this.fail(reason, fr.programNotSaved);
    }
  };

  private get disabled() {
    return this.waiting !== undefined ? 'true' : undefined;
  }

  private renderForm() {
    const { id } = this.provider;
    return (
      <form key="form" class="review-service__form" onSubmit={this.save}>
        <ds-field label={texts.field(id)} hint={texts.fieldHint(id)}>
          <input type="password" name="key" autocomplete="off" autocapitalize="off" spellcheck={false} readOnly={this.waiting !== undefined} />
        </ds-field>
        <div class="review-service__buttons">
          <ds-trigger type="button" mods="stl-2" data-action="save" aria-disabled={this.disabled} onClick={() => this.save()}>
            {texts.save}
          </ds-trigger>
          <ds-trigger type="button" mods="stl-3" data-action="cancel" aria-disabled={this.disabled} onClick={this.cancel}>
            {texts.cancel}
          </ds-trigger>
        </div>
      </form>
    );
  }

  private renderModels() {
    const { model, models } = this.provider.service!;
    return (
      <ds-field key="models" label={texts.modelField}>
        <select name="model" onChange={this.chooseModel}>
          {/* It stays there: the system may still show the list when a model is chosen. */}
          <option value="" disabled hidden={model !== null} selected={model === null}>
            {texts.noModel}
          </option>
          {models.map(({ id, name }) => (
            <option key={id} value={id} selected={id === model}>
              {name}
            </option>
          ))}
        </select>
      </ds-field>
    );
  }

  private renderButtons(hasKey: boolean) {
    return (
      <div key="buttons" class="review-service__buttons">
        <ds-trigger type="button" mods="stl-3" data-action="key" aria-disabled={this.disabled} onClick={this.ask}>
          {hasKey ? texts.replace : texts.add(this.provider.id)}
        </ds-trigger>
        {hasKey && (
          <ds-trigger key="refresh" type="button" mods="stl-3" data-action="refresh" aria-disabled={this.disabled} onClick={this.refresh}>
            {texts.refresh}
          </ds-trigger>
        )}
        {hasKey && (
          <ds-trigger key="remove" type="button" mods="stl-3" data-action="remove" aria-disabled={this.disabled} onClick={this.removeKey}>
            {texts.remove}
          </ds-trigger>
        )}
      </div>
    );
  }

  render() {
    const { id, service } = this.provider;
    const { hasKey } = service!;
    const title = `review-service-${id}`;
    return (
      <Host role="group" aria-labelledby={title} data-service={id}>
        <h4 id={title}>{fr.programs[id]}</h4>
        <p class="sc-settings__note">
          {fr.destinations[id]} {hasKey && texts.hasKey}
        </p>
        {hasKey && this.renderModels()}
        {this.isAsking ? this.renderForm() : this.renderButtons(hasKey)}
        <p key="news" class="sc-settings__note" role="status">
          {this.waiting || this.news}
        </p>
        <Failure name={id} text={this.failure} />
      </Host>
    );
  }
}
