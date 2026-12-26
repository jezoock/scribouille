import type { AppSettings } from '../../backend/backend';
import type { Preferences, Settings } from '../../backend/generated';

/**
 * The preferences on the disk. A choice is shown at once, then saved. The writes wait for each other, and each one starts from what the
 * disk has, so two quick choices are both kept. When one fails, what is saved is shown again.
 */
export class SavedPreferences {
  /** The one that waits last. */
  private last: Promise<unknown> = Promise.resolve();
  private changes = 0;
  /** Those the window shows, or is about to. */
  shown: Preferences;

  constructor(
    private readonly settings: AppSettings,
    private saved: Preferences,
    private readonly apply: (preferences: Preferences) => void,
  ) {
    this.shown = saved;
  }

  /** Every setting, once the changes asked for before are saved. */
  read(): Promise<Settings> {
    return this.queue(async () => {
      const settings = await this.settings.read();
      this.saved = settings.preferences;
      if (!this.changes) this.show(this.saved);
      return settings;
    });
  }

  /** Once the changes asked for before are saved, or failed. */
  async settled() {
    await this.last;
  }

  /** Fails when it could not be saved. */
  async change(change: Partial<Preferences>): Promise<void> {
    this.changes++;
    this.show({ ...this.shown, ...change });
    try {
      await this.queue(async () => {
        this.saved = (await this.settings.read()).preferences;
        const next = { ...this.saved, ...change };
        await this.settings.write(next);
        this.saved = next;
      });
    } finally {
      // While others wait, what they chose stays shown.
      if (--this.changes === 0) this.show(this.saved);
    }
  }

  private show(preferences: Preferences) {
    this.shown = preferences;
    this.apply(preferences);
  }

  private queue<Result>(task: () => Promise<Result>): Promise<Result> {
    const result = this.last.then(task);
    // The next one starts whatever becomes of this one.
    this.last = result.catch(() => undefined);
    return result;
  }
}
