import type { Documents } from '../backend';
import { documentTypes, type DocumentType, type Entry } from '../generated';
import type { Disk } from './disk';
import { isEntryPath, isInside, parentOf } from './paths';
import { fail, type State } from './state';
import { moveTags } from './tags';

/** What a file keeps when its text changes. */
interface Format {
  bom: boolean;
  lineEnd: '\n' | '\r\n';
  finalNewline: boolean;
}

const newFormat: Format = { bom: false, lineEnd: '\n', finalNewline: true };

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export const typeOf = (path: string): DocumentType | null => {
  const [, extension] = /^.+\.([^.]+)$/.exec(nameOf(path)) ?? [];
  return (extension && documentTypes[extension.toLowerCase()]) || null;
};

/** In bytes. */
const largestFile = 100 * 2 ** 20;

export const decode = (path: string, bytes: Uint8Array): { text: string; format: Format } => {
  if (bytes.length > largestFile) fail({ code: 'tooLarge', path });
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return fail({ code: 'notUtf8', path });
  }
  const bom = text.startsWith('\ufeff');
  if (bom) text = text.slice(1);
  const lines = text.split('\n').length - 1;
  const windowsLines = text.split('\r\n').length - 1;
  const lineEnd = windowsLines * 2 > lines ? '\r\n' : '\n';
  return { text: text.replaceAll('\r\n', '\n'), format: { bom, lineEnd, finalNewline: text === '' || text.endsWith('\n') } };
};

const encode = (text: string, { bom, lineEnd, finalNewline }: Format): Uint8Array => {
  let lines = text.replaceAll('\r\n', '\n');
  if (!finalNewline) lines = lines.replace(/\n+$/, '');
  else if (lines !== '' && !lines.endsWith('\n')) lines += '\n';
  return new TextEncoder().encode((bom ? '\ufeff' : '') + lines.replaceAll('\n', lineEnd));
};

const treeOf = (disk: Disk, folder: string): Entry[] =>
  disk
    .paths()
    .filter(path => parentOf(path) === folder && isEntryPath(path))
    .map(path => (disk.isFolder(path) ? { kind: 'folder', path, children: treeOf(disk, path) } : { kind: 'file', path, type: typeOf(path) }));

export const simulateDocuments = (state: State): Documents => {
  // A revision is a number for the bytes, then the format, so that a document keeps its format even when a write leaves it empty.
  const contents = new Map<string, number>();

  const numberOf = (bytes: Uint8Array) => {
    const key = bytes.join();
    const number = contents.get(key) ?? contents.size + 1;
    contents.set(key, number);
    return number;
  };

  const revisionOf = (bytes: Uint8Array, format: Format) => `${numberOf(bytes)} ${JSON.stringify(format)}`;

  /** The bytes of a document that the application can edit. */
  const bytesOf = (disk: Disk, path: string): Uint8Array => {
    if (!disk.has(path)) fail({ code: 'notFound', path });
    const bytes = disk.read(path);
    return bytes && typeOf(path) ? bytes : fail({ code: 'notEditable', path });
  };

  const writeFile = (disk: Disk, path: string, text: string, format: Format) => {
    const bytes = encode(text, format);
    disk.write(path, bytes);
    return revisionOf(bytes, format);
  };

  /** Checks that nothing is at a path, and that its folder exists. */
  const checkFree = (disk: Disk, path: string) => {
    if (disk.has(path)) fail({ code: 'alreadyExists', path });
    if (!disk.isFolder(parentOf(path))) fail({ code: 'notFound', path: parentOf(path) });
  };

  return {
    async tree(project) {
      const { disk } = await state.startIn(project);
      return treeOf(disk, '');
    },
    async createFolder(project, path) {
      const { disk } = await state.startIn(project, path);
      checkFree(disk, path);
      disk.addFolder(path);
    },
    async move(project, from, to) {
      const folder = await state.startIn(project, from, to);
      if (!folder.disk.has(from)) fail({ code: 'notFound', path: from });
      if (from === to) return;
      if (isInside(to, from)) fail({ code: 'invalidPath', path: to });
      checkFree(folder.disk, to);
      moveTags(folder, from, to);
      folder.disk.move(from, to);
    },
    async trash(project, path) {
      const folder = await state.startIn(project, path);
      if (!folder.disk.has(path)) fail({ code: 'notFound', path });
      moveTags(folder, path, null);
      folder.disk.remove(path);
    },
    async read(project, path) {
      const { disk } = await state.startIn(project, path);
      const bytes = bytesOf(disk, path);
      const { text, format } = decode(path, bytes);
      return { text, revision: revisionOf(bytes, format), type: typeOf(path)! };
    },
    async write(project, path, text, base) {
      const { disk } = await state.startIn(project, path);
      const bytes = bytesOf(disk, path);
      const [, number, format] = /^(\d+) (.+)$/.exec(base) ?? fail({ code: 'invalidArgument', name: 'base' });
      if (Number(number) !== numberOf(bytes)) fail({ code: 'conflict', path });
      // The same text leaves the file as it is, even when it mixes the ends of lines.
      return decode(path, bytes).text === text ? base : writeFile(disk, path, text, JSON.parse(format));
    },
    async create(project, path, text) {
      const { disk } = await state.startIn(project, path);
      if (!typeOf(path)) fail({ code: 'notEditable', path });
      checkFree(disk, path);
      return writeFile(disk, path, text, newFormat);
    },
  };
};
