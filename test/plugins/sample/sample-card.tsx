import { Component, Method, State, h } from '@stencil/core';
import { mount } from './count';

@Component({ tag: 'sample-card', styleUrl: 'sample-card.scss' })
export class SampleCard {
  private button?: HTMLElement;
  private rendered!: () => void;
  private readonly rendering = new Promise<void>(resolve => (this.rendered = resolve));

  @State() clicks = 0;

  componentWillLoad() {
    mount();
  }

  componentDidLoad() {
    this.rendered();
  }

  /** The components of a plugin have no `componentOnReady`. */
  @Method()
  async takeKeyboard() {
    await this.rendering;
    this.button!.focus();
  }

  render() {
    return (
      <button type="button" class="sample-card" ref={element => (this.button = element)} onClick={() => this.clicks++}>
        <ds-icon type="tag"></ds-icon> {this.clicks}
      </button>
    );
  }
}
