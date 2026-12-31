import type { Documents } from '../backend';
import { isDocument, nameOf, splitName, typeOfName } from '../../names';
import type { Entry } from '../generated';
import type { Disk } from './disk';
import { putBeside, setRank, sortNodes } from './order';
import { childrenOf, documentOf, folderOf, nodeAt, nodesOf } from './pairs';
import { isInside, parentOf } from './paths';
import { fail, type Folder, type State } from './state';
import { readFile, relocate, updateFile, type ProjectFile } from './tags';

/** What a file keeps when its text changes. */
interface Format {
  bom: boolean;
  lineEnd: '\n' | '\r\n';
  finalNewline: boolean;
}

const newFormat: Format = { bom: false, lineEnd: '\n', finalNewline: true };

export const typeOf = (path: string) => typeOfName(nameOf(path));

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

const treeOf = (disk: Disk, file: ProjectFile, folder: string): Entry[] =>
  sortNodes(
    file,
    nodesOf(childrenOf(disk, folder), path => disk.isFolder(path)),
  ).map(({ kind, path, folder, hasFolder }) =>
    kind === 'folder' ? { kind, path, children: treeOf(disk, file, path) } : { kind, path, type: typeOf(path), folder, children: hasFolder ? treeOf(disk, file, folder!) : null },
  );

/** Without a file that can be read, the order is the one of the names. */
const readOrder = (folder: Folder): ProjectFile => {
  try {
    return readFile(folder);
  } catch {
    return { version: 1, tags: {}, entries: {} };
  }
};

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

  /** Checks that nothing is at a path, and that its folder exists, or is the one of a document. */
  const checkFree = (disk: Disk, path: string) => {
    if (disk.has(path)) fail({ code: 'alreadyExists', path });
    const parent = parentOf(path);
    if (!disk.isFolder(parent) && (disk.has(parent) || !documentOf(parent, childrenOf(disk, parentOf(parent))))) fail({ code: 'notFound', path: parent });
  };

  return {
    async tree(project) {
      const folder = await state.startIn(project);
      return treeOf(folder.disk, readOrder(folder), '');
    },
    async createFolder(project, path) {
      const { disk } = await state.startIn(project, path);
      checkFree(disk, path);
      disk.addFolder(path);
    },
    async move(project, from, to, beside) {
      const folder = await state.startIn(project, from, to, ...(beside ? [beside.path] : []));
      const { disk } = folder;
      const node = nodeAt(disk, from);
      // The folder of a pair names its document.
      const target = from === node.path ? to : to + splitName(nameOf(node.path))[1];
      if (target === node.path && !beside) return;
      if (node.hasFolder && node.kind === 'file' && !isDocument(nameOf(target))) fail({ code: 'notEditable', path: target });
      if (isInside(target, node.path) || (node.folder && isInside(target, node.folder))) fail({ code: 'invalidPath', path: target });

      const moves = [[node.path, target]];
      if (node.kind === 'file' && node.hasFolder) moves.push([node.folder!, folderOf(target)]);
      const changes = moves.filter(([before, after]) => before !== after);
      changes.forEach(([, after]) => checkFree(disk, after));

      const siblings = childrenOf(disk, parentOf(target)).filter(path => !moves.some(([before]) => before === path));
      const moved = new Map(moves.map(([before, after]) => [after, disk.isFolder(before)]));
      const nodes = nodesOf([...siblings, ...moved.keys()], path => moved.get(path) ?? disk.isFolder(path));
      const next = nodes.find(({ path }) => path === target);
      // A folder would get another document, or a document another folder.
      if (!next) fail({ code: 'alreadyExists', path: documentOf(target, siblings)! });
      if (next!.hasFolder !== node.hasFolder) fail({ code: 'alreadyExists', path: node.hasFolder ? documentOf(folderOf(target), siblings)! : next!.folder! });
      if (beside && !nodes.some(other => other !== next && (other.path === beside.path || (other.hasFolder && other.folder === beside.path))))
        fail({ code: 'notFound', path: beside.path });

      updateFile(folder, file => {
        changes.forEach(([before, after]) => relocate(file, before, after));
        // A rank has no meaning in another folder.
        if (parentOf(target) !== parentOf(node.path)) setRank(file, next!);
        if (beside) putBeside(file, nodes, next!, beside);
      });
      disk.addFolder(parentOf(target));
      changes.forEach(([before, after]) => disk.move(before, after));
    },
    async trash(project, path) {
      const folder = await state.startIn(project, path);
      const node = nodeAt(folder.disk, path);
      const parts = node.hasFolder ? [node.path, node.folder!] : [node.path];
      updateFile(folder, file => parts.forEach(part => relocate(file, part, null)));
      parts.forEach(part => folder.disk.remove(part));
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
      const siblings = childrenOf(disk, parentOf(path));
      const other = disk.isFolder(folderOf(path)) && documentOf(folderOf(path), siblings);
      // It would take the folder of another document.
      if (other && documentOf(folderOf(path), [...siblings, path]) === path) fail({ code: 'alreadyExists', path: other });
      return writeFile(disk, path, text, newFormat);
    },
  };
};
