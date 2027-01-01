// The official plugin of the review: a text cleaned, improved or modified by an LLM, in the place of the text. See docs/proposals.md.
import type { Activate } from '../../src/plugins/api';

export const activate: Activate = api => {
  let panel: HTMLReviewPanelElement;
  api.registerEditorPanel('text', {
    mount: (element, place) => {
      panel = Object.assign(document.createElement('review-panel'), { api, place });
      element.append(panel);
      return () => panel.remove();
    },
    toggle: () => panel.toggle(),
    focus: () => panel.focusProposal(),
  });

  api.registerSettings('program', {
    mount: (element, dialog) => {
      const settings = Object.assign(document.createElement('review-settings'), { api, dialog });
      element.append(settings);
      return () => settings.remove();
    },
  });
};
