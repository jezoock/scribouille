// The official plugin of the columns: the whole project in cards, in the way of Gingko Writer.
import type { Activate } from '../../src/plugins/api';

export const activate: Activate = api => {
  let view: HTMLColumnsViewElement | undefined;
  api.registerView('columns', {
    mount: element => {
      view = Object.assign(document.createElement('columns-view'), { api });
      element.append(view);
      return () => view?.remove();
    },
    focus: () => view?.takeKeyboard(),
  });
};
