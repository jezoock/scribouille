// The official plugin of the screenplays: documents in Fountain.
import { screenplay } from 'k-meleon/types/screenplay';
import type { Activate } from '../../src/plugins/api';
import { lines } from './lines';

export const activate: Activate = api => {
  api.registerTextType(screenplay, { lines });
};
