import type { ErrorTexts } from '../backend/errors';
import type { Action, GitLimit, PluginNeed, PluginRefusal, ProviderId } from '../backend/generated';

const providers: Record<ProviderId, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  ollama: 'Ollama',
  custom: 'La commande personnalisée',
};

/** What a request does, as a name: the start of what is said of it. */
const reviewActions: Record<Action['kind'], string> = { clean: 'Nettoyage', improve: 'Amélioration', modify: 'Modification' };

const passages = (count: number) => `${count.toLocaleString('fr-FR')}\u00a0${count > 1 ? 'passages' : 'passage'}`;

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
  llm: 'lancer votre programme d’IA sur cet ordinateur',
  git: 'synchroniser le projet avec GitHub',
  music: 'lire les fichiers audio que vous choisissez',
};

const pluginCan = (needs: PluginNeed[]) => new Intl.ListFormat('fr').format(needs.map(need => pluginNeeds[need]));

/** What to do in a terminal to connect a program to an account. */
const signIn: Partial<Record<ProviderId, string>> = {
  claude: 'tapez «\u00a0claude\u00a0», puis «\u00a0/login\u00a0», et connectez-vous',
  codex: 'tapez «\u00a0codex login\u00a0», et connectez-vous',
  antigravity: 'tapez «\u00a0agy login\u00a0», et connectez-vous',
};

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
  llmUnavailable: ({ provider }) => `${providers[provider]} n’est pas disponible sur cet ordinateur.`,
  llmSignedOut: ({ provider }) =>
    `${providers[provider]} n’est pas connecté à votre compte. Ouvrez un terminal (sur Windows, PowerShell), ${signIn[provider] ?? 'et connectez-y ce programme'}. Revenez ensuite ici, et recommencez.`,
  llmBusy: () => 'Une demande est déjà en cours.',
  llmTimedOut: ({ provider }) => `${providers[provider]} n’a pas répondu à temps.`,
  llmFailed: ({ provider, detail }) => `${providers[provider]} a échoué\u00a0: ${detail}`,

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
  showPanel: (name: string) => `Afficher le panneau «\u00a0${name}\u00a0»`,
  hidePanel: (name: string) => `Masquer le panneau «\u00a0${name}\u00a0»`,
  newDocument: 'Nouveau document',
  newScreenplay: 'Nouveau scénario',
  newPlainText: 'Nouveau texte brut',
  newFolder: 'Nouveau dossier',
  newInside: 'Nouveau document à l’intérieur',
  giveText: 'Donner un texte à ce dossier',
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
  music: 'Musique',
  musicWidth: 'Largeur du panneau de la musique',
  showMusic: 'Afficher la musique',
  hideMusic: 'Masquer la musique',
  /** The line of the bar. The rest of the player is in English. */
  player: {
    player: 'Musique',
    previous: 'Morceau précédent',
    play: 'Lire',
    pause: 'Pause',
    next: 'Morceau suivant',
    noTrack: 'Aucun morceau',
  },
  trackFailed: (message: string) => `Le morceau n’a pas pu être lu. Message du lecteur\u00a0: ${message}`,

  focusMode: 'Mode concentration',
  leaveFocusMode: 'Quitter le mode concentration',
  focusModeEntered: (shortcut: string) => `Mode concentration. Pour le quitter\u00a0: ${shortcut}.`,

  settings: {
    title: 'Réglages',
    close: 'Fermer les réglages',
    tabs: { appearance: 'Apparence', ai: 'IA', sound: 'Son', data: 'Données', plugins: 'Plugins', shortcuts: 'Raccourcis' },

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
      screenplayFont: 'Les scénarios gardent la police du métier.',
    },

    sound: {
      waiting: 'Le lecteur de musique se prépare…',
      volume: 'Volume',
      percent: (value: number) => `${value}\u00a0%`,
      speed: 'Vitesse de lecture',
      times: (value: number) => `${value.toLocaleString('fr-FR')}\u00a0×`,
      time: 'Durée affichée',
      elapsed: 'Temps écoulé',
      remaining: 'Temps restant',
      about: (version: string) => `Lecteur mPlay3r ${version}, licence PolyForm Noncommercial 1.0.0.`,
    },

    data: {
      files: 'Vos textes',
      whereTheyAre: 'Ce sont des fichiers ordinaires, dans le dossier du projet, sur cet ordinateur.',
      noProject: 'Aucun projet n’est ouvert. Ouvrez-en un pour le lier à un dépôt GitHub.',
      notLinked: (name: string) => `«\u00a0${name}\u00a0» n’est lié à aucun dépôt GitHub.`,
      link: 'Lier à un dépôt…',
      changeRepository: 'Changer de dépôt…',
      state: 'État',
      whereToSync: 'Pour synchroniser, utilisez le bouton en bas du panneau des documents.',
      connection: 'Connexion à GitHub',
    },

    plugins: {
      installed: 'Installés',
      about: 'Un plugin peut lire et modifier les documents du projet ouvert. Scribouille ne lance que ceux que l’auteur de Scribouille a signés.',
      reloads: 'Après un changement, la fenêtre se recharge\u00a0: vos textes sont enregistrés avant, la musique s’arrête, et une relecture qui attend votre réponse est perdue.',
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
      llmBusy: 'Une relecture est en cours. Attendez sa fin ou arrêtez-la, puis recommencez.',

      removeTitle: (name: string) => `Retirer «\u00a0${name}\u00a0»\u00a0?`,
      removeKeeps: 'Aucun document n’est supprimé ni modifié. Ceux que seul ce plugin sait ouvrir restent dans le projet, et s’ouvriront à nouveau si vous le réinstallez.',
      updateTitle: (name: string) => `Mettre à jour «\u00a0${name}\u00a0»\u00a0?`,
      updateAsks: (needs: PluginNeed[]) => `Sa nouvelle version demande plus qu’avant\u00a0: elle peut aussi ${pluginCan(needs)}.`,
    },

    /** By what they do: the names of the commands are those of shortcut-list.ts. */
    shortcuts: {
      plugins: {
        /** « Autre chose » a déjà ces touches. */
        refused: (name: string) => `Refusé\u00a0: «\u00a0${name}\u00a0» a déjà ce raccourci.`,
        others: { copy: 'Copier', cut: 'Couper', paste: 'Coller', place: 'Changer la place dans le dossier', toolbar: 'Barre de mise en forme' },
      },
      titles: { window: 'Fenêtre', text: 'Texte', document: 'Mise en forme d’un document', screenplay: 'Mise en forme d’un scénario', music: 'Musique', ai: 'IA' },
      window: {
        projects: 'Changer de projet',
        settings: 'Ouvrir les réglages',
        focusMode: 'Mode concentration',
        documents: 'Afficher ou masquer les documents',
        music: 'Afficher ou masquer la musique',
      },
      tabs: { save: 'Enregistrer tout de suite', close: 'Fermer le document', next: 'Document suivant', previous: 'Document précédent' },
      text: { 'undo': 'Annuler', 'redo': 'Rétablir', 'select-all': 'Tout sélectionner' },
      textNote: 'Dans une liste ou un scénario, Tab sert à écrire. Pour quitter le texte au clavier\u00a0: Échap, puis Tab. Alt+F10 mène à la barre de mise en forme.',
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
      screenplay: {
        'scene-heading': 'Intitulé de scène',
        'action': 'Action',
        'character': 'Personnage',
        'parenthetical': 'Didascalie',
        'dialogue': 'Dialogue',
        'transition': 'Transition',
        'bold': 'Gras',
        'italic': 'Italique',
        'underline': 'Souligné',
        'hard-break': 'Aller à la ligne dans le même élément',
      },
      screenplayNote: 'Entrée et Tab passent aussi à l’élément qui suit d’habitude.',
      player: {
        toggle: 'Lire ou mettre en pause',
        play: 'Lire',
        stop: 'Arrêter',
        previous: 'Morceau précédent',
        next: 'Morceau suivant',
        shuffle: 'Lecture aléatoire',
        repeat: 'Répéter',
        mute: 'Couper le son',
        seek: 'Reculer ou avancer de 5\u00a0secondes',
        volume: 'Baisser ou monter le volume',
      },
      musicNote: 'Ces touches agissent quand le clavier est dans le panneau de la musique. Les touches multimédias, partout où le système les transmet.',
      ai: { review: 'Relire la sélection ou le document' },
    },

    programFailed: 'Les programmes n’ont pas pu être cherchés.',
    programChosen: (id: ProviderId) => `${providers[id]} relira vos textes.`,

    command: 'Commande personnalisée',
    commandHint: 'Pour confier vos textes à un autre programme.',
    commandGives: 'Le programme reçoit la consigne et le texte sur son entrée standard. Il doit écrire le texte corrigé, et rien d’autre, sur sa sortie standard.',
    noPassword: 'Ils sont gardés en clair dans les réglages\u00a0: n’y mettez pas de mot de passe.',
    addCommand: 'Ajouter une commande…',
    replaceCommand: 'Remplacer la commande…',
    argumentsField: 'Arguments, un par ligne (facultatif)',
    argumentsHint: 'Sans guillemets autour. Les lignes vides ne comptent pas.',
    chooseProgram: 'Choisir le programme…',
    program: 'Programme',
    arguments: 'Arguments',
    noArgument: 'Aucun argument',
    commandGone: 'Ce programme n’est plus à cet endroit, ou ne peut plus être lancé. Remettez-le, ou remplacez la commande.',
    tooLong:
      'Scribouille doit pouvoir vous montrer la commande entière avant votre accord, et celle-ci est trop longue. Raccourcissez les arguments, ou mettez-les dans un script.',
    commandNotSaved: 'La commande n’a pas changé.',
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

  /** The text cleaned, improved or modified by an LLM: its proposal is read, then accepted or refused. */
  review: {
    region: 'Relecture',
    open: 'Nettoyer, améliorer ou modifier le texte',

    selection: (words: string) => `La sélection\u00a0: ${words}`,
    document: (words: string) => `Tout le document\u00a0: ${words}`,
    empty: 'Ce document est vide\u00a0: il n’y a encore rien à relire.',
    readonly: 'Ce document est en lecture seule dans cette vue\u00a0: rien ne peut y être remplacé.',
    clean: 'Nettoyer',
    cleanHint: 'Corriger l’orthographe, la ponctuation et la typographie, sans toucher au style.',
    improve: 'Améliorer',
    improveHint: 'Rendre le texte plus clair et plus fluide, sans changer ce qu’il dit.',
    modify: 'Modifier',
    instruction: 'Ou dites ce qu’il faut changer',
    instructionHint: 'Par exemple\u00a0: passe ce passage au présent.',
    instructionMissing: 'Dites d’abord ce qu’il faut changer.',
    nothingYet: 'Vous verrez les changements avant de les accepter.',

    programTitle: 'Quel programme relit vos textes\u00a0?',
    programIntro: 'Scribouille confie le texte à un programme installé sur cet ordinateur. Vous pourrez en changer ici.',
    programGone: (name: string) => `${name} n’est plus disponible sur cet ordinateur.`,
    noProgram: 'Aucun de ces programmes n’est installé sur cet ordinateur. Installez-en un et connectez-le à votre compte, puis revenez ici.',
    orSettings: 'Vous pouvez aussi en choisir un autre dans les réglages.',
    looking: 'Recherche des programmes…',
    programs: providers,
    /** Where the text goes. */
    destinations: {
      claude: 'Le texte est envoyé à Anthropic.',
      codex: 'Le texte est envoyé à OpenAI.',
      antigravity: 'Le texte est envoyé à Google. Antigravity en garde aussi une copie sur cet ordinateur (~/.gemini/antigravity-cli).',
      ollama: 'Le texte reste sur cet ordinateur.',
      custom: 'Le texte va là où votre commande l’envoie.',
    } satisfies Record<ProviderId, string>,
    notInstalled: 'non installé',
    currentProgram: 'choisi',
    with: (id: ProviderId) => (id === 'custom' ? 'Avec la commande personnalisée.' : `Avec ${providers[id]}.`),
    changeProgram: 'Changer de programme',
    programNotSaved: 'Le choix du programme n’a pas pu être enregistré.',

    /** `name`: the document, when it is not the one that is read. */
    title: (kind: Action['kind'], isPart: boolean, name?: string) =>
      `${reviewActions[kind]} ${name ? `${isPart ? 'd’un passage ' : ''}de «\u00a0${name}\u00a0»` : isPart ? 'de la sélection' : 'du document'}`,
    by: (id: ProviderId) => (id === 'custom' ? 'par la commande personnalisée' : `par ${providers[id]}`),
    started: (title: string) => `${title} en cours. Vous pouvez continuer à écrire.`,
    waiting: 'en attente de la réponse',
    waitingFor: (seconds: number) => `en attente de la réponse depuis ${seconds < 60 ? `${seconds}\u00a0s` : `${Math.floor(seconds / 60)}\u00a0min`}`,
    /** Codex. */
    waitingWhole: 'la réponse viendra en une fois',
    received: (words: string) => `${words} reçus`,
    stop: 'Arrêter',
    stopped: 'La demande est arrêtée. Le texte n’a pas changé.',
    stopFailed: 'Le programme n’a peut-être pas pu être arrêté.',
    ready: (title: string, count: number) => `${title}\u00a0: ${passages(count)} à relire.`,
    same: (title: string) => `${title}\u00a0: rien à changer.`,
    failed: (title: string, message: string) => `${title}\u00a0: ${message}`,
    see: 'Voir les différences',
    again: 'Recommencer',

    differences: 'Différences',
    legend: { removed: 'retiré', added: 'ajouté' },
    /** Read before a passage. */
    removed: 'Retiré\u00a0:',
    added: 'Ajouté\u00a0:',
    /** Read after it, when the text goes on. */
    end: 'Fin.',
    sameLines: (count: number) => `… ${passages(count)} sans changement …`,
    shortened: (before: string, after: string) =>
      `La proposition est bien plus courte que le texte\u00a0: ${after} au lieu de ${before}. La réponse a peut-être été coupée. Vérifiez la fin.`,
    lost: (line: string) =>
      `La mise en forme de ce document ne peut pas garder toute la proposition telle quelle, à partir de «\u00a0${line}\u00a0». Vous voyez le texte tel qu’il sera écrit.`,
    kept: (count: number) =>
      count > 1
        ? `Vous avez changé ${passages(count)} pendant la relecture\u00a0: votre version y reste.`
        : 'Vous avez changé un passage pendant la relecture\u00a0: votre version y reste.',
    updated: 'Le texte vient de changer. Les différences sont à jour\u00a0: relisez-les avant d’accepter.',
    stale: 'Le passage n’est plus tel qu’il a été relu\u00a0: il a changé, ou il est affiché dans l’autre vue. Rien n’a été remplacé.',
    noLongerWritable: 'Ce document est maintenant en lecture seule dans cette vue. Rien n’a été remplacé.',
    nothingLeft: 'Il ne reste rien à changer dans le texte.',
    accept: 'Accepter',
    refuse: 'Refuser',
    back: 'Revenir au texte',
    copy: 'Copier la proposition',
    copied: 'La proposition est copiée.',
    accepted: (shortcut: string) => `Le texte est remplacé. Pour revenir en arrière\u00a0: ${shortcut}.`,
    refused: 'La proposition est refusée. Le texte n’a pas changé.',
  },

  /** The synchronisation with GitHub. */
  github: {
    region: 'Synchronisation avec GitHub',
    offer: 'Synchroniser avec GitHub…',
    sync: 'Synchroniser',
    syncing: 'Synchronisation…',
    started: 'Synchronisation en cours.',
    done: 'Synchronisation terminée.',
    change: 'Changer de dépôt',
    repository: (name: string) => `Dépôt\u00a0: ${name}`,
    saving: 'Enregistrement de vos textes…',
    steps: {
      clone: 'Récupération depuis GitHub…',
      commit: 'Préparation de vos textes…',
      pull: 'Réception depuis GitHub…',
      push: 'Envoi vers GitHub…',
    },
    percent: (step: string, percent: number) => `${step} ${percent}\u00a0%`,
    nothingToSend: 'Rien à envoyer.',
    upToDate: 'Tout est à jour sur GitHub.',
    toSend: 'Des changements à envoyer.',
    toReceive: 'Des changements à recevoir.',
    toExchange: 'Des changements à envoyer et à recevoir.',
    waiting: (count: number) => (count > 1 ? `${count}\u00a0documents attendent votre choix.` : 'Un document attend votre choix.'),
    notSaved: 'La synchronisation n’a pas commencé\u00a0: un document n’est pas encore enregistré.',
    safeHere: 'Vos textes sont à l’abri sur cet ordinateur.',
    whatToDo: 'Que faire\u00a0?',
    choices: 'À choisir',
    kinds: { bothChanged: 'modifié des deux côtés', removedHere: 'supprimé ici, modifié sur GitHub', removedThere: 'supprimé sur GitHub, modifié ici' },
    later: 'Plus tard',
    close: 'Fermer',

    linkTitle: 'Synchroniser avec GitHub',
    field: 'Dépôt GitHub',
    fieldHint: 'propriétaire/nom, ou l’adresse copiée depuis GitHub.',
    fieldMissing: 'Indiquez le dépôt.',
    fieldInvalid: 'Ce n’est ni un dépôt (propriétaire/nom) ni une adresse de GitHub.',
    everythingSent: 'Tous les documents du projet y seront envoyés à chaque synchronisation.',
    publicRepository: 'Dans un dépôt public, tout le monde peut les lire.',
    mustExist: 'Le dépôt doit déjà exister sur GitHub.',
    choicesDropped: 'Des documents attendent votre choix. Avec un autre dépôt, ils n’attendront plus\u00a0: votre version reste ici, l’autre reste seulement dans l’ancien.',
    createSummary: 'Créer un dépôt vide et privé',
    createSteps: [
      'Sur github.com, connectez-vous à votre compte.',
      'Cliquez sur «\u00a0+\u00a0» en haut à droite, puis sur «\u00a0New repository\u00a0».',
      'Donnez-lui un nom et choisissez «\u00a0Private\u00a0». N’ajoutez aucun fichier (ni README, ni .gitignore, ni licence).',
      'Cliquez sur «\u00a0Create repository\u00a0», puis copiez ici l’adresse de la page.',
    ],
    foreign: 'Ce projet est lié à un dépôt qui n’est pas sur GitHub. Le lier ici remplacera ce lien.',
    link: 'Lier…',
    linked: (name: string) => `Le projet est lié à ${name}.`,
    firstSync: 'Rien n’a encore été envoyé. Synchroniser maintenant\u00a0?',

    cloneOffer: 'Récupérer un projet depuis GitHub…',
    cloneTitle: 'Récupérer un projet depuis GitHub',
    cloneWhere: 'Il sera créé dans un nouveau dossier, à l’endroit que vous choisirez.',
    clone: 'Récupérer…',
    cloneStarted: 'Récupération en cours.',
    cloneExists: (name: string) =>
      `Un dossier «\u00a0${name}\u00a0» existe déjà à cet endroit. Choisissez un autre endroit, ou ouvrez ce dossier avec «\u00a0Ouvrir un dossier…\u00a0».`,

    help: {
      title: 'Synchroniser avec GitHub',
      titles: { signedOut: 'Connecter cet ordinateur à GitHub', install: 'Installer Git' },
      signedOutIntro: 'Scribouille utilise la connexion à GitHub de cet ordinateur, et ne vous demande jamais de mot de passe.',
      cliTitle: 'Avec GitHub CLI',
      cliSteps: [
        'Installez GitHub CLI depuis cli.github.com.',
        'Ouvrez un terminal (sur Windows, PowerShell) et tapez\u00a0: gh auth login',
        'Choisissez «\u00a0GitHub.com\u00a0», puis «\u00a0HTTPS\u00a0», répondez «\u00a0Yes\u00a0», et connectez-vous avec le navigateur.',
      ],
      again: 'Revenez ici, et recommencez.',
      windowsTitle: 'Sur Windows, sans rien taper',
      windowsText:
        'Git pour Windows contient Git Credential Manager\u00a0: une fenêtre de connexion à GitHub s’ouvre à la synchronisation. Si elle ne s’ouvre pas, réinstallez Git depuis git-scm.com.',
      installIntro: 'La synchronisation utilise Git, un programme gratuit, dans sa version 2.38 ou une plus récente.',
      installSystems: [
        'Windows\u00a0: téléchargez-le sur git-scm.com et gardez les choix proposés.',
        'macOS\u00a0: ouvrez le Terminal et tapez\u00a0: xcode-select --install',
        'Linux\u00a0: installez le paquet «\u00a0git\u00a0» avec le gestionnaire de paquets.',
      ],
      installEnd: 'Relancez ensuite Scribouille.',
    },

    choice: {
      title: (name: string) => `Deux versions de «\u00a0${name}\u00a0»`,
      removedTitle: (name: string) => `«\u00a0${name}\u00a0», supprimé d’un côté`,
      intro: {
        bothChanged: 'Ce document a été modifié sur cet ordinateur et sur GitHub. Que gardez-vous\u00a0?',
        removedHere: 'Vous avez supprimé ou déplacé ce document ici, et il a été modifié sur GitHub. Que gardez-vous\u00a0?',
        removedThere: 'Ce document a été supprimé ou déplacé sur GitHub, et vous l’avez modifié ici. Que gardez-vous\u00a0?',
      },
      loading: 'Lecture des deux versions…',
      notSaved: 'Un document n’est pas encore enregistré. Fermez cette fenêtre, réglez-le, puis revenez choisir.',
      here: 'Sur cet ordinateur',
      there: 'Sur GitHub',
      comparison: 'Ce qui diffère entre les deux versions',
      changed: 'modifié',
      changedOn: (date: string) => `modifié le ${date}`,
      removed: 'supprimé',
      removedOn: (date: string) => `supprimé le ${date}`,
      noPreview: 'Scribouille ne peut pas montrer le contenu de ce fichier.',
      identical: 'Les deux textes ont les mêmes lignes\u00a0: seule leur présentation dans le fichier diffère.',
      nothing: '(rien)',
      sameLines: (count: number) => `… ${count}\u00a0lignes identiques …`,
      kept: 'La version que vous écartez reste dans l’historique du dépôt sur GitHub.',
      keepMine: 'Garder ma version',
      keepTheirs: 'Garder celle de GitHub',
      keepBoth: 'Garder les deux',
      keepRemoved: 'Laisser supprimé',
      restore: 'Reprendre celle de GitHub',
      removeToo: 'Supprimer ici aussi',
      confirmRemoveHere: (name: string) => `Retirer «\u00a0${name}\u00a0» de cet ordinateur\u00a0?`,
      confirmRemoveThere: (name: string) => `Supprimer «\u00a0${name}\u00a0» aussi sur GitHub\u00a0?`,
      confirmText: 'Le document ne sera plus dans le projet. L’historique du dépôt sur GitHub en garde une copie.',
      remove: 'Supprimer',
      otherName: (number: number) => (number === 1 ? 'autre version' : `autre version ${number}`),
      noCopy: 'La version de GitHub n’a pas pu être copiée.',
      copyMade: (name: string) => `La version de GitHub est dans «\u00a0${name}\u00a0».`,
      copyKept: (name: string) => `La version de GitHub est déjà copiée dans «\u00a0${name}\u00a0»\u00a0: choisissez «\u00a0Garder les deux\u00a0» pour terminer.`,
    },
  },
};
