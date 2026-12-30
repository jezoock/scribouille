// For the tests of the documents.
import type { Documents } from '../backend/backend';

type Access = keyof Documents;

/** The documents of the simulation, whose next access of a kind waits for the test: before it is done, or before its answer comes. */
export class SlowDocuments {
  private readonly held = new Map<Access, { when: 'before' | 'after'; reached: () => void; go: Promise<void> }>();
  readonly calls: Access[] = [];
  readonly documents: Documents;

  constructor(documents: Documents) {
    const access =
      (name: Access) =>
      async (...args: unknown[]): Promise<unknown> => {
        this.calls.push(name);
        // As the IPC does.
        if (args.some(value => typeof value === 'string' && /\p{Surrogate}/u.test(value))) throw new Error('half of a surrogate pair');
        const hold = this.held.get(name);
        this.held.delete(name);
        const run = () => (documents[name] as (...args: unknown[]) => Promise<unknown>)(...args);
        if (hold?.when === 'before') {
          hold.reached();
          await hold.go;
        }
        const result = await run().then(
          value => () => value,
          reason => () => {
            throw reason;
          },
        );
        if (hold?.when === 'after') {
          hold.reached();
          await hold.go;
        }
        return result();
      };
    this.documents = Object.fromEntries((Object.keys(documents) as Access[]).map(name => [name, access(name)])) as unknown as Documents;
  }

  /** Holds the next access. `reached` resolves when it is there; `release` lets it go on. */
  hold(name: Access, when: 'before' | 'after') {
    let release!: () => void;
    let reached!: () => void;
    const go = new Promise<void>(resolve => (release = resolve));
    const there = new Promise<void>(resolve => (reached = resolve));
    this.held.set(name, { when, reached, go });
    return { reached: there, release };
  }
}
