// The side panels: their widths, what is kept between two starts, and how they share the window with the text. A detail of the
// window, not a setting of the contract: it is kept in `localStorage`.

export type Side = 'left' | 'right';

export interface Panel {
  open: boolean;
  /** The width the user chose, in pixels. The window may give it less: see `fit`. */
  width: number;
  /** The one that is seen, when plugins add some to this side: the key of its point. By default, the one of the application. */
  shown?: string;
}

export type Panels = Record<Side, Panel>;

export const sides: Side[] = ['left', 'right'];

export const limits = {
  left: { min: 200, max: 420, initial: 248 },
  right: { min: 240, max: 480, initial: 296 },
} as const;

/** What the text keeps for itself when the panels are beside it. */
export const textMin = 480;

/** Under this width of the window, the panels cannot both be beside the text: they open over it, one at a time. */
export const narrowBelow = limits.left.min + limits.right.min + textMin;

const storageKey = 'sc-layout';

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

const initialPanels = (): Panels => ({
  left: { open: true, width: limits.left.initial },
  right: { open: false, width: limits.right.initial },
});

/** The panels as they were left. A value that is missing or wrong gets its initial one. */
export const loadPanels = (): Panels => {
  const panels = initialPanels();
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Partial<Record<Side, Partial<Panel>>> | null;
    for (const side of sides) {
      const { open, width, shown } = stored?.[side] ?? {};
      if (typeof open === 'boolean') panels[side].open = open;
      if (Number.isFinite(width)) panels[side].width = clamp(Math.round(width as number), limits[side].min, limits[side].max);
      if (typeof shown === 'string') panels[side].shown = shown;
    }
  } catch {
    // No storage, or not JSON: the initial panels are fine.
  }
  return panels;
};

export const savePanels = (panels: Panels) => {
  try {
    localStorage.setItem(storageKey, JSON.stringify(panels));
  } catch {
    // The panels then start as initially: nothing to tell the user.
  }
};

const viewKey = (project: string) => `sc-view:${project}`;

/** The view of a plugin that a project was left in. It may be gone since. */
export const loadView = (project: string) => {
  try {
    return localStorage.getItem(viewKey(project)) ?? undefined;
  } catch {
    return undefined;
  }
};

/** Undefined: the tree and the text. */
export const saveView = (project: string, view?: string) => {
  try {
    if (view) localStorage.setItem(viewKey(project), view);
    else localStorage.removeItem(viewKey(project));
  } catch {
    // As for the panels.
  }
};

/**
 * The width each panel has in a window of this width, beside the text: when the chosen ones leave the text less than `textMin`,
 * the open panels give up the space, each in proportion of what it has above its minimum. The window is not narrow.
 */
export const fit = (panels: Panels, viewport: number): Record<Side, number> => {
  const open = sides.filter(side => panels[side].open);
  const widths = { left: panels.left.width, right: panels.right.width };
  const excess = open.reduce((sum, side) => sum + widths[side], 0) - (viewport - textMin);
  const spare = open.reduce((sum, side) => sum + widths[side] - limits[side].min, 0);
  if (excess > 0 && spare > 0) {
    for (const side of open) widths[side] -= Math.ceil((excess * (widths[side] - limits[side].min)) / spare);
  }
  return widths;
};

/** How far a panel can be widened in a window of this width, without taking the text its minimum. */
export const maxWidth = (side: Side, panels: Panels, viewport: number): number => {
  const other = side === 'left' ? 'right' : 'left';
  const taken = panels[other].open ? fit(panels, viewport)[other] : 0;
  return clamp(viewport - textMin - taken, limits[side].min, limits[side].max);
};
