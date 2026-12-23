// What the interface says of the state of the synchronisation. No state, no page.
import { toBackendError, errorText } from '../../backend/errors';
import type { GitStatus, SyncProgress } from '../../backend/generated';
import { fr } from '../../i18n/fr';

const texts = fr.github;

export type Linked = Extract<GitStatus, { kind: 'repository' }>;

/** `owner/name` of the repository a project is linked to on GitHub. The rest of an address is never shown. */
export const repositoryName = (remote: string | null) => /^github\.com\/([^/@:]+\/[^/@:]+?)(?:\.git)?$/i.exec(remote ?? '')?.[1];

/** Whether something is to send: the text changed, or what was committed did not leave. */
export const isToSend = ({ changes, ahead }: Linked) => changes > 0 || ahead > 0;

/** `synced`: nothing happened since a synchronisation, so both sides have the same. */
export const stateText = (status: Linked, synced: boolean) => {
  if (status.conflicts.length) return texts.waiting(status.conflicts.length);
  const send = isToSend(status);
  if (status.behind > 0) return send ? texts.toExchange : texts.toReceive;
  if (send) return texts.toSend;
  return synced ? texts.upToDate : texts.nothingToSend;
};

export const progressText = (progress: SyncProgress | null) => {
  if (!progress) return texts.saving;
  const step = texts.steps[progress.step];
  return progress.percent === null ? step : texts.percent(step, progress.percent);
};

/** What the user can be guided through, step by step. */
export type HelpKind = 'signedOut' | 'install';

export interface Failure {
  text: string;
  help?: HelpKind;
}

/** A failure of a command of GitHub, with the way out when there is one. */
export const failureOf = (reason: unknown): Failure => {
  const { code } = toBackendError(reason).details;
  const help = code === 'gitSignedOut' ? 'signedOut' : code === 'gitUnavailable' || code === 'gitTooOld' ? 'install' : undefined;
  const safe = code === 'gitOffline' || code === 'gitFailed' ? ` ${texts.safeHere}` : '';
  return { text: errorText(reason) + safe, help };
};

/** The date of a version, from the seconds since 1970. */
export const dateText = (seconds: number) => new Date(seconds * 1000).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' });
