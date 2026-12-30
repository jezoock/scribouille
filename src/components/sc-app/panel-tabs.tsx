import { FunctionalComponent, h } from '@stencil/core';

interface Props {
  label: string;
  panels: { key: string; label: string }[];
  /** A key of `panels`. */
  shown: string;
  onChoose: (key: string) => void;
}

export const panelId = (key: string) => `sc-app-panel-${key}`;
export const tabId = (key: string) => `sc-app-tab-${key}`;

/** The choice between the panels of a side, when it has several: the arrows go from one to another. */
export const PanelTabs: FunctionalComponent<Props> = ({ label, panels, shown, onChoose }) => {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const { length } = panels;
    const index = panels.findIndex(({ key }) => key === shown);
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const { key } = panels[(next + length) % length];
    onChoose(key);
    (event.currentTarget as Element).querySelector<HTMLElement>(`#${tabId(key)}`)?.focus();
  };
  return (
    <div key="tabs" class="sc-app__tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {panels.map(({ key, label }) => (
        <button
          key={key}
          id={tabId(key)}
          type="button"
          role="tab"
          title={label}
          aria-selected={String(key === shown)}
          aria-controls={panelId(key)}
          tabindex={key === shown ? '0' : '-1'}
          onClick={() => onChoose(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
};
