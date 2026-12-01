export const DUPLICATE_SIMILARITY_THRESHOLD = 0.5;

export function tokenizeNormalized(text: string): Set<string> {
  const normalized = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim();

  if (!normalized) {
    return new Set<string>();
  }

  return new Set(normalized.split(/\s+/).filter((token) => token.length > 0));
}

export function jaccardSimilarity(a: string, b: string): number {
  const tokensA = tokenizeNormalized(a);
  const tokensB = tokenizeNormalized(b);

  if (tokensA.size === 0 && tokensB.size === 0) {
    return 1;
  }
  if (tokensA.size === 0 || tokensB.size === 0) {
    return 0;
  }

  let intersection = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) {
      intersection += 1;
    }
  }

  const union = tokensA.size + tokensB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}
