import { Component, State, h } from '@stencil/core';
import { mount } from './count';

@Component({ tag: 'sample-card', styleUrl: 'sample-card.scss' })
export class SampleCard {
  @State() clicks = 0;

  componentWillLoad() {
    mount();
  }

  render() {
    return (
      <button type="button" class="sample-card" onClick={() => this.clicks++}>
        <ds-icon type="tag"></ds-icon> {this.clicks}
      </button>
    );
  }
}
