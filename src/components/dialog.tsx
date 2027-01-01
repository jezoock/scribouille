import { FunctionalComponent, h } from '@stencil/core';

interface Props {
  /** The id of the title, unique in the page. */
  id: string;
  title: string;
  /** Escape, or a click beside the dialog. Not called while `busy`. */
  onClose: () => void;
  busy?: boolean;
  wide?: boolean;
}

/** Where the button of the mouse was pressed: a selection that starts in a field and ends beside the dialog is not a click there. */
let pressed: EventTarget | null = null;

/**
 * The frame of the dialogs of the settings and of the plugins: a native modal dialog, which keeps the keyboard and the pointer in it. The component opens it
 * with `openDialog`, once it is in the page.
 */
export const Dialog: FunctionalComponent<Props> = ({ id, title, onClose, busy, wide }, children) => {
  const close = (event: Event) => {
    event.preventDefault();
    if (!busy) onClose();
  };
  return (
    <dialog
      key={id}
      class={{ 'sc-dialog': true, '--wide': !!wide }}
      role="dialog"
      aria-labelledby={id}
      // The shortcuts of the window would hide the panel, and the dialog with it, while it still holds the page. Escape is read
      // here: a web view closes a dialog at the second one, whatever its `cancel` event says.
      onKeyDown={(event: KeyboardEvent) => {
        event.stopPropagation();
        if (event.key === 'Escape') close(event);
      }}
      onCancel={close}
      onMouseDown={(event: MouseEvent) => {
        // The one on top, when a dialog is in another one.
        event.stopPropagation();
        pressed = event.target;
      }}
      onClick={(event: MouseEvent) => pressed === event.currentTarget && event.target === event.currentTarget && close(event)}
    >
      <div class="sc-dialog__body">
        <h2 id={id}>{title}</h2>
        {children}
      </div>
    </dialog>
  );
};

/** Opens the dialog of a component, and puts the keyboard on this element of it. */
export const openDialog = async (host: HTMLElement, first: string) => {
  const dialog = host.querySelector('dialog');
  if (!dialog) return;
  // A test in the simulated DOM has no `showModal`.
  if (!dialog.open) dialog.showModal?.();
  const element = dialog.querySelector<HTMLElement & { componentOnReady?: () => Promise<unknown> }>(first);
  await element?.componentOnReady?.();
  element?.focus();
};
