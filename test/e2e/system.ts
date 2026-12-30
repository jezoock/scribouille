import type { Computer } from './computer';
import type { Driver } from './webdriver';

/** What is not the same on Linux and on Windows: how the application is started, and what the user does out of the page. */
export interface System {
  /** The name of the application on the disk, after the build. */
  binary: string;
  /** Where the application keeps its settings on this computer. */
  settingsFolder(computer: Computer): string;
  /** Where the application looks for its plugins. */
  pluginsFolder(computer: Computer): string;
  /** Makes a program of a command line, in the folder that is searched first. */
  installProgram(computer: Computer, name: string, script: string): Promise<void>;
  /** Gets the computer ready before the application starts, and gives what ends it. */
  prepare(computer: Computer): Promise<() => Promise<void>>;
  start(computer: Computer, binary: string): Promise<{ driver: Driver; window: NativeWindow }>;
}

export interface NativeWindow {
  /** The processes of the application: its own first, then those of its web view. */
  processes(): Promise<number[]>;
  /** Real keys, one after the other: `Enter`, `Control+Shift+K`. */
  press(keys: string[]): Promise<void>;
  type(text: string): Promise<void>;
  /** A click with the mouse, in pixels of the page. */
  click(x: number, y: number): Promise<void>;
  /** Closes the window as its button does, without waiting. */
  requestClose(): Promise<void>;
  /** Gives a path to the native dialog that has this title. */
  choosePath(title: string, path: string): Promise<void>;
  /** Answers the native question that has this title. */
  answer(title: string, accept: boolean): Promise<void>;
  /** An image of the whole screen, with the native dialogs, when the computer can make one. */
  capture(file: string): Promise<void>;
}
