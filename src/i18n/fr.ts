import type { ErrorTexts } from '../backend/errors';
import type { GitLimit, ProviderId } from '../backend/generated';

const providers: Record<ProviderId, string> = {
  claude: 'Claude',
  codex: 'Codex',
  gemini: 'Gemini',
  ollama: 'Ollama',
  custom: 'La commande personnalisée',
};

const gitLimits: Record<GitLimit, string> = {
  insideRepository: 'Ce dossier fait partie d’un dépôt Git plus grand. Ouvrez plutôt le dossier de ce dépôt, ou déplacez le projet.',
  elsewhere: 'Le dépôt Git de ce projet est dans un autre dossier\u00a0: Scribouille ne sait pas le synchroniser.',
  submodules: 'Ce dépôt en contient d’autres (des sous-modules)\u00a0: Scribouille ne sait pas le synchroniser.',
  detached: 'Le dépôt de ce projet n’est sur aucune branche. Revenez sur une branche avec Git, puis recommencez.',
  unfinished: 'Une opération commencée avec Git n’est pas terminée dans ce projet. Terminez-la ou annulez-la avec Git, puis recommencez.',
  notGithub: 'Ce projet est lié à un dépôt qui n’est pas sur GitHub\u00a0: Scribouille ne le synchronise pas.',
};

const errors: ErrorTexts = {
  notImplemented: () => 'Cette fonction n’est pas encore disponible.',
  invalidArgument: () => 'Cette valeur n’est pas acceptée.',
  internal: ({ detail }) => `Une erreur inattendue s’est produite : ${detail}`,

  invalidPath: ({ path }) => `«\u00a0${path}\u00a0» ne peut pas être le nom d’un document ou d’un dossier.`,
  outsideProject: ({ path }) => `«\u00a0${path}\u00a0» est en dehors du projet.`,
  notFound: ({ path }) => `«\u00a0${path}\u00a0» n’existe plus.`,
  alreadyExists: ({ path }) => `«\u00a0${path}\u00a0» existe déjà.`,
  conflict: ({ path }) => `«\u00a0${path}\u00a0» a été modifié par une autre application.`,
  notEditable: ({ path }) => `«\u00a0${path}\u00a0» n’est pas un document que Scribouille peut modifier.`,
  notUtf8: ({ path }) => `«\u00a0${path}\u00a0» n’est pas en UTF-8. Il est laissé tel quel, pour ne pas l’abîmer.`,
  accessDenied: ({ path }) => `L’accès à «\u00a0${path}\u00a0» est refusé.`,
  trashUnavailable: ({ path }) => `«\u00a0${path}\u00a0» ne peut pas aller à la corbeille. Il n’a pas été supprimé.`,
  diskFailed: ({ detail }) => `Le disque a renvoyé une erreur\u00a0: ${detail}`,

  projectNotOpen: () => 'Ce projet n’est pas ouvert.',
  projectMissing: () => 'Le dossier de ce projet est introuvable.',
  projectFileInvalid: () => 'Le fichier .scribouille/project.json est illisible. Il est laissé tel quel.',
  projectFileTooRecent: () => 'Ce projet a été modifié par une version plus récente de Scribouille.',
  tagNotFound: () => 'Ce tag n’existe plus.',
  tagExists: ({ name }) => `Le tag «\u00a0${name}\u00a0» existe déjà.`,

  llmUnavailable: ({ provider }) => `${providers[provider]} n’est pas disponible sur cet ordinateur.`,
  llmBusy: () => 'Une demande est déjà en cours.',
  llmTimedOut: ({ provider }) => `${providers[provider]} n’a pas répondu à temps.`,
  llmFailed: ({ provider, detail }) => `${providers[provider]} a échoué\u00a0: ${detail}`,

  gitUnavailable: () => 'Git n’est pas installé sur cet ordinateur.',
  gitTooOld: ({ version }) => `Git est trop ancien sur cet ordinateur (${version})\u00a0: il faut la version 2.38 ou une plus récente.`,
  gitNotLinked: () => 'Ce projet n’est pas lié à un dépôt GitHub.',
  gitBusy: () => 'Une synchronisation est déjà en cours.',
  gitUnsupported: ({ reason }) => gitLimits[reason],
  gitUnsafe: ({ setting }) =>
    `La configuration du dépôt de ce projet contient «\u00a0${setting}\u00a0», qui pourrait lancer un programme. Par prudence, Scribouille n’y touche pas.`,
  gitFileTooLarge: ({ path }) => `«\u00a0${path}\u00a0» dépasse 100\u00a0Mo, la limite de GitHub. Sortez-le du projet pour synchroniser.`,
  gitSignedOut: () => 'Git n’est connecté à aucun compte GitHub sur cet ordinateur. Connectez-le avec GitHub CLI (gh auth login) ou Git Credential Manager.',
  gitAccessDenied: () => 'GitHub refuse l’accès\u00a0: ce dépôt n’existe pas, ou votre compte n’a pas le droit d’y écrire.',
  gitOffline: () => 'GitHub est injoignable.',
  gitFailed: ({ detail }) => `Git a échoué\u00a0: ${detail}`,
};

/** The texts of the interface, in French: the components read them here and hold none of their own. */
export const fr = {
  appName: 'Scribouille',
  keys: { control: 'Ctrl', shift: 'Maj' },

  welcomeLead: 'Une page, du texte, et rien d’autre.',
  openFolder: 'Ouvrir un dossier…',
  newProject: 'Nom du nouveau projet',
  newProjectHint: 'Un dossier de ce nom sera créé à l’endroit que vous choisirez.',
  projectNameMissing: 'Donnez un nom au projet.',
  createProject: 'Créer…',
  recentProjects: 'Projets récents',
  noRecentProject: 'Aucun projet récent.',
  closeProject: 'Fermer le projet',

  documents: 'Documents',
  documentsWidth: 'Largeur du panneau des documents',
  panelWidth: (pixels: number) => `${pixels}\u00a0pixels`,
  panelFolded: 'Panneau replié',
  showDocuments: 'Afficher les documents',
  hideDocuments: 'Masquer les documents',
  documentsPlaceholder: 'Les documents du projet apparaîtront ici.',
  music: 'Musique',
  musicWidth: 'Largeur du panneau de la musique',
  showMusic: 'Afficher la musique',
  hideMusic: 'Masquer la musique',
  musicPlaceholder: 'La musique apparaîtra ici.',

  focusMode: 'Mode concentration',
  leaveFocusMode: 'Quitter le mode concentration',
  focusModeEntered: (shortcut: string) => `Mode concentration. Pour le quitter\u00a0: ${shortcut}.`,

  theme: 'Thème',
  themeSystem: 'Thème du système',
  themeLight: 'Thème clair',
  themeDark: 'Thème sombre',

  /** A sentence that says what failed, before the text of the error. */
  settingsUnread: 'Vos réglages n’ont pas pu être lus.',
  themeNotSaved: 'Le thème n’a pas pu être enregistré.',
  recentUnread: 'La liste des projets récents n’a pas pu être lue.',
  reopenFailed: (name?: string) => (name ? `Le projet «\u00a0${name}\u00a0» n’a pas pu être rouvert.` : 'Le dernier projet n’a pas pu être rouvert.'),
  closeFailed: 'Le projet n’a pas pu être fermé.',
  errorPrefix: 'Erreur\u00a0:',
  dismiss: 'Fermer le message',

  editorLabel: 'Texte',
  sampleText: `# Bienvenue dans Scribouille

Une page, du texte, et *rien d’autre*. Écrivez ici\u00a0: la mise en forme suit la syntaxe **Markdown**.

- Une idée par ligne
- Un titre par chapitre

> «\u00a0Écrire, c’est une façon de parler sans être interrompu.\u00a0» — Jules Renard

Ce texte est un exemple\u00a0: il n’est pas encore enregistré.
`,
  /** By code: read them with `errorText` (src/backend/errors.ts). */
  errors,
};
