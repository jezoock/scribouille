// What a program can check of the rules of accessibility, on the page of a browser test.
import axe, { type Result } from 'axe-core';
import { expect } from 'vitest';
import { commands } from 'vitest/browser';

const rules = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** By rule, the elements of a library that it is wrong about, or that only the library can change. */
type Known = Record<string, string>;

/** An open folder has the name of its label. The text that the rule sees in it is the one of its children. */
const everywhere: Known = { 'label-content-name-mismatch': '.ds-tree__item[aria-expanded="true"]' };

const settled = async () => {
  // A tooltip stays a moment once the pointer left it, over what is under its button.
  await expect.poll(() => document.querySelector('.ds-tooltip.--is-shown:not(:focus-within)')).toBeNull();
  await Promise.all(document.getAnimations().map(animation => animation.effect?.getComputedTiming().iterations !== Infinity && animation.finished.catch(() => {})));
};

const describeNodes = ({ id, help, nodes }: Result, known: Known) =>
  nodes
    .filter(({ element }) => ![everywhere[id], known[id]].some(selector => selector && element!.matches(selector)))
    .map(({ element, failureSummary }) => `${id}: ${help}\n${(element!.cloneNode() as Element).outerHTML}\n${failureSummary}`);

/** Something is above it, such as what goes with a panel over the text of a narrow window: nobody reads it. */
const isCovered = (element: Element) => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return !element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
};

/** Nothing to compute, and what the opaque panel of a review leaves in sight behind it. */
const harmless = ['emptyValue', 'elmPartiallyObscuring'];

/**
 * What the page breaks, and the texts whose contrast could not be computed. In the dark mode only the colors change.
 */
export const problems = async (scheme: 'light' | 'dark', known: Known = {}) => {
  await commands.emulateColorScheme(scheme);
  // The rules do not know that a modal dialog is above everything.
  document.querySelectorAll<HTMLElement>('dialog:modal').forEach(({ style }) => (style.zIndex = '9999'));
  await settled();
  const { violations, incomplete } = await axe.run(document, {
    runOnly: scheme === 'light' ? rules : { type: 'rule', values: ['color-contrast'] },
    resultTypes: ['violations', 'incomplete'],
    elementRef: true,
  });
  const unsure = incomplete.map(result => ({ ...result, nodes: result.nodes.filter(({ any, element }) => !harmless.includes(any[0]?.data?.messageKey) && !isCovered(element!)) }));
  return [...violations, ...unsure].flatMap(result => describeNodes(result, known));
};
