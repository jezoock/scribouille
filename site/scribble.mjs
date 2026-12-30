// The drawing of the first screen: a scribble that calms down and becomes a line of writing, as in the icon of the application.

/** A smooth path through these points (Catmull-Rom). */
const smooth = points =>
  points
    .slice(1, -2)
    .map(([x, y], index) => {
      const [before, , after, last] = points.slice(index, index + 4);
      const near = [x + (after[0] - before[0]) / 6, y + (after[1] - before[1]) / 6];
      const far = [after[0] - (last[0] - x) / 6, after[1] - (last[1] - y) / 6];
      return `C${[...near, ...far, ...after].map(Math.round).join(' ')}`;
    })
    .join('');

/** Loops around the height `line`, wide at the start and none at the end, then a line, up to `length`. */
export const scribble = ({ loops = 10, width = 470, line = 175, length = 4000 } = {}) => {
  const steps = 8;
  const points = [];
  for (let step = 0; step <= loops * steps; step += 1) {
    const progress = step / (loops * steps);
    const angle = (step / steps) * 2 * Math.PI;
    // A hand is never regular: each loop has its own size and its own slant.
    const mood = 1 + 0.34 * Math.sin(2.4 * Math.floor(step / steps + 0.5) + 1) * (1 - progress);
    const size = (1 - progress) ** 1.35 * mood;
    const x = 60 + (width - 60) * progress ** 0.9 + size * (70 * Math.sin(angle) - 30 * Math.cos(angle));
    points.push([x, line + size * (115 * Math.cos(angle) - 5)]);
  }
  points.push([width + 60, line], [width + 160, line]);
  const [, [x, y]] = points;
  return `M${Math.round(x)} ${Math.round(y)}${smooth(points)}H${length}`;
};
