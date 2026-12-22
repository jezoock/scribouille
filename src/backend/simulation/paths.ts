// The rules of `EntryPath` (src-tauri/src/path.rs), for a system other than Windows. Both are tested with test/contract/paths.json.

const reservedByWindows = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³])$/i;
const privateNames = /^(\.git|\.scribouille|git~\d+|scribo~\d+)$/;
// The characters that the disks of macOS ignore in a name.
const ignored = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/gu;

const isSegment = (segment: string) =>
  !['', '.', '..'].includes(segment) &&
  !/[\\\p{Cc}]/u.test(segment) &&
  !reservedByWindows.test(segment.split('.')[0].trimEnd()) &&
  !privateNames.test(
    segment
      .replace(ignored, '')
      .toLowerCase()
      .replace(/[. ]+$/, ''),
  );

export const isEntryPath = (path: string) => !/^[a-z]:/i.test(path) && path.split('/').every(isSegment);

/** The folder that holds an entry: '' for the project itself. */
export const parentOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0));

export const isInside = (path: string, folder: string) => path.startsWith(`${folder}/`);
