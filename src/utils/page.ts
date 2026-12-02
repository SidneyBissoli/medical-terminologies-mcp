/**
 * Text of the paginated searches (owner's decision 2026-12-02, option C).
 * The structured channel carries `offset`/`next_offset`; these lines say the
 * same thing in the Markdown, so a reader of the text alone also learns that
 * there is a next page and how to ask for it.
 */

/**
 * "50 results", or "50+ results" when the WHO cut the list (`resultChopped`):
 * without the "+" a cut list reads as the complete count.
 */
export function whoFoundLabel(total: number, chopped: boolean): string {
  return chopped ? `${total}+ results` : `${total} results`;
}

/**
 * Line said once per answer when the WHO cut the list: the pages end at the
 * cut, not at the last match, and the API has no way past it.
 */
export function whoChoppedLine(total: number, chopped: boolean): string {
  if (!chopped) return '';
  return `\n\n_The WHO cut this search at ${total} matches and offers no way past the cut: more match than these. Narrow the query or use \`within\` to reach them._`;
}

/** "top 25" on the first page (the wording before pagination), "26–50" after. */
export function showingRange(offset: number, shown: number): string {
  return offset === 0 ? `top ${shown}` : `${offset + 1}–${offset + shown}`;
}

/** Line appended after the results when there is a next page; '' otherwise. */
export function nextPageLine(offset: number, shown: number, total: number, next: number | null): string {
  if (next === null) return '';
  return `\n\n_Showing results ${offset + 1}–${offset + shown} of ${total}. Next page: call again with \`offset: ${next}\`._`;
}

/**
 * Answer for an `offset` past the end of a search that did match: without it
 * the empty page reads as "nothing matched".
 */
export function pastTheEndText(query: string, system: string, offset: number, total: number): string {
  return `No results at offset ${offset} for "${query}" in ${system}: the search matched ${total}, so the last page starts before offset ${total}.`;
}
