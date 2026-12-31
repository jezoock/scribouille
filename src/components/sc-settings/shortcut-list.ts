// The keyboard shortcuts that the settings list, by feature. Those of the application are read where they are used. `<km-editor>` and
// mPlay3r do not give theirs: they are written here, and tests compare them with the libraries (shortcut-list.spec.ts) and press them
// (sc-settings.browser.ts).
import { fr } from '../../i18n/fr';
import { windowKeys } from '../sc-app/shortcuts';
import { editorKeys } from '../sc-editor/shortcuts';

const texts = fr.settings.shortcuts;

/** By command of `<km-editor>`. */
export const textKeys: Record<keyof typeof texts.text, string[]> = { 'undo': ['Mod-z'], 'redo': ['Mod-Shift-z', 'Mod-y'], 'select-all': ['Mod-a'] };

export const documentKeys: Record<keyof typeof texts.document, string[]> = {
  'bold': ['Mod-b'],
  'italic': ['Mod-i'],
  'strike': ['Mod-Shift-x'],
  'code': ['Mod-e'],
  'link': ['Mod-k'],
  'unlink': ['Alt-Shift-k'],
  'heading-1': ['Mod-Alt-1'],
  'heading-2': ['Mod-Alt-2'],
  'heading-3': ['Mod-Alt-3'],
  'paragraph': ['Mod-Alt-0'],
  'bullet-list': ['Mod-Shift-8'],
  'ordered-list': ['Mod-Shift-7'],
  'task-list-item': ['Mod-Shift-9'],
  'toggle-task': ['Mod-Alt-Enter'],
  'sink-list-item': ['Tab'],
  'lift-list-item': ['Shift-Tab'],
  'blockquote': ['Mod-Shift-b'],
  'code-block': ['Mod-Alt-c'],
  'hard-break': ['Shift-Enter'],
};

export const screenplayKeys: Record<keyof typeof texts.screenplay, string[]> = {
  'scene-heading': ['Mod-1'],
  'action': ['Mod-2'],
  'character': ['Mod-3'],
  'parenthetical': ['Mod-4'],
  'dialogue': ['Mod-5'],
  'transition': ['Mod-6'],
  'bold': ['Mod-b'],
  'italic': ['Mod-i'],
  'underline': ['Mod-u'],
  'hard-break': ['Shift-Enter'],
};

/** By what the player does. */
export const playerKeys: Record<keyof typeof texts.player, string[]> = {
  toggle: ['Space', 'c'],
  play: ['x'],
  stop: ['v'],
  previous: ['z'],
  next: ['b'],
  shuffle: ['s'],
  repeat: ['r'],
  mute: ['m'],
  seek: ['ArrowLeft', 'ArrowRight'],
  volume: ['ArrowDown', 'ArrowUp'],
};

export interface Group {
  title: string;
  /** What to know before using them. */
  note?: string;
  /** `takenBy`: what has these keys already, so that they do nothing here. */
  shortcuts: { label: string; keys: string[]; takenBy?: string }[];
}

const listed = <Name extends string>(names: Record<Name, string>, keys: Record<NoInfer<Name>, string[]>) =>
  (Object.keys(names) as Name[]).map(name => ({ label: names[name], keys: keys[name] }));

const windowChords = {
  projects: [windowKeys.projects],
  settings: [windowKeys.settings],
  focusMode: [windowKeys.focusMode],
  documents: [windowKeys.documents],
  music: [windowKeys.music],
};

export const shortcutGroups: Group[] = [
  { title: texts.titles.window, shortcuts: listed(texts.window, windowChords) },
  { title: texts.titles.text, note: texts.textNote, shortcuts: [...listed(texts.tabs, editorKeys), ...listed(texts.text, textKeys)] },
  { title: texts.titles.document, shortcuts: listed(texts.document, documentKeys) },
  { title: texts.titles.screenplay, note: texts.screenplayNote, shortcuts: listed(texts.screenplay, screenplayKeys) },
  { title: texts.titles.music, note: texts.musicNote, shortcuts: listed(texts.player, playerKeys) },
  { title: texts.titles.ai, shortcuts: listed(texts.ai, editorKeys) },
];
