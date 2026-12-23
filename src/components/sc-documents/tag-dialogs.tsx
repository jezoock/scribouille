// The dialogs of the tags: the list of those of the project, the name and the color of one, and the question before a deletion.
import { FunctionalComponent, h } from '@stencil/core';
import type { EntryPath, Tag, TagColor, TagId } from '../../backend/generated';
import { fr as texts } from '../../i18n/fr';
import { IconButton } from '../icon-button';
import { Dialog } from './dialog';
import { tagColors } from './tags';

export type TagDialog =
  | {
      kind: 'list';
      /** The button that has the keyboard when the dialog appears: that of the tag the user comes back from. */
      focus?: TagId;
    }
  | {
      kind: 'edit';
      /** None: a new tag. */
      id?: TagId;
      /** What is typed and chosen. */
      name: string;
      color: TagColor;
      /** The entry a new tag is put on. */
      path?: EntryPath;
      /** The list to come back to. */
      fromList?: boolean;
      error?: string;
    }
  | { kind: 'delete'; id: TagId };

interface Props {
  dialog: TagDialog;
  tags: Tag[];
  /** How many entries have the tag to delete. */
  count: number;
  onConfirm: () => void;
  onCancel: () => void;
  refElement: (element?: HTMLDialogElement) => void;
  onEdit: (tag: Tag) => void;
  onDelete: (tag: Tag) => void;
  onNew: () => void;
}

const markOf = (color: TagColor) => <span class="sc-tag-mark" style={{ '--sc-tag': `var(--sc-color-tag-${color})` }} aria-hidden="true"></span>;

export const TagDialogs: FunctionalComponent<Props> = ({ dialog, tags, count, onConfirm, onCancel, refElement, onEdit, onDelete, onNew }) => {
  const common = { onConfirm, onCancel, refElement };
  if (dialog.kind === 'list') {
    return (
      <Dialog {...common} title={texts.tagsDialogTitle} dismiss={texts.close}>
        <ul class="sc-documents__tags">
          {tags.map(tag => (
            <li key={tag.id}>
              {markOf(tag.color)}
              <span class="sc-documents__tag-name">{tag.name}</span>
              <IconButton icon="pencil" label={texts.editTag(tag.name)} data-edit={tag.id} data-initial={dialog.focus === tag.id ? '' : undefined} onClick={() => onEdit(tag)} />
              <IconButton icon="delete" label={texts.deleteTag(tag.name)} position="bottom-right" data-delete={tag.id} onClick={() => onDelete(tag)} />
            </li>
          ))}
        </ul>
        <ds-trigger type="button" mods="stl-3" data-new-tag="" onClick={onNew}>
          {texts.newTag}
        </ds-trigger>
      </Dialog>
    );
  }
  if (dialog.kind === 'delete') {
    const { name } = tags.find(tag => tag.id === dialog.id)!;
    return (
      <Dialog {...common} title={texts.deleteTagTitle(name)} action={texts.deleteTagAction}>
        <p>{texts.deleteTagContent(count)}</p>
      </Dialog>
    );
  }
  const former = tags.find(tag => tag.id === dialog.id);
  return (
    <Dialog {...common} title={former ? texts.editTagTitle(former.name) : texts.newTagTitle} action={former ? texts.saveTag : texts.createTag}>
      <label class="sc-documents__field">
        <span>{texts.tagName}</span>
        <input
          type="text"
          name="tag"
          autocomplete="off"
          spellcheck="false"
          maxLength={60}
          data-initial=""
          value={dialog.name}
          aria-invalid={dialog.error ? 'true' : undefined}
          aria-describedby={dialog.error ? 'sc-documents-tag-error' : undefined}
          onInput={(event: Event) => (dialog.name = (event.target as HTMLInputElement).value)}
        />
      </label>
      <p id="sc-documents-tag-error" class="sc-documents__error" role="alert">
        {dialog.error}
      </p>
      <fieldset
        class="sc-documents__colors"
        // A form without a submit button does not submit itself from a radio button.
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          onConfirm();
        }}
      >
        <legend>{texts.tagColor}</legend>
        {tagColors.map(color => (
          <label key={color}>
            <input type="radio" name="color" value={color} checked={color === dialog.color} onChange={() => (dialog.color = color)} />
            {markOf(color)}
            <span>{texts.tagColors[color]}</span>
          </label>
        ))}
      </fieldset>
    </Dialog>
  );
};
