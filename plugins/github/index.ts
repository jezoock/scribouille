// The official plugin of the synchronisation with GitHub: the strip under the documents, the clone of the welcome screen, and the settings.
import type { Activate } from '../../src/plugins/api';
import { fr as texts } from './fr';

export const activate: Activate = api => {
  let strip: HTMLGithubStripElement | undefined;
  let settings: HTMLGithubSettingsElement | undefined;

  api.registerPanel('sync', {
    mount: (element, place) => {
      // A new one for each project: what was said of another one is gone with it.
      const show = () => {
        strip?.remove();
        place.setWaiting(undefined);
        const { project } = api;
        strip = project ? Object.assign(document.createElement('github-strip'), { api, project }) : undefined;
        if (!strip) return;
        strip.addEventListener('githubWaiting', ({ detail: count }) => place.setWaiting(count ? texts.waiting(count) : undefined));
        strip.addEventListener('githubRead', () => void settings?.read());
        element.append(strip);
      };
      const stop = api.onProject(show);
      show();
      return () => {
        stop();
        strip?.remove();
      };
    },
  });

  api.registerSettings('github', {
    mount: element => {
      settings = Object.assign(document.createElement('github-settings'), { api });
      settings.addEventListener('githubLinked', () => void strip?.linked());
      element.append(settings);
      return () => {
        settings?.remove();
        settings = undefined;
      };
    },
  });

  api.registerWelcome('clone', {
    mount: (element, screen) => {
      const clone = Object.assign(document.createElement('github-clone'), { api });
      clone.addEventListener('githubProject', ({ detail: project }) => screen.openProject(project));
      clone.addEventListener('githubClose', () => screen.close());
      element.append(clone);
      return () => clone.remove();
    },
  });
};
