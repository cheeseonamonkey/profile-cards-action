/**
 * Latent semantic analysis over the repository corpus: truncated SVD of
 * the TF-IDF term–document matrix, computed as the eigendecomposition
 * of the document Gram matrix (cyclic Jacobi rotations — deterministic,
 * and zero dependencies, like everything else in this action).
 *
 * The curated taxonomy in `phases.ts` can only find themes it has words
 * for. The latent axes find the themes the corpus actually contains —
 * clusters of vocabulary that travel together across repositories —
 * and the timeline consumes them as extra evidence channels.
 */

import { range } from '../iter.js';
import type { RepoDocument } from '../model.js';
import { corpusTokenCounts, distinctiveTerms } from './topics.js';

/** One latent theme: a singular direction of the corpus, named by its heaviest terms. */
export interface LatentAxis {
  readonly id: string;
  /** The terms that name the axis — its heaviest repositories' distinctive vocabulary. */
  readonly terms: readonly { term: string; loading: number }[];
  /** Display label built from those terms, e.g. "Latent · bot / dewey / paper". */
  readonly label: string;
  /** Share of total corpus variance this axis explains. */
  readonly varianceShare: number;
  /** Repository nameWithOwner -> coordinate on this axis, positive side only. */
  readonly scores: ReadonlyMap<string, number>;
}

/** Vocabulary cap, heaviest terms first — the long tail is misspellings and one-off names, not themes. */
const MAX_VOCAB = 220;

/** Axes kept, at most — a card has room for a handful of discovered themes, not a spectrum. */
const MAX_AXES = 6;

/** An axis explaining less than this share of the corpus is noise, however clean its terms look. */
const MIN_VARIANCE_SHARE = 0.025;

/**
 * An axis carried by a single repository is that repository, not a theme:
 * the one repository on a real profile with curated topics otherwise
 * becomes its own latent axis.
 */
const MIN_AXIS_DOCS = 2;

/** Latent channel colours, in axis order — distinct from every taxonomy domain colour. */
function jacobiEigen(matrix: readonly (readonly number[])[]): { values: number[]; vectors: number[][] } {
  const n = matrix.length;
  const a = matrix.map((row) => [...row]);
  const v: number[][] = range(n).map((i) => range(n).map((j) => (i === j ? 1 : 0)));
  const pairs = range(n).flatMap((p) => range(n - p - 1).map((k) => ({ p, q: p + 1 + k })));
  const sweep = (remaining: number): void => {
    if (remaining <= 0) return;
    const off = pairs.reduce((sum, { p, q }) => sum + (a[p]?.[q] ?? 0) ** 2, 0);
    if (off < 1e-12) return;
    for (const { p, q } of pairs) {
      const apq = a[p]?.[q] ?? 0;
      if (Math.abs(apq) < 1e-14) continue;
      const theta = 0.5 * Math.atan2(2 * apq, (a[q]?.[q] ?? 0) - (a[p]?.[p] ?? 0));
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      for (const i of range(n)) {
        const rowA = a[i];
        const rowV = v[i];
        if (!rowA || !rowV) continue;
        const aip = rowA[p] ?? 0;
        const aiq = rowA[q] ?? 0;
        rowA[p] = c * aip + s * aiq;
        rowA[q] = -s * aip + c * aiq;
        const vip = rowV[p] ?? 0;
        const viq = rowV[q] ?? 0;
        rowV[p] = c * vip + s * viq;
        rowV[q] = -s * vip + c * viq;
      }
      const rowP = a[p];
      const rowQ = a[q];
      if (rowP && rowQ) {
        for (const i of range(n)) {
          const api = rowP[i] ?? 0;
          const aqi = rowQ[i] ?? 0;
          rowP[i] = c * api + s * aqi;
          rowQ[i] = -s * api + c * aqi;
        }
      }
    }
    sweep(remaining - 1);
  };
  sweep(100);
  return { values: range(n).map((i) => a[i]?.[i] ?? 0), vectors: v };
}

/**
 * Discover the corpus's latent themes. Axes are signed; each is flipped
 * so its heavier side is positive, and only that side is reported — the
 * negative side is the theme's absence, not a second theme.
 */
export function latentAxes(documents: readonly RepoDocument[]): LatentAxis[] {
  const n = documents.length;
  if (n < 4) return [];
  const counts = corpusTokenCounts(documents);
  const docFreq = new Map<string, number>();
  const mass = new Map<string, number>();
  counts.forEach((docCounts) => {
    for (const [term, count] of docCounts) {
      docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
      mass.set(term, (mass.get(term) ?? 0) + count);
    }
  });
  const vocab = [...mass.entries()]
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_VOCAB)
    .map(([term]) => term);
  if (vocab.length < 4) return [];
  const idf = new Map(vocab.map((term) => [term, Math.log((1 + n) / (1 + (docFreq.get(term) ?? 0))) + 1] as const));
  const matrix = vocab.map((term) => counts.map((docCounts) => (docCounts.get(term) ?? 0) * (idf.get(term) ?? 1)));
  const gram: number[][] = range(n).map((i) =>
    range(n).map((j) => range(vocab.length).reduce((dot, t) => dot + (matrix[t]?.[i] ?? 0) * (matrix[t]?.[j] ?? 0), 0))
  );
  const { values, vectors } = jacobiEigen(gram);
  const totalVariance = values.reduce((sum, value) => sum + Math.max(0, value), 0);
  if (totalVariance <= 0) return [];
  const order = values
    .map((value, index) => ({ value, index }))
    .filter((entry) => entry.value > 0)
    .toSorted((a, b) => b.value - a.value);
  const build = (entries: typeof order, built: LatentAxis[]): LatentAxis[] => {
    const entry = entries[0];
    if (!entry || built.length >= MAX_AXES) return built;
    const share = entry.value / totalVariance;
    if (share < MIN_VARIANCE_SHARE) return built;
    const vector = range(n).map((docIndex) => vectors[docIndex]?.[entry.index] ?? 0);
    const loadings = vocab.map((term, t) => ({
      term,
      loading: range(n).reduce((sum, d) => sum + (matrix[t]?.[d] ?? 0) * (vector[d] ?? 0), 0),
    }));
    const positive = loadings
      .filter((loading) => loading.loading > 0)
      .toSorted((a, b) => b.loading - a.loading)
      .slice(0, 8);
    const negative = loadings
      .filter((loading) => loading.loading < 0)
      .toSorted((a, b) => a.loading - b.loading)
      .slice(0, 8);
    const flip =
      negative.reduce((sum, loading) => sum + Math.abs(loading.loading), 0) >
      positive.reduce((sum, loading) => sum + loading.loading, 0);
    const side = (flip ? negative : positive).map((loading) => ({
      term: loading.term,
      loading: Math.abs(loading.loading),
    }));
    const scale = Math.sqrt(entry.value);
    const scores = new Map(
      documents
        .map((doc, docIndex) => [doc.nameWithOwner, (flip ? -1 : 1) * scale * (vector[docIndex] ?? 0)] as const)
        .filter(([, coordinate]) => coordinate > 0)
    );
    // Name the axis the way phases are named: by what its heaviest
    // repositories are distinctively about (distinctiveTerms — phrases,
    // shrinkage and attestation included). Raw loadings name axes
    // after whatever rare word happens to load hardest; the documents
    // themselves know better. The loading ranking survives as the
    // fallback for corpora too small to contrast.
    const topDocs = documents
      .filter((doc) => scores.has(doc.nameWithOwner))
      .toSorted((x, y) => (scores.get(y.nameWithOwner) ?? 0) - (scores.get(x.nameWithOwner) ?? 0))
      .slice(0, 4);
    const named = distinctiveTerms(topDocs, documents, 3).map(({ term, score }) => ({ term, loading: score }));
    const terms =
      named.length > 0
        ? named
        : side
            .map((candidate) => {
              const df = docFreq.get(candidate.term) ?? 0;
              return { ...candidate, rank: candidate.loading * (df / (df + 2)) };
            })
            .toSorted((x, y) => y.rank - x.rank)
            .slice(0, 3)
            .map(({ term, loading }) => ({ term, loading }));
    const axis: LatentAxis | null =
      terms.length === 0 || scores.size < MIN_AXIS_DOCS
        ? null
        : {
            id: `latent-${built.length}`,
            terms,
            label: `Latent · ${terms.map((term) => term.term).join(' / ')}`,
            varianceShare: share,
            scores,
          };
    return build(entries.slice(1), axis ? [...built, axis] : built);
  };
  return build(order, []);
}
