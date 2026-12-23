import { Component, Event, EventEmitter, Host, Prop, h } from '@stencil/core';
import type { Backend } from '../../backend/backend';
import type { EntryPath, Project } from '../../backend/generated';
import { fr as texts } from '../../i18n/fr';
import type { EntryMovedDetail, ErrorDetail, OpenDocumentDetail } from '../../zones';

/**
 * The left panel: the documents of the project. A placeholder until T10 fills it with the tree. `sc-app` makes a new one for
 * each project.
 */
@Component({
  tag: 'sc-documents',
  styleUrl: 'sc-documents.scss',
})
export class ScDocuments {
  @Prop() backend!: Backend;
  @Prop() project!: Project;
  /** The document the middle shows, to mark it. */
  @Prop() current?: EntryPath;
  /** To call, and wait for, before a move or a trash: false when a document could not be saved, and nothing must be done. */
  @Prop() save!: () => Promise<boolean>;

  @Event() scOpenDocument!: EventEmitter<OpenDocumentDetail>;
  @Event() scEntryMoved!: EventEmitter<EntryMovedDetail>;
  @Event() scError!: EventEmitter<ErrorDetail>;

  render() {
    return (
      <Host>
        <h2 class="sc-documents__title">{texts.documents}</h2>
        <p class="sc-documents__empty">{texts.documentsPlaceholder}</p>
      </Host>
    );
  }
}
