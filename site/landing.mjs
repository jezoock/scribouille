// The landing page.
import { scribble } from './scribble.mjs';

export const landing = async ({ version, repository, image }) => {
  const download = `${repository}/releases/latest`;
  const html = `
<section class="site-opening">
  <svg class="site-opening__line" viewBox="0 0 4000 350" preserveAspectRatio="xMinYMax slice" aria-hidden="true"><path pathLength="1" d="${scribble()}" /></svg>
  <h1>Écrire, et ne faire que cela.</h1>
  <div class="site-opening__more">
    <p>Scribouille est une application de bureau pour écrire : des romans, des articles, des scénarios. Vos textes restent des fichiers à vous, dans un dossier à vous.</p>
    <p class="site-actions"><a class="site-button" href="${download}">Télécharger Scribouille</a> <a href="guide/index.html">Lire le guide</a></p>
    <p class="site-small">Version ${version}, gratuite, pour Windows et pour Debian ou Ubuntu. Usage non commercial.</p>
  </div>
</section>

<figure class="site-window">${await image('ecrire', 'La fenêtre de Scribouille : les chapitres d’un roman à gauche, le texte au milieu, une ligne de musique en haut.', { narrow: 'ecrire-etroit', lazy: false })}</figure>

<section class="site-night">
  <div class="site-night__text">
    <h2>Quand la phrase vient, tout le reste s’en va</h2>
    <p>Le mode concentration ne garde que la page. Un raccourci pour entrer, le même pour sortir. Rien à enregistrer : c’est déjà fait.</p>
  </div>
  ${await image('concentration', 'Le mode concentration, en sombre : une page de roman et rien autour.', { narrow: 'concentration-etroit', night: true })}
</section>

<section class="site-part --files">
  <div>
    <h2>Un dossier, des fichiers</h2>
    <p>Un projet est un dossier de votre ordinateur. Rien n’est importé, rien n’est enfermé : vos chapitres sont en Markdown, vos scénarios en Fountain, et n’importe quel éditeur sait les lire.</p>
    <p>Rangez-les dans un arbre, donnez-leur des tags, retrouvez d’un clic tout ce qui est à relire. Ce que vous supprimez va dans la corbeille.</p>
    <p>Vous écrivez sur deux ordinateurs ? Un bouton <a href="guide/synchroniser.html">synchronise le projet avec GitHub</a>. Si un texte a changé des deux côtés, vous voyez les deux versions, et vous choisissez.</p>
  </div>
  <figure>${await image('documents', 'Le panneau des documents : les chapitres et les notes, avec des pastilles de couleur pour les tags.')}</figure>
</section>

<section class="site-part --review">
  <div>
    <h2>Un relecteur qui propose, et n’impose rien</h2>
    <p>Orthographe, ponctuation, style, ou une consigne à vous : un LLM relit un passage, et Scribouille montre chaque mot retiré et chaque mot ajouté. Rien ne change avant que vous acceptiez.</p>
  </div>
  <figure class="site-window">${await image('relecture', 'La relecture d’un chapitre : les mots retirés sont barrés, les mots ajoutés soulignés, avec les boutons Accepter et Refuser.')}</figure>
  <div class="site-where">
    <h3>Où va votre texte</h3>
    <p>Scribouille n’a pas de LLM. Elle passe le texte à un programme que vous avez installé et choisi, et qui l’envoie où il doit. Sans demande de votre part, rien ne part.</p>
    <dl>
      <div><dt>Claude Code</dt><dd>chez Anthropic</dd></div>
      <div><dt>Codex</dt><dd>chez OpenAI</dd></div>
      <div><dt>Antigravity</dt><dd>chez Google</dd></div>
      <div><dt>Ollama</dt><dd>nulle part, il reste sur l’ordinateur</dd></div>
    </dl>
    <p><a href="guide/relecture.html">Comment marche la relecture</a></p>
  </div>
</section>

<section class="site-part --music">
  <figure>${await image('lecteur', 'Le panneau de la musique : le morceau en cours, le volume, et la liste de lecture.')}</figure>
  <div>
    <h2>De la musique, sans changer de fenêtre</h2>
    <p>Vos morceaux, ceux de votre ordinateur, à portée d’une ligne en haut de la page. Lire, mettre en pause, passer au suivant : le curseur ne quitte pas le texte.</p>
    <p>Le <a href="guide/musique.html">lecteur complet</a>, avec sa liste et son égaliseur, est dans un panneau que vous ouvrez quand vous en avez besoin. Il est en anglais.</p>
  </div>
</section>

<section class="site-end">
  <div>
    <h2>Avant de télécharger</h2>
    <ul>
      <li>C’est une <strong>première version</strong>. « Scribouille » est un nom de code, jusqu’à la v1.</li>
      <li>Elle <strong>n’est pas signée</strong> : Windows vous demandera de confirmer le premier lancement. <a href="guide/installer.html">Le guide montre comment</a>.</li>
      <li>L’usage est <strong>non commercial</strong>, à cause de la licence du lecteur de musique.</li>
      <li>Il n’y a <strong>pas d’installeur pour macOS</strong>. On peut l’y construire à partir du code.</li>
      <li>La suite se prépare : une application faite de plugins. Le plan est dans la <a href="developpeurs/roadmap.html">feuille de route</a>.</li>
    </ul>
  </div>
  <div class="site-end__get">
    <p>Windows 10 et 11<br />Debian 13, Ubuntu 24.04, et plus récents</p>
    <p><a class="site-button" href="${download}">Télécharger Scribouille</a></p>
    <p class="site-small">Les fichiers et leurs empreintes sont sur la page de la dernière version.</p>
  </div>
</section>
`;
  return {
    url: 'index.html',
    isLanding: true,
    title: 'Scribouille, une application pour écrire',
    description: 'Une application de bureau pour écrire, et ne faire que cela. Vos textes restent des fichiers ordinaires, dans un dossier à vous. Pour Windows et Linux.',
    html,
  };
};
