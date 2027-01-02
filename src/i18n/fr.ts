import type { ErrorTexts } from '../backend/errors';
import type { GitLimit, PluginNeed, PluginRefusal } from '../backend/generated';

const gitLimits: Record<GitLimit, string> = {
  insideRepository: 'Ce dossier fait partie d’un dépôt plus grand. Ouvrez plutôt le dossier de ce dépôt, ou déplacez le projet.',
  elsewhere: 'Le dépôt de ce projet est dans un autre dossier\u00a0: Scribouille ne sait pas le synchroniser.',
  submodules: 'Ce dépôt en contient d’autres\u00a0: Scribouille ne sait pas le synchroniser.',
  detached: 'Un autre outil a laissé ce projet sur une ancienne version. Revenez à sa version principale avec cet outil, puis recommencez.',
  unfinished: 'Une opération commencée avec un autre outil n’est pas terminée dans ce projet. Terminez-la ou annulez-la avec cet outil, puis recommencez.',
  notGithub: 'Ce projet est lié à un dépôt qui n’est pas sur GitHub\u00a0: Scribouille ne le synchronise pas. Vous pouvez le lier à un dépôt GitHub.',
};

const pluginRefusals: { [Code in PluginRefusal['code']]: (reason: Extract<PluginRefusal, { code: Code }>) => string } = {
  missing: () => 'Ses fichiers sont introuvables.',
  signature: () => 'Il n’est pas signé par l’auteur de Scribouille, ou il a été modifié depuis. Par prudence, Scribouille ne le lance pas.',
  file: ({ path }) => `Un de ses fichiers manque ou a été modifié (${path}). Par prudence, Scribouille ne le lance pas.`,
  manifest: ({ detail }) => `Il contient une erreur, et Scribouille ne sait pas s’en servir. Pour son auteur\u00a0: ${detail}`,
  api: () => 'Il est fait pour une autre version de Scribouille.',
  application: ({ version }) => `Il demande la version ${version} de Scribouille, ou une plus récente.`,
  taken: ({ name, by }) =>
    by ? `Le plugin «\u00a0${by}\u00a0» s’occupe déjà des documents «\u00a0${name}\u00a0».` : `Scribouille s’occupe déjà des documents «\u00a0${name}\u00a0».`,
};

/** Why a plugin does not start. */
const pluginRefused = (reason: PluginRefusal) => (pluginRefusals[reason.code] as (reason: PluginRefusal) => string)(reason);

/** What the native code of a plugin does, after "Il peut aussi". */
const pluginNeeds: Record<PluginNeed, string> = {
  llm: 'confier un texte au programme ou au service en ligne d’IA que vous choisissez',
  git: 'synchroniser le projet avec GitHub',
  music: 'lire les fichiers audio que vous choisissez',
};

const pluginCan = (needs: PluginNeed[]) => new Intl.ListFormat('fr').format(needs.map(need => pluginNeeds[need]));

const errors: ErrorTexts = {
  invalidArgument: () => 'Cette valeur n’est pas acceptée.',
  asleep: () => 'Cette fonction est inactive : aucun plugin activé ne s’en sert.',
  internal: ({ detail }) => `Une erreur inattendue s’est produite : ${detail}`,

  catalogueInvalid: () => 'Le catalogue reçu n’est pas signé par l’auteur de Scribouille, ou il est incomplet. Par prudence, Scribouille ne s’en sert pas.',
  catalogueOutdated: () => 'GitHub a donné un catalogue plus ancien que le dernier. Recommencez dans quelques minutes.',
  catalogueTooRecent: () => 'Le catalogue est fait pour une version plus récente de Scribouille. Mettez Scribouille à jour.',
  pluginRefused: ({ reason }) => pluginRefused(reason),

  invalidPath: ({ path }) => `«\u00a0${path}\u00a0» ne peut pas être le nom d’un document ou d’un dossier.`,
  outsideProject: ({ path }) => `«\u00a0${path}\u00a0» est en dehors du projet.`,
  notFound: ({ path }) => `«\u00a0${path}\u00a0» n’existe plus.`,
  alreadyExists: ({ path }) => `«\u00a0${path}\u00a0» existe déjà.`,
  conflict: ({ path }) => `«\u00a0${path}\u00a0» a été modifié par une autre application.`,
  notEditable: ({ path }) => `«\u00a0${path}\u00a0» n’est pas un document que Scribouille peut modifier.`,
  notUtf8: ({ path }) => `«\u00a0${path}\u00a0» n’est pas en UTF-8. Il est laissé tel quel, pour ne pas l’abîmer.`,
  tooLarge: ({ path }) => `«\u00a0${path}\u00a0» dépasse 100\u00a0Mo. C’est trop pour Scribouille, qui le laisse tel quel.`,
  accessDenied: ({ path }) => `L’accès à «\u00a0${path}\u00a0» est refusé.`,
  trashUnavailable: ({ path }) => `«\u00a0${path}\u00a0» ne peut pas aller à la corbeille. Il n’a pas été supprimé.`,
  moveIncomplete: ({ path, folder }) =>
    `«\u00a0${path}\u00a0» n’a pas pu suivre ce qu’il contient, qui est maintenant dans «\u00a0${folder}\u00a0». Rien n’est perdu, mais les deux sont séparés.`,
  trashIncomplete: ({ path }) => `Ce que contenait «\u00a0${path}\u00a0» est à la corbeille, mais pas son texte, qui est resté à sa place.`,
  diskFailed: ({ detail }) => `Le disque a renvoyé une erreur\u00a0: ${detail}`,

  projectNotOpen: () => 'Ce projet n’est pas ouvert.',
  projectMissing: () => 'Le dossier de ce projet est introuvable.',
  projectFileInvalid: () => 'Le fichier .scribouille/project.json est illisible. Il est laissé tel quel.',
  projectFileTooRecent: () => 'Ce projet a été modifié par une version plus récente de Scribouille.',
  tagNotFound: () => 'Ce tag n’existe plus.',
  tagExists: ({ name }) => `Le tag «\u00a0${name}\u00a0» existe déjà.`,

  notAProgram: () => 'Ce fichier n’est pas un programme que Scribouille peut lancer, ou son chemin contient des caractères illisibles.',
  // A plugin that runs one says it better: it knows which one it is.
  llmUnavailable: () => 'Ce programme n’est pas disponible sur cet ordinateur.',
  llmSignedOut: () => 'Ce programme n’est pas connecté à votre compte.',
  llmBusy: () => 'Une demande est déjà en cours.',
  llmTimedOut: () => 'Ce programme n’a pas répondu à temps.',
  llmFailed: ({ detail }) => `Ce programme a échoué\u00a0: ${detail}`,
  llmRefused: ({ detail }) => `Ce service en ligne n’a pas répondu\u00a0: ${detail || 'il ne dit pas pourquoi.'}`,

  gitUnavailable: () => 'Git n’est pas installé sur cet ordinateur. Installez-le (git-scm.com), puis relancez Scribouille.',
  gitTooOld: ({ version }) => `Git est trop ancien sur cet ordinateur (${version})\u00a0: il faut la version 2.38 ou une plus récente.`,
  gitNotLinked: () => 'Ce projet n’est pas encore lié à un dépôt GitHub.',
  gitBusy: () => 'Une autre opération avec GitHub est en cours. Attendez qu’elle se termine, puis recommencez.',
  gitUnsupported: ({ reason }) => gitLimits[reason],
  gitUnsafe: ({ setting }) =>
    `La configuration du dépôt de ce projet contient «\u00a0${setting}\u00a0», qui pourrait lancer un programme. Par prudence, Scribouille n’y touche pas. Retirez ce réglage du fichier .git/config, puis recommencez.`,
  gitFileTooLarge: ({ path }) => `«\u00a0${path}\u00a0» dépasse 100\u00a0Mo, la limite de GitHub. Sortez-le du projet, puis synchronisez à nouveau.`,
  gitSignedOut: () => 'Cet ordinateur n’est pas encore connecté à votre compte GitHub. Connectez-le avec GitHub CLI (gh auth login) ou Git Credential Manager, puis recommencez.',
  gitAccessDenied: () => 'GitHub refuse l’accès\u00a0: ce dépôt n’existe pas, ou votre compte n’y a pas droit. Vérifiez son nom et le compte connecté sur cet ordinateur.',
  gitOffline: () => 'GitHub est injoignable. Vérifiez la connexion à internet, puis recommencez.',
  gitFailed: ({ detail }) => `L’opération avec GitHub n’a pas abouti. Git a répondu\u00a0: ${detail}`,
};

/** The texts of the interface, in French: the components read them here and hold none of their own. */
export const fr = {
  appName: 'Scribouille',
  keys: {
    control: 'Ctrl',
    alt: 'Alt',
    shift: 'Maj',
    /** Those that are not a character. */
    names: { Space: 'Espace', Tab: 'Tab', Enter: 'Entrée', PageUp: 'Page préc.', PageDown: 'Page suiv.', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' },
  },

  welcomeLead: 'Une page, du texte, et rien d’autre.',
  openFolder: 'Ouvrir un dossier…',
  newProject: 'Nom du nouveau projet',
  newProjectHint: 'Un dossier de ce nom sera créé à l’endroit que vous choisirez.',
  projectNameMissing: 'Donnez un nom au projet.',
  createProject: 'Créer…',
  recentProjects: 'Projets récents',
  noRecentProject: 'Aucun projet récent.',
  closeProject: 'Fermer le projet',

  projects: {
    title: 'Changer de projet',
    switcher: (name: string) => `${name}\u00a0: changer de projet`,
    search: 'Chercher un projet',
    list: 'Projets et actions',
    others: 'Autres actions',
    none: 'Aucun projet de ce nom.',
    create: 'Nouveau projet…',
    createTitle: 'Nouveau projet',
    back: 'Retour',
    opened: (name: string) => `Projet «\u00a0${name}\u00a0» ouvert.`,
  },

  documents: 'Documents',
  documentsWidth: 'Largeur du panneau des documents',
  panelWidth: (pixels: number) => `${pixels}\u00a0pixels`,
  panelFolded: 'Panneau replié',
  showDocuments: 'Afficher les documents',
  hideDocuments: 'Masquer les documents',
  pluginsUnread: 'Les plugins n’ont pas pu être lus.',
  pluginFailed: (name: string) => `Le plugin «\u00a0${name}\u00a0» ne fonctionne pas.`,
  startedWithoutPlugins:
    'Le dernier démarrage ne s’est pas terminé. Scribouille a donc démarré sans les plugins\u00a0: ils reviendront au prochain démarrage. Si l’un d’eux bloque Scribouille, désactivez-le ou retirez-le dans les réglages, onglet «\u00a0Plugins\u00a0».',
  views: 'Affichage',
  write: 'Écrire',
  panels: 'Panneaux',
  /** The side that only the plugins fill. */
  rightPanel: 'Panneau de droite',
  rightPanelWidth: 'Largeur du panneau de droite',
  showRightPanel: 'Afficher le panneau de droite',
  hideRightPanel: 'Masquer le panneau de droite',
  showPanel: (name: string) => `Afficher le panneau «\u00a0${name}\u00a0»`,
  hidePanel: (name: string) => `Masquer le panneau «\u00a0${name}\u00a0»`,
  newDocument: 'Nouveau document',
  newPlainText: 'Nouveau texte brut',
  newFolder: 'Nouveau dossier',
  newInside: 'Nouveau document à l’intérieur',
  giveText: 'Donner un texte à ce dossier',
  nodeActions: 'Renommer, déplacer, supprimer',
  nodeMenu: (name: string) => `Actions sur «\u00a0${name}\u00a0»`,
  insideFolder: (name: string) => `Dans «\u00a0${name}\u00a0»`,
  atProjectRoot: 'À la racine du projet',
  typeNames: { markdown: 'Document', plain: 'Texte brut' },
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
    instructions:
      'Pour déplacer un élément\u00a0: appuyez sur Ctrl ou Commande et X, allez à sa destination, puis appuyez sur Ctrl ou Commande et V. Échap annule. Alt et les flèches haut et bas changent sa place dans son dossier.',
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
  viewMenu: 'Filtrer et trier',
  filterGroup: 'Afficher avec l’un de ces tags',
  sortGroup: 'Trier',
  sortFreely: 'Ordre libre',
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
  focusMode: 'Mode concentration',
  leaveFocusMode: 'Quitter le mode concentration',
  focusModeEntered: (shortcut: string) => `Mode concentration. Pour le quitter\u00a0: ${shortcut}.`,

  settings: {
    title: 'Réglages',
    close: 'Fermer les réglages',
    tabs: { appearance: 'Apparence', plugins: 'Plugins', shortcuts: 'Raccourcis' },

    appearance: {
      titles: { theme: 'Thème', textSize: 'Taille du texte', textFont: 'Police du texte' },
      names: {
        theme: { system: 'Système', light: 'Clair', dark: 'Sombre' },
        textSize: { small: 'Petite', normal: 'Normale', large: 'Grande', extraLarge: 'Très grande' },
        textFont: { serif: 'Classique', sansSerif: 'Moderne', typewriter: 'Machine à écrire' },
      },
      notSaved: {
        theme: 'Le thème n’a pas pu être enregistré.',
        textSize: 'La taille du texte n’a pas pu être enregistrée.',
        textFont: 'La police du texte n’a pas pu être enregistrée.',
      },
      sample: 'Le train partit à l’heure, et personne ne vit Jeanne descendre.',
    },

    plugins: {
      installed: 'Installés',
      about: 'Un plugin peut lire et modifier les documents du projet ouvert. Scribouille ne lance que ceux que l’auteur de Scribouille a signés.',
      reloads: 'Après un changement, la fenêtre se recharge\u00a0: vos textes sont enregistrés avant, et ce que les plugins étaient en train de faire s’arrête.',
      reading: 'Lecture des plugins…',
      unread: 'Les plugins n’ont pas pu être lus.',
      none: 'Aucun plugin n’est installé.',
      version: (version: string) => `version ${version}`,
      size: (bytes: number) => `${Math.max(1, Math.round(bytes / 1000)).toLocaleString('fr-FR')}\u00a0ko`,
      on: 'Activé',
      off: 'Désactivé',
      refused: pluginRefused,
      can: (needs: PluginNeed[]) => `Il peut aussi ${pluginCan(needs)}.`,

      catalogue: 'Catalogue',
      asksGithub: 'Le catalogue est sur GitHub. Scribouille ne le lit que quand vous le demandez ici.',
      open: 'Voir le catalogue',
      openAgain: 'Actualiser le catalogue',
      opening: 'Chargement du catalogue…',
      opened: (count: number) => (count > 1 ? `${count}\u00a0plugins dans le catalogue.` : `${count}\u00a0plugin dans le catalogue.`),
      empty: 'Aucun plugin n’est encore publié.',
      unopened: 'Le catalogue n’a pas pu être lu.',
      upToDate: 'Installé',

      install: 'Installer',
      installAgain: 'Installer à nouveau',
      update: 'Mettre à jour',
      remove: 'Retirer',

      installing: (name: string) => `Installation de «\u00a0${name}\u00a0»…`,
      removing: (name: string) => `Retrait de «\u00a0${name}\u00a0»…`,
      turning: (name: string, on: boolean) => (on ? `Activation de «\u00a0${name}\u00a0»…` : `Désactivation de «\u00a0${name}\u00a0»…`),
      wasInstalled: (name: string, version: string) => `«\u00a0${name}\u00a0» ${version} est installé.`,
      wasRemoved: (name: string) => `«\u00a0${name}\u00a0» est retiré. Vos documents n’ont pas changé.`,
      wasTurned: (name: string, on: boolean) => (on ? `«\u00a0${name}\u00a0» est activé.` : `«\u00a0${name}\u00a0» est désactivé.`),
      notChanged: 'Rien n’a changé.',
      unsaved: 'Un de vos textes n’a pas pu être enregistré. Fermez les réglages pour voir lequel, puis recommencez.',
      llmBusy: 'Un plugin se sert encore d’un programme d’IA. Attendez sa fin ou arrêtez-le, puis recommencez.',

      removeTitle: (name: string) => `Retirer «\u00a0${name}\u00a0»\u00a0?`,
      removeKeeps: 'Aucun document n’est supprimé ni modifié. Ceux que seul ce plugin sait ouvrir restent dans le projet, et s’ouvriront à nouveau si vous le réinstallez.',
      updateTitle: (name: string) => `Mettre à jour «\u00a0${name}\u00a0»\u00a0?`,
      updateAsks: (needs: PluginNeed[]) => `Sa nouvelle version demande plus qu’avant\u00a0: elle peut aussi ${pluginCan(needs)}.`,
    },

    /** By what they do: the names of the commands are those of shortcut-list.ts. */
    shortcuts: {
      plugins: {
        /** « Scénario », le nom d’un type de document. */
        ofType: (label: string) => `Mise en forme\u00a0: ${label.toLocaleLowerCase('fr')}`,
        /** « Autre chose » a déjà ces touches. */
        refused: (name: string) => `Refusé\u00a0: «\u00a0${name}\u00a0» a déjà ce raccourci.`,
        inPanel: 'Ces touches agissent quand le clavier est dans ce panneau.',
        others: { copy: 'Copier', cut: 'Couper', paste: 'Coller', place: 'Changer la place dans le dossier', toolbar: 'Barre de mise en forme' },
      },
      titles: { window: 'Fenêtre', text: 'Texte', document: 'Mise en forme d’un document' },
      window: {
        projects: 'Changer de projet',
        settings: 'Ouvrir les réglages',
        focusMode: 'Mode concentration',
        documents: 'Afficher ou masquer les documents',
        rightPanel: 'Afficher ou masquer le panneau de droite',
      },
      tabs: { save: 'Enregistrer tout de suite', close: 'Fermer le document', next: 'Document suivant', previous: 'Document précédent' },
      text: { 'undo': 'Annuler', 'redo': 'Rétablir', 'select-all': 'Tout sélectionner' },
      textNote: 'Dans une liste, Tab sert à écrire. Pour quitter le texte au clavier\u00a0: Échap, puis Tab. Alt+F10 mène à la barre de mise en forme.',
      document: {
        'bold': 'Gras',
        'italic': 'Italique',
        'strike': 'Barré',
        'code': 'Code',
        'link': 'Lien',
        'unlink': 'Retirer le lien',
        'heading-1': 'Titre 1',
        'heading-2': 'Titre 2',
        'heading-3': 'Titre 3',
        'paragraph': 'Paragraphe ordinaire',
        'bullet-list': 'Liste à puces',
        'ordered-list': 'Liste numérotée',
        'task-list-item': 'Liste de tâches',
        'toggle-task': 'Cocher la tâche',
        'sink-list-item': 'Décaler dans la liste',
        'lift-list-item': 'Revenir dans la liste',
        'blockquote': 'Citation',
        'code-block': 'Bloc de code',
        'hard-break': 'Aller à la ligne sans changer de paragraphe',
      },
    },
  },

  /** A sentence that says what failed, before the text of the error. */
  settingsUnread: 'Vos réglages n’ont pas pu être lus.',
  recentUnread: 'La liste des projets récents n’a pas pu être lue.',
  reopenFailed: (name?: string) => (name ? `Le projet «\u00a0${name}\u00a0» n’a pas pu être rouvert.` : 'Le dernier projet n’a pas pu être rouvert.'),
  closeFailed: 'Le projet n’a pas pu être fermé.',
  errorPrefix: 'Erreur\u00a0:',
  dismiss: 'Fermer le message',

  openDocuments: 'Documents ouverts',
  closeDocument: (name: string) => `Fermer «\u00a0${name}\u00a0»`,
  documentUnsaved: 'non enregistré',
  documentSaved: (name: string) => `«\u00a0${name}\u00a0» est enregistré.`,
  documentInTrouble: 'à vérifier',
  wordCount: (count: number) => `${count.toLocaleString('fr-FR')}\u00a0${count > 1 ? 'mots' : 'mot'}`,
  /** Why the button of a panel of a plugin does nothing. */
  panelNeedsText: 'Le texte de ce document n’est pas affiché.',
  noDocument: 'Aucun document ouvert.',
  noDocumentHint: 'Choisissez-en un dans le projet pour écrire.',
  /** « Scénario », the name of an official plugin. */
  pluginNeeded: (name: string) => `Ce document a besoin du plugin «\u00a0${name}\u00a0».`,
  pluginNeededHint: 'Installez-le ou activez-le dans les réglages. D’ici là, le document reste dans le projet, tel quel.',
  seePlugins: 'Voir les plugins',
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
