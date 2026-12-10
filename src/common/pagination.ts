/** The plain shape of `PaginationResponse`, safe to spread into a list payload. */
export type PageInfo = {
  count: number;
  prev: number | null;
  next: number | null;
};

/**
 * `{ count, prev, next }` for a page at `offset` of `limit` rows out of `count`. `prev` and `next`
 * are the offsets to request for the neighbouring pages, or null when there is none.
 */
export function paginate(
  count: number,
  limit: number,
  offset: number,
): PageInfo {
  return {
    count,
    prev: offset > 0 ? Math.max(offset - limit, 0) : null,
    next: offset + limit < count ? offset + limit : null,
  };
}

/** Escapes `%`, `_` and `\` so user text is matched literally inside an ILIKE pattern. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * Splits a search box into words for "every word must appear" matching, like the old frontend's
 * `productSearchTokens`: at most 8 distinct words of at most 48 characters.
 */
export function searchTokens(
  value: string | undefined,
  maxTokens = 8,
  maxLength = 48,
): string[] {
  const words = (value ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, maxTokens)
    .map((word) => word.slice(0, maxLength));
  return [...new Set(words)];
}
