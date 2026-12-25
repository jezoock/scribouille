import { HtmlRenderer, Parser } from 'commonmark';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DocumentType } from '../../backend/generated';
import commonmark from '../../../test/fixtures/commonmark.json';
import { frontMatterOf, join, loadRewrite, protectionOf, split } from './protection';

let rewrite: Awaited<ReturnType<typeof loadRewrite>>;

beforeAll(async () => {
  rewrite = await loadRewrite();
});

const protection = (text: string, type: DocumentType = 'markdown') => protectionOf(split(text, type), type, rewrite);
/** What is on the disk after an edit in the rich view: the editor writes the whole body again. */
const afterEdit = (text: string, from: string, to: string, type: DocumentType = 'markdown') => {
  const parts = split(text, type);
  expect(parts.body).toContain(from);
  return join({ ...parts, body: rewrite(type, parts.body.replace(from, to)) });
};

describe('a document in three parts', () => {
  it.each([
    ['---\ntitle: Le départ\ntags: [a, b]\n---\n\nTexte.\n', '---\ntitle: Le départ\ntags: [a, b]\n---\n\n', 'Texte.', '\n'],
    ['---\n# Un commentaire\ntitle: x\n...\nTexte.', '---\n# Un commentaire\ntitle: x\n...\n', 'Texte.', ''],
    ['+++\ntitle = "x"\n+++\nTexte.\n\n\n', '+++\ntitle = "x"\n+++\n', 'Texte.', '\n\n\n'],
    ['---\ntitle: seul\n---', '---\ntitle: seul\n---', '', ''],
    ['---\ntitle: seul\n---\n', '---\ntitle: seul\n---\n', '', ''],
    // A rule, and not a front matter.
    ['---\n\nTexte.\n\n---\n', '', '---\n\nTexte.\n\n---', '\n'],
    ['---\nIl dit : « Oui. »\n---\n', '', '---\nIl dit : « Oui. »\n---', '\n'],
    ['---\ntitle: jamais fermé\n\nTexte.', '', '---\ntitle: jamais fermé\n\nTexte.', ''],
    ['\n  \nTexte.\n  \n', '\n  \n', 'Texte.', '\n  \n'],
    ['', '', '', ''],
    ['\n\n', '\n\n', '', ''],
  ])('%j', (text, head, body, tail) => {
    const parts = split(text, 'markdown');
    expect(parts).toEqual({ head, body, tail });
    expect(join(parts)).toBe(text);
  });

  it('that is not Markdown has no front matter, and a plain text is one part', () => {
    expect(split('---\ntitle: x\n---\nTexte.\n', 'screenplay')).toEqual({ head: '', body: '---\ntitle: x\n---\nTexte.', tail: '\n' });
    expect(split('\nTexte.\n\n', 'plain')).toEqual({ head: '', body: '\nTexte.\n\n', tail: '' });
  });

  it('shows the front matter alone', () => {
    expect(frontMatterOf(split('---\ntitle: x\n---\n\nTexte.', 'markdown'))).toBe('---\ntitle: x\n---');
    expect(frontMatterOf(split('\n\nTexte.', 'markdown'))).toBe('');
  });
});

describe('a harmless rewrite', () => {
  it.each<[name: string, source: string, written: string]>([
    ['the mark of a list', '* un\n* deux', '- un\n- deux'],
    ['the spaces after it, and what it holds', '-   un\n\n    suite\n-   deux', '- un\n\n  suite\n\n- deux'],
    ['the indentation of a nested list', '- un\n    - deux\n        - trois', '- un\n  - deux\n    - trois'],
    ['the same with tabs', '- un\n\t- deux\n\t\t- trois', '- un\n  - deux\n    - trois'],
    ['a task that is done', '- [X] un\n- [ ] deux', '- [x] un\n- [ ] deux'],
    ['the same number everywhere', '1. un\n1. deux\n1. trois', '1. un\n2. deux\n3. trois'],
    ['an underlined heading', 'Un\n==\n\nDeux\n----', '# Un\n\n## Deux'],
    ['a closed heading', '#  Un  ##', '# Un'],
    ['the marks of emphasis', 'un _deux_, __trois__', 'un *deux*, **trois**'],
    ['a line break of two spaces', 'un  \ndeux', 'un\\\ndeux'],
    ['a rule', 'un\n\n* * *\n\ndeux', 'un\n\n---\n\ndeux'],
    ['a fence', '~~~js\nx\n~~~', '```js\nx\n```'],
    ['a longer fence, and the spaces around its language', '````  js titre="Un deux"\nx\n````', '```js titre="Un deux"\nx\n```'],
    ['a quote', '>un\ndeux', '> un\n> deux'],
    ['a line of an item without its indentation', '- un\ndeux', '- un\n  deux'],
    ['an address between angle brackets', '<https://a.fr/b>', '[https://a.fr/b](https://a.fr/b)'],
    ['a backslash that means nothing', 'un\\, deux\\.', 'un, deux.'],
    ['the blank lines around a block', '# Un\ndeux\n- trois\n\n\n\n- quatre', '# Un\n\ndeux\n\n- trois\n\n- quatre'],
    ['the spaces at the end of a line', 'un \ndeux', 'un\ndeux'],
  ])('is %s', (_name, source, written) => {
    expect(rewrite('markdown', source)).toBe(written);
    expect(protection(source)).toEqual({ kind: 'free' });
  });

  it.each<[name: string, source: string, written: string]>([
    ['the indentation of the title page', 'Title:\n\t_**LA GARE**_\n\tUn film\nAuthor: A. B.', 'Title:\n    **_LA GARE_**\n    Un film\nAuthor: A. B.'],
    ['the only value of a key of the title page', 'Title:\n\t_**LA GARE**_\nAuthor: A. B.', 'Title: **_LA GARE_**\nAuthor: A. B.'],
    ['the blank lines around a scene heading', 'Il part.\n\n\nEXT. QUAI - NUIT\nIl attend.', 'Il part.\n\nEXT. QUAI - NUIT\n\nIl attend.'],
    ['a page break', 'Un.\n\n=====\n\nDeux.', 'Un.\n\n===\n\nDeux.'],
    ['the spaces of a centred text', '>FIN<', '> FIN <'],
    ['the spaces at the end of a line', 'ANNA \nOui. ', 'ANNA\nOui.'],
  ])('of a screenplay is %s', (_name, source, written) => {
    expect(rewrite('screenplay', source)).toBe(written);
    expect(protection(source, 'screenplay')).toEqual({ kind: 'free' });
  });
});

describe('a real change protects the document', () => {
  it.each<[name: string, source: string, line: number]>([
    ['an entity', 'Un.\n\nDeux&nbsp;!', 3],
    ['the indentation of HTML', '<div>\n  <p>Un</p>\n</div>', 2],
    ['an indented code', 'Un :\n\n    code', 3],
    ['the indentation of a paragraph', 'Un vers\n  puis un autre', 2],
    ['several blank lines between two paragraphs', 'Un.\n\n\nDeux.', 4],
    ['the indentation of a note', '[^1]: Un.\n    Deux.', 2],
    ['a bar in a table', '| a \\| b |\n| --- |', 1],
    ['a link the editor refuses', '[note](obsidian://open?vault=x)', 1],
    ['a title between single quotes', "[a](b 'c')", 1],
    ['the numbers of a list, when they mean something', '3. un\n5. deux', 2],
    ['a backslash that means something', 'un\\_deux', 1],
    ['a heading of two lines', 'Un\ndeux\n---', 1],
    ['a fence that is not closed', '```\nun', 2],
    ['emphasis in a wiki link', '[[_un_]]', 1],
  ])('%s', (_name, source, line) => {
    expect(rewrite('markdown', source)).not.toBe(source);
    expect(protection(source)).toMatchObject({ kind: 'protected', line });
  });

  it.each<[name: string, source: string, line: number]>([
    ['a forced action', 'Un.\n\n!CRAC', 3],
    ['the tabs of a dialogue', 'ANNA\n\tOui.', 2],
    ['a backslash', 'un\\*deux', 1],
    ['a third blank line in the action', 'Un.\n\n\nDeux.', 3],
  ])('of a screenplay: %s', (_name, source, line) => {
    expect(protection(source, 'screenplay')).toMatchObject({ kind: 'protected', line });
  });

  it('and says where, counted from the start of the document', () => {
    expect(protection('---\ntitle: x\n---\n\nUn.\n\n  Deux&nbsp;!\n')).toEqual({ kind: 'protected', line: 7, excerpt: 'Deux&nbsp;!' });
  });
});

it.each<[string, DocumentType]>([
  ['un\rdeux', 'plain'],
  ['un\0deux', 'markdown'],
  ['un\x1bdeux', 'screenplay'],
])('characters that no view keeps lock the document: %j', (text, type) => {
  expect(protection(text, type)).toEqual({ kind: 'locked' });
});

it('a plain text is always free', () => {
  expect(protection('  un  \n\n\n\tdeux & <b>\n', 'plain')).toEqual({ kind: 'free' });
});

const novel = `---
title: "L’été"
tags:
  - roman
---

# Chapitre premier

— Vous partez${'\u00a0'}? demanda-t-il.
— Oui… ce soir.

Le train *de nuit* n’avait qu’un wagon. Elle y monta,
sans se retourner.

***

[[Personnages#Anna|Anna]] se tut[^1]. %%à revoir%%

> [!note] Rappel
> Le quai était vide.

| Heure | Gare |
| ----- | ---- |
| 8 h   | Lyon |

[^1]: Voir [la carte][carte].

[carte]: Carte.png "La carte"
`;

describe('an edit of one word in a real document changes nothing else', () => {
  it('to the byte, when it is written as the editor does, front matter and end included', () => {
    const text = novel.replace('***\n', '---\n');
    expect(protection(text)).toEqual({ kind: 'free' });
    expect(afterEdit(text, 'ce soir', 'demain')).toBe(text.replace('ce soir', 'demain'));
    expect(afterEdit(`\n${text.replace(/^---\ntitle[^]*?---\n\n/, '')}\n\n`, 'ce soir', 'demain')).toBe(
      `\n${text.replace(/^---\ntitle[^]*?---\n\n/, '').replace('ce soir', 'demain')}\n\n`,
    );
  });

  it('but the harmless list', () => {
    expect(protection(novel)).toEqual({ kind: 'free' });
    expect(afterEdit(novel, 'ce soir', 'demain')).toBe(novel.replace('ce soir', 'demain').replace('***\n', '---\n'));
  });

  it('in a screenplay', () => {
    const text = `Title:
    LA GARE
    Un film
Author: A. B.
Draft date: 1/1/2026

# Acte I

= Anna part.

INT. GARE - NUIT #1#

Un quai désert. [[À revoir]]

ANNA (V.O.)
(bas)
Je pars.

PAUL ^
Moi aussi.

.PLUS TARD

> FONDU AU NOIR.

> FIN <
`;
    expect(protection(text, 'screenplay')).toEqual({ kind: 'free' });
    expect(afterEdit(text, 'désert', 'vide', 'screenplay')).toBe(text.replace('désert', 'vide'));
  });
});

describe('the judgment of another reader of Markdown', () => {
  const html = (source: string) => new HtmlRenderer().render(new Parser().parse(source)).replaceAll('[X]', '[x]');

  it('on the examples of CommonMark: a free document keeps its meaning', () => {
    const counts = { free: 0, protected: 0, locked: 0 };
    for (const source of Object.values(commonmark).flat()) {
      const { kind } = protection(source);
      counts[kind]++;
      const { body } = split(source, 'markdown');
      if (kind === 'free') expect(html(rewrite('markdown', body)), JSON.stringify(source)).toBe(html(body));
    }
    // So that a document protected for nothing is seen as well as the contrary.
    expect(counts).toEqual({ free: 264, protected: 127, locked: 0 });
  });

  it('on random documents', () => {
    const lines =
      '|Un mot.|_em_ et __fort__|suite  |fin\\|\\ |- a|* b|+ c|  - d|    - e|  suite|    suite|1. un|1. deux|2. trois|3) x|> q|>> qq|> - ql|>|# T|## T ##|===|---|***|```|~~~|```js t="a b"|~~~ {.a}|\t- g|\t\t- h|<div>|</div>|<b>x</b> y|a &amp; b|\\*pas\\* \\.|\\![a](b)|<https://a.b/c>|- [X] t|un_mot_ici|«_mot_»|\ttab|  - ```|[r]: /u|[r]';
    const choices = lines.split('|');
    // The same documents at each run.
    let seed = 1;
    const random = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    let free = 0;
    for (let count = 0; count < 3000; count++) {
      const source = Array.from({ length: 1 + random(8) }, () => choices[random(choices.length)]).join('\n');
      const { body } = split(source, 'markdown');
      if (protection(source).kind !== 'free') continue;
      free++;
      expect(html(rewrite('markdown', body)), JSON.stringify(source)).toBe(html(body));
    }
    expect(free).toBeGreaterThan(600);
  }, 30_000);
});
