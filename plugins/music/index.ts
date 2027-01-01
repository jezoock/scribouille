// The official plugin of the music: the player mPlay3r at the right of the text, its line in the bar, and its settings.
// mPlay3r is a collection of Stencil: `music-panel` imports it, so its elements are compiled with those of the plugin.
import type { Activate, Stop } from '../../src/plugins/api';
import { fr as texts } from './fr';

export const activate: Activate = api => {
  api.registerPanel('player', {
    mount: element => {
      const panel = document.createElement('music-panel');
      let forget: Stop | undefined;
      panel.addEventListener('musicFailed', ({ detail: message }) => {
        forget?.();
        // The messages of the player are in its panel. This one is for the user who does not see it.
        forget = message && !panel.checkVisibility() ? api.report(undefined, texts.trackFailed(message)) : undefined;
      });
      panel.addEventListener('musicSettings', () => api.openSettings('sound'));
      element.append(panel);
      return () => {
        forget?.();
        panel.remove();
      };
    },
  });

  api.registerBar('line', {
    mount: element => {
      const line = Object.assign(document.createElement('mp-mini'), { target: '#music-player', labels: texts.line });
      // The mouse leaves the keyboard in the text, as the other buttons of the bar do.
      line.addEventListener('mousedown', event => event.preventDefault());
      element.append(line);
      return () => line.remove();
    },
  });

  api.registerSettings('sound', {
    mount: element => {
      const settings = document.createElement('music-settings');
      element.append(settings);
      return () => settings.remove();
    },
  });
};
