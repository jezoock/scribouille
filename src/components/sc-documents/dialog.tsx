import { FunctionalComponent, h } from '@stencil/core';
import { fr as texts } from '../../i18n/fr';

interface Props {
  title: string;
  /** The text of the button that does it. Without one, the dialog only closes. */
  action?: string;
  /** The text of the button that gives up, when "Annuler" does not fit. */
  dismiss?: string;
  onConfirm: () => void;
  onCancel: () => void;
  refElement: (element?: HTMLDialogElement) => void;
}

/**
 * A question to the user in a native modal dialog, which keeps the keyboard and the pointer in it. The component opens it with
 * `showModal`. Escape, the button that gives up and a click beside it cancel.
 */
export const Dialog: FunctionalComponent<Props> = ({ title, action, dismiss = texts.cancel, onConfirm, onCancel, refElement }, children) => (
  <dialog
    class="sc-documents__dialog"
    role="dialog"
    aria-labelledby="sc-documents-dialog-title"
    ref={refElement}
    // The shortcuts of the window would hide the panel, and the dialog with it, while it still holds the page.
    onKeyDown={(event: KeyboardEvent) => event.stopPropagation()}
    onCancel={(event: Event) => {
      event.preventDefault();
      onCancel();
    }}
    onClick={(event: MouseEvent) => event.target === event.currentTarget && onCancel()}
  >
    <form
      onSubmit={(event: Event) => {
        event.preventDefault();
        onConfirm();
      }}
    >
      <h3 id="sc-documents-dialog-title">{title}</h3>
      {children}
      <div class="sc-documents__buttons">
        <ds-trigger type="button" mods="stl-2" data-answer="cancel" onClick={onCancel}>
          {dismiss}
        </ds-trigger>
        {action && (
          <ds-trigger type="button" mods="stl-1" data-answer="confirm" onClick={onConfirm}>
            {action}
          </ds-trigger>
        )}
      </div>
    </form>
  </dialog>
);
