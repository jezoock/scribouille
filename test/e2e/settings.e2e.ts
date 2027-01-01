import { describe, expect } from 'vitest';
import { installOfficial } from '../plugins/tools';
import { scenario, type Application, type Computer } from './computer';

/** The look of the text of a document, as it is drawn. */
const look = (app: Application) =>
  app.run(() => {
    const { fontSize, fontFamily } = getComputedStyle(document.querySelector('sc-document:not([hidden]) .km-editor__content p')!);
    const { classList, dataset } = document.documentElement;
    return { theme: classList.contains('km-theme-dark') ? 'dark' : 'light', size: parseFloat(fontSize), font: fontFamily, textSize: dataset.textSize, textFont: dataset.textFont };
  });

const prepare = async (computer: Computer) => {
  await computer.write(computer.project('Roman', 'Notes.md'), '# Notes\n\nIl pleut.\n');
  // The file has no size and no font, as in the first version.
  await computer.hasOpened(computer.project('Roman'));
};

describe('the settings', () => {
  scenario('of the first version are read, then changed, and found again after a restart', async computer => {
    await prepare(computer);
    await installOfficial(computer.pluginsFolder, 'review');
    await (await computer.installClaude()).will('answer');
    const app = await computer.start();
    await app.click('.sc-welcome__project');
    await app.open('Notes');
    const former = await look(app);
    expect(former).toMatchObject({ theme: 'light', textSize: 'normal', textFont: 'serif' });

    await app.press('Control+,');
    await app.click('sc-settings-appearance [data-value="dark"]');
    await app.click('sc-settings-appearance [data-value="extraLarge"]');
    await app.click('sc-settings-appearance [data-value="typewriter"]');
    await app.click('#sc-settings-tab-review--program');
    await app.click('review-settings [data-program="claude"]');
    await app.sees('review-settings [data-program="claude"][aria-current="true"]');
    const chosen = { theme: 'dark', textSize: 'extraLarge', textFont: 'typewriter', provider: 'claude' };
    await expect.poll(async () => (await computer.settings()).preferences).toEqual(chosen);
    await app.press('Escape');
    await app.canWrite('Notes');
    const now = await look(app);
    expect(now).toMatchObject({ theme: 'dark', textSize: 'extraLarge', textFont: 'typewriter' });
    expect(now.size).toBeGreaterThan(former.size);
    expect(now.font).not.toBe(former.font);
    await app.close();

    const again = await computer.start();
    // The project opens again by itself.
    await again.open('Notes');
    expect(await look(again)).toEqual(now);
    await again.press('Control+,');
    await again.click('#sc-settings-tab-review--program');
    await again.sees('review-settings [data-program="claude"][aria-current="true"]');
    await again.close();
    expect((await computer.settings()).preferences).toEqual(chosen);
  });

  scenario('that are damaged do not prevent the start, and are kept aside', async computer => {
    const damaged = '{"version":1,"preferences":{"theme":"da';
    await computer.write(computer.settingsFile, damaged);
    const app = await computer.start();
    await app.sees('.sc-welcome__name');
    await app.press('Control+,');
    await app.click('sc-settings-appearance [data-value="dark"]');
    await expect.poll(async () => (await computer.settings().catch(() => undefined))?.preferences.theme).toBe('dark');
    expect(await computer.read(computer.settingsFile.replace('settings.json', 'settings.backup-1.json'))).toBe(damaged);
    await app.close();
  });
});
