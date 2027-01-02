export const fr = {
  view: 'Colonnes',
  empty: 'Ce projet n’a pas encore de document.',
  emptyHint: 'Créez le premier à côté de l’arborescence\u00a0: il aura sa carte ici.',
  unread: 'Les colonnes n’ont pas pu être mises à jour.',
  tags: (names: string[]) => `tags\u00a0: ${names.join(', ')}`,
  /** Why a card has no text. */
  noText: 'Ce dossier n’a pas de texte.',
  emptyText: 'Ce document est vide.',
  notReadable: 'Ce fichier ne peut pas être lu ici.',
  pluginNeeded: (name: string) => `Le plugin «\u00a0${name}\u00a0» permet de le lire.`,
  /** What waits for the user in a document: its tab says it all. */
  waits: 'Ce document attend votre choix. Ouvrez-le pour décider.',
  notSaved: 'Ce texte n’est pas encore enregistré. Ouvrez-le pour savoir pourquoi.',
};
