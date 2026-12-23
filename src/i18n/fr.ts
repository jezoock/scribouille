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
  newDocument: 'Nouveau document',
  newScreenplay: 'Nouveau scénario',
  newPlainText: 'Nouveau texte brut',
  newFolder: 'Nouveau dossier',
  nodeActions: 'Renommer, déplacer, supprimer',
  nodeMenu: (name: string) => `Actions sur «\u00a0${name}\u00a0»`,
  insideFolder: (name: string) => `Dans «\u00a0${name}\u00a0»`,
  atProjectRoot: 'À la racine du projet',
  typeNames: { markdown: 'Document', screenplay: 'Scénario', plain: 'Texte brut' },
  documentType: 'Type',
  notEditableBadge: 'non modifiable',
  currentBadge: 'ouvert',
  openEntry: 'Ouvrir',
  renameEntry: 'Renommer',
  moveEntry: 'Déplacer vers…',
  trashEntry: 'Mettre à la corbeille',
  deleteKey: 'Suppr',
  nameOfNewDocument: 'Nom du document',
  nameOfNewFolder: 'Nom du dossier',
  cannotOpen: (name: string) => `Scribouille ne peut pas ouvrir «\u00a0${name}\u00a0»\u00a0: seuls les documents, les scénarios et les textes bruts s’écrivent ici.`,
  emptyProject: 'Ce projet ne contient encore aucun document.',
  createFirstDocument: 'Créer un premier document',
  trashDocumentTitle: (name: string) => `Mettre «\u00a0${name}\u00a0» à la corbeille\u00a0?`,
  trashFolderTitle: (name: string) => `Mettre le dossier «\u00a0${name}\u00a0» à la corbeille\u00a0?`,
  trashFolderContent: (documents: number, others: number) => {
    const parts = [
      documents > 0 && `${documents}\u00a0${documents > 1 ? 'documents' : 'document'}`,
      others > 0 && `${others}\u00a0${others > 1 ? 'autres fichiers' : 'autre fichier'}`,
    ].filter(Boolean);
    if (parts.length === 0) return 'Il ne contient aucun document.';
    return `Il contient ${parts.join(' et ')}, qui ${documents + others > 1 ? 'iront' : 'ira'} avec lui.`;
  },
  trashRecovery: 'La corbeille de l’ordinateur permet de le récupérer.',
  moveTitle: (name: string) => `Déplacer «\u00a0${name}\u00a0» vers\u00a0:`,
  move: 'Déplacer',
  cancel: 'Annuler',
  treeLabels: {
    instructions: 'Pour déplacer un élément\u00a0: appuyez sur Ctrl ou Commande et X, allez à sa destination, puis appuyez sur Ctrl ou Commande et V. Échap annule.',
    grabbed: '{label} est prêt à être déplacé.',
    moved: '{label} déplacé dans {parent}.',
    movedToTop: '{label} déplacé à la racine du projet.',
    cancelled: 'Déplacement de {label} annulé.',
    refused: '{label} ne peut pas être déplacé là.',
    several: '{count} éléments',
    rename: 'Nouveau nom de {label}',
  },
  /** A sentence that says what failed, before the text of the error. */
  treeUnread: 'Les documents n’ont pas pu être lus.',
  createFailed: (name: string) => `«\u00a0${name}\u00a0» n’a pas pu être créé.`,
  moveFailed: (name: string) => `«\u00a0${name}\u00a0» n’a pas pu être renommé ou déplacé.`,
  trashFailed: (name: string) => `«\u00a0${name}\u00a0» n’a pas pu être mis à la corbeille.`,
  entryTags: 'Tags…',
  tagsOfEntry: (name: string) => `Tags de «\u00a0${name}\u00a0»`,
  /** Read before the names of the tags of an entry. */
  tagsBadge: 'tags\u00a0:',
  tagsTitle: (names: string[]) => `Tags\u00a0: ${names.join(', ')}`,
  newTag: 'Nouveau tag…',
  manageTags: 'Gérer les tags…',
  viewMenu: 'Filtrer et trier par tag',
  filterGroup: 'Afficher avec l’un de ces tags',
  sortGroup: 'Trier',
  sortByName: 'Par nom',
  sortByTag: 'Par tag',
  activeFilter: (names: string[]) => `${names.length > 1 ? 'Tags' : 'Tag'}\u00a0: ${names.join(' ou ')}`,
  clearFilter: 'Retirer le filtre',
  nothingTagged: (several: boolean) => (several ? 'Rien n’a l’un de ces tags.' : 'Rien n’a ce tag.'),
  keptInFilter: (name: string) => `«\u00a0${name}\u00a0» reste affiché, sans les tags du filtre, jusqu’à ce que le filtre change.`,
  filterGone: 'Le filtre a été retiré\u00a0: son tag n’existe plus.',
  tagColors: { gray: 'Gris', red: 'Rouge', orange: 'Orange', green: 'Vert', blue: 'Bleu', purple: 'Violet' },
  tagName: 'Nom du tag',
  tagColor: 'Couleur',
  nameTheTag: 'Donnez un nom au tag.',
  newTagTitle: 'Nouveau tag',
  editTagTitle: (name: string) => `Modifier le tag «\u00a0${name}\u00a0»`,
  createTag: 'Créer',
  saveTag: 'Enregistrer',
  tagsDialogTitle: 'Tags du projet',
  editTag: (name: string) => `Modifier «\u00a0${name}\u00a0»`,
  deleteTag: (name: string) => `Supprimer «\u00a0${name}\u00a0»`,
  deleteTagTitle: (name: string) => `Supprimer le tag «\u00a0${name}\u00a0»\u00a0?`,
  deleteTagContent: (count: number) =>
    count === 0
      ? 'Aucun document ni dossier ne l’a.'
      : count === 1
        ? 'Un élément le perdra. Il reste à sa place.'
        : `${count}\u00a0éléments le perdront. Ils restent à leur place.`,
  deleteTagAction: 'Supprimer',
  close: 'Fermer',
  tagsUnread: 'Les tags n’ont pas pu être lus.',
  tagFailed: 'Le tag n’a pas pu être enregistré.',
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

  openDocuments: 'Documents ouverts',
  closeDocument: (name: string) => `Fermer «\u00a0${name}\u00a0»`,
  documentUnsaved: 'non enregistré',
  documentInTrouble: 'à vérifier',
  wordCount: (count: number) => `${count.toLocaleString('fr-FR')}\u00a0${count > 1 ? 'mots' : 'mot'}`,
  noDocument: 'Aucun document ouvert.',
  noDocumentHint: 'Choisissez-en un dans le projet pour écrire.',
  editorLabel: (name: string) => `Texte de «\u00a0${name}\u00a0»`,
  editorPlaceholder: 'Écrivez ici…',
  frontMatter: 'En-tête du document (conservé tel quel)',
  openFailed: 'Ce document n’a pas pu être ouvert.',

  /** What can happen to an open document: what happened, what is safe, what to do. */
  inConflict: (name: string) =>
    `Une autre application a modifié «\u00a0${name}\u00a0» pendant que vous écriviez. Votre texte est gardé ici, et rien n’est écrit avant votre choix.`,
  noLongerDocument: 'Votre texte est gardé ici, et le fichier n’est pas touché.',
  isGone: (name: string) => `«\u00a0${name}\u00a0» a été supprimé ou déplacé par une autre application. Votre texte est gardé ici.`,
  notSaved: 'Votre texte n’est pas encore enregistré. Il est gardé ici, et Scribouille réessaie.',
  keepMine: 'Garder mon texte',
  takeTheirs: 'Prendre l’autre version',
  keepBoth: 'Garder les deux',
  retry: 'Réessayer',
  saveCopy: 'Enregistrer une copie',
  recreate: 'Recréer le document',
  closeUnsaved: 'Fermer sans enregistrer',
  copyName: (number: number) => (number === 1 ? 'ma version' : `ma version ${number}`),
  copySaved: (name: string) => `Votre texte continue dans «\u00a0${name}\u00a0».`,
  troubleElsewhere: (name: string) => `«\u00a0${name}\u00a0» attend votre décision.`,
  seeDocument: 'Voir',

  /** Why a document is not edited in the rich view. */
  isProtected: 'Vous écrivez dans le texte source, pour ne rien abîmer\u00a0: la vue mise en forme réécrirait des passages auxquels vous n’avez pas touché.',
  protectedLine: (line: number) => `Le premier, à la ligne ${line}\u00a0:`,
  isPreview: 'Aperçu en lecture seule. Écrire dans cette vue changerait aussi des passages auxquels vous n’avez pas touché.',
  isLocked: 'Ce document contient des caractères invisibles que l’éditeur perdrait. Il est en lecture seule, et le fichier reste tel quel.',
  showPreview: 'Voir la mise en forme',
  backToSource: 'Revenir au texte source',
  editAnyway: 'Écrire ici quand même',

  /** By code: read them with `errorText` (src/backend/errors.ts). */
  errors,
};
