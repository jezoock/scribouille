# Scribouille

Une application de bureau pour écrire, et ne faire que cela. Scribouille est un nom de code, jusqu'à la v1.

Trois fonctions sont prévues, pas plus : écrire dans des fichiers ordinaires, écouter de la musique, se faire relire par un LLM. Le plan complet est dans la [feuille de route](docs/roadmap.md).

## État

On peut ouvrir un dossier, écrire dans ses documents, les ranger, leur donner des tags, les synchroniser avec GitHub, écouter de la musique, et faire relire ses textes par un LLM.

Un seul projet est ouvert à la fois. Pour passer à un autre sans le fermer, on clique sur son nom au-dessus de l'arborescence, ou `Ctrl+Maj+O` (`Maj+Cmd+O` sur un Mac) de n'importe où, mode concentration compris : la liste des projets récents se filtre en tapant, et propose aussi d'ouvrir un dossier, de créer un projet ou de fermer celui-ci. Chaque projet retrouve ses onglets et ses dossiers ouverts.

La musique est jouée par [mPlay3r](https://github.com/jezoock/mPlay3r), à partir des fichiers de l'ordinateur. Une ligne de la barre du haut suffit pour lire, mettre en pause ou changer de morceau sans quitter le texte. Le lecteur complet (liste de lecture, volume, égaliseur) est dans le panneau de droite, fermé au premier démarrage : `Ctrl+Maj+M`, ou `Maj+Cmd+M` sur un Mac. La musique continue quand le panneau est fermé, en mode concentration, et quand on change de projet. La liste est retrouvée au démarrage suivant. Le lecteur complet est en anglais, sans addons, et on y ajoute des fichiers avec ses boutons : les y déposer depuis un autre logiciel ne marche pas encore.

### La relecture par un LLM

`Ctrl+Maj+K` (`Maj+Cmd+K` sur un Mac), ou le bouton à droite des onglets, propose trois actions sur la sélection, ou sur tout le document s'il n'y en a pas : **nettoyer** (orthographe, ponctuation, typographie), **améliorer** (plus clair, plus fluide) et **modifier** selon une consigne. On continue à écrire pendant ce temps. La réponse est une proposition : ses différences avec le texte sont montrées, et rien ne change avant qu'on l'accepte. `Ctrl+Z` revient en arrière.

Scribouille n'a pas de LLM : il se sert d'un programme déjà installé et connecté à votre compte. Il demande lequel la première fois, et ne lance rien tout seul. Le texte à relire (sans les métadonnées du début du document) va là où ce programme l'envoie :

| Programme                                                           | Où va le texte                                                                                   |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [Claude Code](https://code.claude.com/docs) (`claude`)              | Chez Anthropic                                                                                   |
| [Codex](https://github.com/openai/codex) (`codex`)                  | Chez OpenAI                                                                                      |
| [Antigravity](https://antigravity.google/docs/cli/overview) (`agy`) | Chez Google. Antigravity en garde aussi une copie sur l'ordinateur (`~/.gemini/antigravity-cli`) |
| [Ollama](https://ollama.com) (`ollama`)                             | Nulle part : il reste sur l'ordinateur                                                           |

Avant la première relecture, il faut s'être connecté une fois dans un terminal (sur Windows, PowerShell) : `claude`, puis `/login` ; `codex login` ; ou `agy login`.

### Les réglages

Le bouton en forme d'engrenage, ou `Ctrl+,` (`Cmd+,` sur un Mac), ouvre les réglages. Chaque choix est appliqué et enregistré tout de suite. Ils sont en cinq onglets :

- **Apparence** : le thème, la taille et la police du texte. Les scénarios gardent la police du métier.
- **IA** : le programme qui relit les textes, et la commande personnalisée.
- **Son** : le volume, la vitesse, la durée affichée et l'égaliseur du lecteur de musique.
- **Données** : le dépôt GitHub du projet ouvert, et comment connecter l'ordinateur à GitHub.
- **Raccourcis** : tous les raccourcis clavier de la fenêtre, du texte, de la musique et de l'IA.

La **commande personnalisée** sert à utiliser un autre LLM que ceux du tableau. On tape ses arguments, un par ligne et sans guillemets, puis on choisit le programme. Scribouille montre la commande entière et demande un accord avant de l'enregistrer. À chaque relecture, le programme reçoit la consigne et le texte sur son entrée standard, et doit écrire le texte corrigé, et rien d'autre, sur sa sortie standard. Les arguments sont enregistrés en clair : il ne faut pas y mettre de mot de passe.

Par exemple, avec [LLM](https://llm.datasette.io) (`llm`), les trois arguments sont `--no-log` (ne pas garder une copie du texte), `--model`, puis le nom d'un modèle que donne la commande `llm models`.

L'application est faite avec [Tauri 2](https://v2.tauri.app/), [Stencil](https://stenciljs.com/), [dot-stash](https://github.com/jezoock/dot-stash), [k-meleon](https://github.com/jezoock/k-meleon) et [mPlay3r](https://github.com/jezoock/mPlay3r). Leur assemblage est décrit dans [docs/architecture.md](docs/architecture.md) (en anglais).

## Installer

Les installeurs pour Windows et Linux (Debian, Ubuntu) sont dans la [dernière version](https://github.com/jezoock/scribouille/releases/latest), avec la marche à suivre pour chacun. Le reste de cette page sert à construire l'application soi-même, ce qui est pour l'instant la seule façon de l'avoir sur macOS.

## Prérequis

- Node.js 22 ou plus récent, avec npm
- Rust stable ([rustup](https://rustup.rs/))
- Git 2.38 ou plus récent, pour la synchronisation et ses tests (Ubuntu 22.04 a une version plus ancienne)
- selon le système :

| Système        | À installer                                                                                                                                                                 |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Debian, Ubuntu | `sudo apt-get install libwebkit2gtk-4.1-dev librsvg2-dev libxdo-dev libssl-dev build-essential` (WebKitGTK 2.40 ou plus récent)                                             |
| Autres Linux   | Les mêmes bibliothèques, sous le nom que leur donne la distribution : voir les [prérequis de Tauri](https://v2.tauri.app/start/prerequisites/#linux)                        |
| macOS          | Les outils en ligne de commande de Xcode : `xcode-select --install` (macOS 13.3 ou plus récent)                                                                             |
| Windows        | Les [Build Tools de Visual Studio](https://visualstudio.microsoft.com/visual-cpp-build-tools/), option « Développement Desktop en C++ » (WebView2 est déjà dans Windows 11) |

## Commandes

```sh
npm ci                  # installer les dépendances
npm run desktop:dev     # l'application de bureau, rechargée à chaque modification
npm run desktop:build   # l'application et son installeur, dans src-tauri/target/release/
npm start               # l'interface seule, dans un navigateur : http://localhost:3333
```

Les vérifications, que la CI lance aussi :

```sh
npm run format:check && npm run lint && npm run lint:css
npm run build && npm run typecheck    # la construction génère les types des composants
npm test                              # tests unitaires et tests du thème
npx playwright install chromium       # une seule fois
npm run test:browser                  # après npm run build

cd src-tauri                          # après npm run build
cargo fmt --check
cargo clippy --all-targets --features tauri/custom-protocol -- -D warnings
cargo test --features tauri/custom-protocol
```

`CHROMIUM_PATH=/chemin/vers/chromium npm run test:browser` utilise un Chromium déjà installé.

## Licence

Le code de Scribouille est sous licence [MIT](LICENSE). mPlay3r, que l'application inclut, est sous licence [PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0) : l'application dans son ensemble est donc réservée à un usage non commercial. Les installeurs contiennent les licences de tout ce qu'ils installent (`LICENSES.txt`).
