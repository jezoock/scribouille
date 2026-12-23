import { isInside, parentOf } from './paths';

export type Content = string | Uint8Array;

const folder = Symbol('folder');

const toBytes = (content: Content) => (typeof content === 'string' ? new TextEncoder().encode(content) : content);

/** The files of a project, in memory. Its methods check nothing: the domains do. */
export class Disk {
  private readonly entries = new Map<string, Uint8Array | typeof folder>();

  constructor(files: Record<string, Content>) {
    Object.entries(files).forEach(([path, content]) => this.write(path, content));
  }

  has(path: string) {
    return path === '' || this.entries.has(path);
  }

  isFolder(path: string) {
    return path === '' || this.entries.get(path) === folder;
  }

  paths() {
    return [...this.entries.keys()];
  }

  read(path: string): Uint8Array | undefined {
    const entry = this.entries.get(path);
    return entry === folder ? undefined : entry;
  }

  /** Writes a file, and creates its folders. */
  write(path: string, content: Content) {
    this.addFolder(parentOf(path));
    this.entries.set(path, toBytes(content));
  }

  addFolder(path: string) {
    if (this.has(path)) return;
    this.addFolder(parentOf(path));
    this.entries.set(path, folder);
  }

  /** Removes an entry with what it holds. */
  remove(path: string) {
    this.withContent(path).forEach(entry => this.entries.delete(entry));
  }

  move(from: string, to: string) {
    const moved = this.withContent(from).map(path => [to + path.slice(from.length), this.entries.get(path)!] as const);
    this.remove(from);
    moved.forEach(([path, entry]) => this.entries.set(path, entry));
  }

  private withContent(path: string) {
    return this.paths().filter(entry => entry === path || isInside(entry, path));
  }
}
