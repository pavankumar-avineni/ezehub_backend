/**
 * Small text similarity helpers (no database extension needed).
 * Used to spot complaints that describe the same problem in different words.
 */

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'in', 'on', 'of', 'is', 'are', 'was', 'were', 'to', 'at', 'and', 'for', 'from', 'with', 'it', 'its',
  'this', 'that', 'my', 'our', 'me', 'we', 'i', 'there', 'please', 'very', 'been', 'has', 'have', 'had', 'be', 'by', 'as', 'or',
  'room', 'since', 'again', 'still',
]);

/** "leaking", "leaks", "leakage", "leaked" -> "leak" */
const stem = (word) => {
  let w = word;
  if (w.length > 5 && w.endsWith('age')) w = w.slice(0, -3);
  else if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith('es')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s')) w = w.slice(0, -1);
  return w;
};

export const tokenize = (text) => String(text || '')
  .toLowerCase()
  .replace(/[^a-z0-9\s]/g, ' ')
  .split(/\s+/)
  .filter((w) => w && !STOP_WORDS.has(w))
  .map(stem);

const dice = (a, b) => {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  return (2 * shared) / (a.size + b.size);
};

const trigrams = (text) => {
  const padded = `  ${text} `;
  const set = new Set();
  for (let i = 0; i < padded.length - 2; i += 1) set.add(padded.slice(i, i + 3));
  return set;
};

/** 0 (nothing alike) to 1 (same words). Handles word order, plurals and small typos. */
export const titleSimilarity = (a, b) => {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (!ta.length || !tb.length) return 0;
  const byWords = dice(new Set(ta), new Set(tb));
  const byLetters = dice(trigrams([...new Set(ta)].sort().join(' ')), trigrams([...new Set(tb)].sort().join(' ')));
  return Math.max(byWords, byLetters);
};
