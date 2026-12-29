# Scribouille

Une application de bureau pour écrire, et ne faire que cela. Scribouille est un nom de code, jusqu'à la v1.

Écrire dans des fichiers ordinaires, écouter de la musique, se faire relire par un LLM : trois fonctions, pas plus.

- [Le site](https://jezoock.github.io/scribouille/) présente l'application et mène au téléchargement.
- [Le guide](https://jezoock.github.io/scribouille/guide/index.html) explique tout ce qu'elle sait faire : les textes, la synchronisation avec GitHub, la musique, la relecture (et où va le texte), les réglages, les raccourcis.
- [La feuille de route](docs/roadmap.md) a le plan complet.

L'application est faite avec [Tauri 2](https://v2.tauri.app/), [Stencil](https://stenciljs.com/), [dot-stash](https://github.com/jezoock/dot-stash), [k-meleon](https://github.com/jezoock/k-meleon) et [mPlay3r](https://github.com/jezoock/mPlay3r). Leur assemblage est décrit dans [docs/architecture.md](docs/architecture.md) (en anglais).

## Installer

Les installeurs pour Windows et Linux (Debian, Ubuntu) sont dans la [dernière version](https://github.com/jezoock/scribouille/releases/latest), et le guide a la [marche à suivre](https://jezoock.github.io/scribouille/guide/installer.html) pour chacun. Le reste de cette page sert à construire l'application soi-même, ce qui est pour l'instant la seule façon de l'avoir sur macOS.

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
npm run test:site                     # le site et le guide, dans site/

cd src-tauri                          # après npm run build
cargo fmt --check
cargo clippy --all-targets --features tauri/custom-protocol -- -D warnings
cargo test --features tauri/custom-protocol
```

`CHROMIUM_PATH=/chemin/vers/chromium npm run test:browser` utilise un Chromium déjà installé, et `test:site` aussi. `npm run start:site` montre le site : http://localhost:4000/scribouille/.

## Licence

Le code de Scribouille est sous licence [MIT](LICENSE). mPlay3r, que l'application inclut, est sous licence [PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0) : l'application dans son ensemble est donc réservée à un usage non commercial. Les installeurs contiennent les licences de tout ce qu'ils installent (`LICENSES.txt`).
