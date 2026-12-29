# Se faire relire par un LLM

Scribouille peut confier un passage, ou tout un document, à un LLM (un modèle de langage, une « IA »). Il propose. Vous lisez les différences, puis vous acceptez ou refusez. Rien ne change dans votre texte avant votre accord.

![Les différences proposées : les mots retirés sont barrés, les mots ajoutés soulignés, avec les boutons Accepter et Refuser.](relecture)

## Demander une relecture

1. Sélectionnez un passage. Sans sélection, c'est tout le document.
2. Appuyez sur `Ctrl+Maj+K` (`Maj+Cmd+K` sur un Mac), ou sur le bouton à droite des onglets.
3. Choisissez ce que vous voulez :
   - **Nettoyer** corrige l'orthographe, la ponctuation et la typographie, sans toucher au style ;
   - **Améliorer** rend le texte plus clair et plus fluide, sans changer ce qu'il dit ;
   - **Modifier** suit votre consigne, par exemple « passe ce passage au présent ».
4. Continuez à écrire. Une ligne sous le texte dit quand la réponse est là : « Voir les différences ».
5. **Accepter** remplace le texte, **Refuser** le laisse tel quel. `Ctrl+Z` (`Cmd+Z`) annule un remplacement en une fois.

Si vous changez un passage pendant que tout le document est relu, votre version y reste.

![Le panneau de la relecture : Nettoyer, Améliorer, ou dire ce qu'il faut changer. En bas, le programme choisi et l'endroit où va le texte.](relecture-choix)

## Où va votre texte

Scribouille n'a pas de LLM. Elle se sert d'un programme déjà installé sur votre ordinateur et connecté à votre compte. Elle vous demande lequel la première fois, et ne lance rien toute seule. Le texte à relire, sans l'en-tête du document, va là où ce programme l'envoie :

| Programme                                                           | Où va le texte                                                                                   |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [Claude Code](https://code.claude.com/docs) (`claude`)              | Chez Anthropic                                                                                   |
| [Codex](https://github.com/openai/codex) (`codex`)                  | Chez OpenAI                                                                                      |
| [Antigravity](https://antigravity.google/docs/cli/overview) (`agy`) | Chez Google. Antigravity en garde aussi une copie sur l'ordinateur (`~/.gemini/antigravity-cli`) |
| [Ollama](https://ollama.com) (`ollama`)                             | Nulle part : il reste sur l'ordinateur                                                           |

Ce que ces services font ensuite de votre texte dépend de leurs conditions et de votre compte. Si un texte ne doit pas sortir de chez vous, utilisez Ollama.

## Connecter le programme

Avant la première relecture, connectez-vous une fois dans un terminal (sur Windows, PowerShell) :

- Claude Code : tapez `claude`, puis `/login` ;
- Codex : tapez `codex login` ;
- Antigravity : tapez `agy login` ;
- Ollama : pas de compte, mais il lui faut un modèle, que vous téléchargez avec `ollama pull` suivi de son nom. Scribouille prend le modèle modifié en dernier.

Il faut au moins la version 2.1.169 de Claude Code, et la 1.5.8 d'Antigravity.

## Utiliser un autre programme

Une **commande personnalisée** sert à utiliser un LLM qui n'est pas dans le tableau. Elle s'adresse à ceux qui sont à l'aise avec un terminal.

1. Dans les réglages, onglet « IA », choisissez « Ajouter une commande… ».
2. Tapez ses arguments, un par ligne et sans guillemets.
3. Choisissez le programme. Scribouille montre la commande entière et demande un accord avant de l'enregistrer.

À chaque relecture, le programme reçoit la consigne et le texte sur son entrée standard. Il doit écrire le texte corrigé, et rien d'autre, sur sa sortie standard. Les arguments sont enregistrés en clair : n'y mettez pas de mot de passe.

Par exemple, avec [LLM](https://llm.datasette.io) (`llm`), les trois arguments sont `--no-log` (ne pas garder une copie du texte), `--model`, puis le nom d'un modèle que donne la commande `llm models`.
