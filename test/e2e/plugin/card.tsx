import { Component, Element, Prop, State, h } from '@stencil/core';
import type { PluginApi } from '../../../src/plugins';

/** A document in a card, written in place: what the view in columns needs. In Stencil, with a runtime of its own. */
@Component({
  tag: 'essai-card',
  styles: '.essai-card { display: block; border: 1px solid var(--sc-color-line); }',
})
export class EssaiCard {
  private revision = '';

  @Element() host!: HTMLElement;
  @Prop() api!: PluginApi;
  @Prop() path!: string;
  @State() text?: string;

  async componentWillLoad() {
    if (!this.path.endsWith('.md')) return;
    const { text, revision } = await this.api.documents.read(this.path);
    this.revision = revision;
    this.text = text.trimEnd();
  }

  private async save(text: string) {
    this.revision = await this.api.documents.write(this.path, `${text}\n`, this.revision);
  }

  render() {
    return (
      <div class="essai-card">
        <button type="button" onClick={() => this.api.open(this.path)}>
          <ds-icon type="tag"></ds-icon>
          {this.path}
        </button>
        {this.text !== undefined && <km-editor type="markdown" value={this.text} onKmChange={(event: CustomEvent<{ value: string }>) => this.save(event.detail.value)}></km-editor>}
      </div>
    );
  }
}
