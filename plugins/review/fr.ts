import type { Action, CommandError, ProviderId } from '../../src/backend/generated';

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

/** What to do in a terminal to connect a program to an account. */
const signIn: Partial<Record<ProviderId, string>> = {
  claude: 'tapez «\u00a0claude\u00a0», puis «\u00a0/login\u00a0», et connectez-vous',
  codex: 'tapez «\u00a0codex login\u00a0», et connectez-vous',
  antigravity: 'tapez «\u00a0agy login\u00a0», et connectez-vous',
};

/** Those where the program has a name. The application has a text for each of the others. */
const errors: { [Code in CommandError['code']]?: (error: Extract<CommandError, { code: Code }>) => string } = {
  llmUnavailable: ({ provider }) => `${providers[provider]} n’est pas disponible sur cet ordinateur.`,
  llmSignedOut: ({ provider }) =>
    `${providers[provider]} n’est pas connecté à votre compte. Ouvrez un terminal (sur Windows, PowerShell), ${signIn[provider] ?? 'et connectez-y ce programme'}. Revenez ensuite ici, et recommencez.`,
  llmTimedOut: ({ provider }) => `${providers[provider]} n’a pas répondu à temps.`,
  llmFailed: ({ provider, detail }) => `${providers[provider]} a échoué\u00a0: ${detail}`,
};

/** What is wrong, as the backend rejects with it, or as the event of a run has it. */
export const errorOf = (reason: unknown) => ((reason as { details?: CommandError } | undefined)?.details ?? reason) as CommandError | undefined;

/** Undefined: the application says it. */
export const programError = (reason: unknown) => {
  const error = errorOf(reason);
  return error && (errors[error.code] as ((error: CommandError) => string) | undefined)?.(error);
};

const wordCount = (count: number) => `${count.toLocaleString('fr-FR')}\u00a0${count > 1 ? 'mots' : 'mot'}`;

/** What the plugin says. */
export const fr = {
  wordCount,
  close: 'Fermer',
  region: 'Relecture',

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

  settings: {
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
};
