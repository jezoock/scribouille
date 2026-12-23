import type { ErrorTexts } from '../backend/errors';
import type { ProviderId } from '../backend/generated';

const providers: Record<ProviderId, string> = {
  claude: 'Claude',
  codex: 'Codex',
  gemini: 'Gemini',
  ollama: 'Ollama',
  custom: 'La commande personnalisée',
};

const errors: ErrorTexts = {
  notImplemented: () => 'Cette fonction n’est pas encore disponible.',
  invalidArgument: () => 'Cette valeur n’est pas acceptée.',
  internal: ({ detail }) => `Une erreur inattendue s’est produite : ${detail}`,

  invalidPath: ({ path }) => `« ${path} » ne peut pas être le nom d’un document ou d’un dossier.`,
  outsideProject: ({ path }) => `« ${path} » est en dehors du projet.`,
  notFound: ({ path }) => `« ${path} » n’existe plus.`,
  alreadyExists: ({ path }) => `« ${path} » existe déjà.`,
  conflict: ({ path }) => `« ${path} » a été modifié par une autre application.`,
  notEditable: ({ path }) => `« ${path} » n’est pas un document que Scribouille peut modifier.`,
  notUtf8: ({ path }) => `« ${path} » n’est pas en UTF-8. Il est laissé tel quel, pour ne pas l’abîmer.`,
  accessDenied: ({ path }) => `L’accès à « ${path} » est refusé.`,
  trashUnavailable: ({ path }) => `« ${path} » ne peut pas aller à la corbeille. Il n’a pas été supprimé.`,
  diskFailed: ({ detail }) => `Le disque a renvoyé une erreur : ${detail}`,

  projectNotOpen: () => 'Ce projet n’est pas ouvert.',
  projectMissing: () => 'Le dossier de ce projet est introuvable.',
  projectFileInvalid: () => 'Le fichier .scribouille/project.json est illisible. Il est laissé tel quel.',
  projectFileTooRecent: () => 'Ce projet a été modifié par une version plus récente de Scribouille.',
  tagNotFound: () => 'Ce tag n’existe plus.',
  tagExists: ({ name }) => `Le tag « ${name} » existe déjà.`,

  llmUnavailable: ({ provider }) => `${providers[provider]} n’est pas disponible sur cet ordinateur.`,
  llmBusy: () => 'Une demande est déjà en cours.',
  llmTimedOut: ({ provider }) => `${providers[provider]} n’a pas répondu à temps.`,
  llmFailed: ({ provider, detail }) => `${providers[provider]} a échoué : ${detail}`,

  gitUnavailable: () => 'Git n’est pas installé sur cet ordinateur.',
  gitNotLinked: () => 'Ce projet n’est pas lié à un dépôt GitHub.',
  gitAccessDenied: () => 'GitHub refuse l’accès à ce dépôt.',
  gitOffline: () => 'GitHub est injoignable.',
  gitFailed: ({ detail }) => `Git a échoué : ${detail}`,
};

/** The texts of the interface, in French: the components read them here and hold none of their own. */
export const fr = {
  appName: 'Scribouille',
  themeToDark: 'Passer au thème sombre',
  themeToLight: 'Passer au thème clair',
  editorLabel: 'Texte',
  sampleText: `# Bienvenue dans Scribouille

Une page, du texte, et *rien d’autre*. Écrivez ici : la mise en forme suit la syntaxe **Markdown**.

- Une idée par ligne
- Un titre par chapitre

> « Écrire, c’est une façon de parler sans être interrompu. » — Jules Renard
`,
  /** By code: read them with `errorText` (src/backend/errors.ts). */
  errors,
};
