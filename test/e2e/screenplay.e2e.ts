import { describe, expect } from 'vitest';
import { fr } from '../../src/i18n/fr';
import { installOfficial } from '../plugins/tools';
import { scenario, type Application } from './computer';

const texts = fr.settings.plugins;

const turn = async (app: Application, on: boolean) => {
  await app.reloads(() => app.click('sc-settings-plugins [data-plugin="screenplay"] [role="switch"]'));
  await app.sees('.sc-settings-plugins__news', texts.wasTurned('Scénario', on));
  await app.press('Escape');
  await app.seesNo('sc-settings dialog');
};

describe('a screenplay', () => {
  scenario('is written with its plugin, and waits for it when it is off', async computer => {
    const film = computer.project('Roman', 'Film.fountain');
    await computer.write(film, 'INT. GARE - NUIT\n\nLe train entre en gare.\n');
    await computer.write(computer.project('Roman', 'Film', 'Plan.md'), 'Un plan.\n');
    await computer.hasOpened(computer.project('Roman'));
    await installOfficial(computer.pluginsFolder, 'screenplay');

    const app = await computer.start();
    await app.click('.sc-welcome__project', 'Roman');
    await app.open('Film');
    await app.sees('sc-document:not([hidden]) .km-editor--screenplay');
    await app.press('Control+End');
    await app.press('Enter');
    await app.press('Control+3');
    await app.type('JEANNE');
    await app.press('Enter');
    await app.type('Il est tard.');
    await app.press('Enter');
    await app.press('Control+6');
    await app.type('FONDU AU NOIR :');
    await app.press('Enter');
    await app.press('Control+1');
    await app.type('EXT. QUAI - JOUR');
    const written = 'INT. GARE - NUIT\n\nLe train entre en gare.\n\nJEANNE\nIl est tard.\n\n> FONDU AU NOIR :\n\nEXT. QUAI - JOUR\n';
    await expect.poll(() => computer.read(film)).toBe(written);

    await app.click('[data-settings]');
    await app.click('#sc-settings-tab-plugins');
    await turn(app, false);
    await app.sees('.sc-editor__missing', fr.pluginNeeded('Scénario'));
    // One entry with its folder, as before.
    await app.sees('.ds-tree__label', 'Film');
    expect(await app.run(() => document.querySelectorAll('.ds-tree__item').length)).toBe(1);
    expect(await computer.read(film)).toBe(written);

    await app.click('.sc-editor__missing [data-action="plugins"]');
    await turn(app, true);
    await app.canWrite('Film');
    await app.press('Control+End');
    await app.type(' - PLUS TARD');
    await expect.poll(() => computer.read(film)).toBe(written.replace('JOUR', 'JOUR - PLUS TARD'));
    await app.close();
  });
});
