/**
 * Which edges of a horizontally scrolling box have more content beyond them: "l" (scrolled away from the start), "r" (more to the
 * right), both, or "" when everything fits. Drives the soft edge fade on code blocks and tables.
 */
export function scrollEdges(scrollLeft: number, scrollWidth: number, clientWidth: number, slack = 1): string {
  const max = scrollWidth - clientWidth;
  if (!(max > slack)) return '';
  return (scrollLeft > slack ? 'l' : '') + (scrollLeft < max - slack ? 'r' : '');
}
