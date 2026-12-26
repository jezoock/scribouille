import { FunctionalComponent, h } from '@stencil/core';
import { fr } from '../../i18n/fr';
import type { HelpKind } from './words';

const texts = fr.github.help;

const Steps: FunctionalComponent<{ steps: string[] }> = ({ steps }) => (
  <ol class="sc-github__steps">
    {steps.map(step => (
      <li>{step}</li>
    ))}
  </ol>
);

/** How to get out of a failure, step by step. The application cannot open a browser: the addresses are typed. */
export const Help: FunctionalComponent<{ kind: HelpKind; Title?: 'h3' | 'h4' }> = ({ kind, Title = 'h3' }) =>
  kind === 'install' ? (
    <div class="sc-github__help">
      <p>{texts.installIntro}</p>
      <ul class="sc-github__steps">
        {texts.installSystems.map(step => (
          <li>{step}</li>
        ))}
      </ul>
      <p>{texts.installEnd}</p>
    </div>
  ) : (
    <div class="sc-github__help">
      <p>{texts.signedOutIntro}</p>
      <Title>{texts.cliTitle}</Title>
      <Steps steps={texts.cliSteps} />
      <Title>{texts.windowsTitle}</Title>
      <p>{texts.windowsText}</p>
    </div>
  );
