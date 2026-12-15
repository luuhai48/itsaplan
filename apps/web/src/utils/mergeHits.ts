// Adds the extra hits to a list's own hits, each hit once: before them when extraFirst,
// after them otherwise.
export function mergeHits<T extends { id: number }>(
  own: T[],
  extra: T[],
  extraFirst: boolean,
): T[] {
  const [first, second] = extraFirst ? [extra, own] : [own, extra];
  const seen = new Set(first.map((hit) => hit.id));
  return [...first, ...second.filter((hit) => !seen.has(hit.id))];
}
