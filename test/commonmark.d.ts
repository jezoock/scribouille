// commonmark.js has no types: what the tests use of it.
declare module 'commonmark' {
  export class Parser {
    parse(source: string): object;
  }

  export class HtmlRenderer {
    render(document: object): string;
  }
}
