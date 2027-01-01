/** What the plugin says. The player itself is in English, but for its line in the bar. */
export const fr = {
  line: { player: 'Lecteur', previous: 'Morceau précédent', play: 'Lire', pause: 'Pause', next: 'Morceau suivant', noTrack: 'Aucun morceau' },
  trackFailed: (message: string) => `Le morceau n’a pas pu être lu. Message du lecteur\u00a0: ${message}`,
  waiting: 'Le lecteur de musique se prépare…',
  volume: 'Volume',
  percent: (value: number) => `${value}\u00a0%`,
  speed: 'Vitesse de lecture',
  times: (value: number) => `${value.toLocaleString('fr-FR')}\u00a0×`,
  time: 'Durée affichée',
  elapsed: 'Temps écoulé',
  remaining: 'Temps restant',
  mediaKeys: 'Les touches multimédias du clavier agissent partout où le système les transmet.',
  about: (version: string) => `Lecteur mPlay3r ${version}, licence PolyForm Noncommercial 1.0.0.`,
};
