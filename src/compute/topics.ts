/** The corpus as text: tokenization, phrase mining and distinctive-term scoring over repository documents. */

import type { RepoDocument } from '../model.js';

/**
 * Words that carry no topic signal in repository prose. Deliberately small
 * and English-only — a stop list is an editorial choice, and a short one
 * fails visibly (a bland word ranks) rather than silently (a real topic is
 * swallowed). Project-generic GitHub vocabulary joins the grammar words:
 * "app" or "api" on their own say almost nothing about what work is about.
 */
const STOPWORDS: ReadonlySet<string> = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'into',
  'your',
  'you',
  'that',
  'this',
  'are',
  'was',
  'were',
  'has',
  'have',
  'had',
  'its',
  'it',
  'of',
  'on',
  'in',
  'to',
  'a',
  'an',
  'by',
  'at',
  'as',
  'is',
  'or',
  'be',
  'via',
  'using',
  'use',
  'used',
  'app',
  'apps',
  'api',
  'web',
  'tool',
  'tools',
  'simple',
  'small',
  'tiny',
  'new',
  'one',
  'all',
  'any',
  'can',
  'get',
  'set',
  'based',
  'over',
]);

/** Field weights: a topic tag is a human curating, a name is shorthand, prose is prose. */
const TOPIC_WEIGHT = 3;
const NAME_WEIGHT = 2;

/** Split camelCase, kebab, snake and prose into lowercase word tokens. */
export function tokenize(text: string): string[] {
  return (
    text
      // A dotted token is a domain or a versioned name — "chess.com",
      // "node.js": its head is the word, the rest is addressing.
      .replace(/([A-Za-z0-9]+)(?:\.[A-Za-z0-9]+)+/g, '$1')
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length >= 3 && !STOPWORDS.has(token) && !/^\d+$/.test(token))
  );
}

/**
 * Tokens that name the corpus's owner rather than its subject: the login
 * itself, tokenized from every document's owner prefix. On a real profile
 * the login otherwise ranks near the top (the profile repository and the
 * `<login>.github.io` repository both carry it) — it is provenance, not a
 * topic.
 */
function ownerStopwords(documents: readonly RepoDocument[]): ReadonlySet<string> {
  return new Set(documents.flatMap((doc) => tokenize(doc.nameWithOwner.split('/')[0] ?? '')));
}

/** One document as a weighted token multiset (topics ×3, name ×2, description ×1), minus owner tokens. */
function weightedTokens(doc: RepoDocument, stop: ReadonlySet<string> = new Set()): string[] {
  const keep = (tokens: string[]) => tokens.filter((token) => !stop.has(token));
  return [
    ...keep(doc.topics.flatMap((topic) => tokenize(topic))).flatMap((t) => [t, t, t].slice(0, TOPIC_WEIGHT)),
    ...keep(tokenize(doc.name)).flatMap((t) => [t, t].slice(0, NAME_WEIGHT)),
    ...keep(tokenize(doc.description ?? '')),
  ];
}

/**
 * Every document as a weighted token-count map — the term–document
 * matrix source for the latent analysis in `lsa.ts`, with the same
 * field weights and owner stopwords the term scoring uses, so both
 * methods read the same corpus.
 */
export function corpusTokenCounts(documents: readonly RepoDocument[]): readonly ReadonlyMap<string, number>[] {
  const stop = ownerStopwords(documents);
  return documents.map((doc) => {
    const counts = new Map<string, number>();
    for (const token of weightedTokens(doc, stop)) counts.set(token, (counts.get(token) ?? 0) + 1);
    return counts;
  });
}

/**
 * The vocabulary fit to *name* things with: tokens attested as whole
 * words somewhere in the corpus, plus adjacent pairs attested in raw
 * text. Camel splitting manufactures fragments — "track" out of
 * PoolTrack — that no one ever wrote as a word; a fragment may still
 * count as evidence, but it cannot headline a label. Attestation is
 * a property of the corpus's own writing, not an editorial list.
 */
export function labelVocabulary(documents: readonly RepoDocument[]): ReadonlySet<string> {
  const stop = ownerStopwords(documents);
  const rawTokens = (text: string): string[] =>
    text
      .replace(/([A-Za-z0-9]+)(?:\.[A-Za-z0-9]+)+/g, '$1')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length >= 3 && !STOPWORDS.has(token) && !/^\d+$/.test(token) && !stop.has(token));
  const vocabulary = new Set<string>();
  for (const doc of documents) {
    const sequences = [
      ...doc.topics.map((topic) => rawTokens(topic)),
      rawTokens(doc.name),
      rawTokens(doc.description ?? ''),
    ];
    for (const sequence of sequences) {
      for (const token of sequence) vocabulary.add(token);
      for (const pair of bigrams(sequence)) vocabulary.add(pair);
    }
  }
  return vocabulary;
}

/** One document as per-field token sequences — each topic on its own, the name, the description. */
function tokenSequences(doc: RepoDocument, stop: ReadonlySet<string>): string[][] {
  const keep = (tokens: string[]) => tokens.filter((token) => !stop.has(token));
  return [
    ...doc.topics.map((topic) => keep(tokenize(topic))),
    keep(tokenize(doc.name)),
    keep(tokenize(doc.description ?? '')),
  ].filter((sequence) => sequence.length > 0);
}

/** Field weight of a sequence, by position in tokenSequences' output shape. */
function sequenceWeight(doc: RepoDocument, sequenceIndex: number): number {
  if (sequenceIndex < doc.topics.length) return TOPIC_WEIGHT;
  if (sequenceIndex === doc.topics.length) return NAME_WEIGHT;
  return 1;
}

/** Adjacent pairs of a sequence, as "first second" strings. */
function bigrams(sequence: readonly string[]): string[] {
  return sequence.slice(0, -1).map((token, i) => `${token} ${sequence[i + 1] ?? ''}`);
}

/**
 * Occurrences a phrase must reach, and the pointwise mutual information
 * it must clear, to count as a phrase of the corpus. Two sightings is
 * the smallest evidence a pairing is a habit rather than an accident;
 * PMI ≥ 1 asks the pair to co-occur at least e× more often than its
 * parts would by chance. Both are properties of the corpus's language,
 * not of any one profile.
 */
const MIN_PHRASE_OCCURRENCES = 2;
const MIN_PHRASE_PMI = 1;

/**
 * The corpus's phrases: adjacent token pairs that recur and cohere —
 * "paper trading", "word embeddings", "machine learning". A bare word
 * is often a fragment or an ambiguity; a phrase is a topic a reader
 * can recognise. Mined from every document's field sequences.
 */
export function phrases(documents: readonly RepoDocument[]): ReadonlySet<string> {
  const stop = ownerStopwords(documents);
  const sequences = documents.flatMap((doc) => tokenSequences(doc, stop));
  const total = sequences.reduce((sum, sequence) => sum + sequence.length, 0);
  const unigrams = new Map<string, number>();
  const pairs = new Map<string, number>();
  for (const sequence of sequences) {
    for (const token of sequence) unigrams.set(token, (unigrams.get(token) ?? 0) + 1);
    for (const pair of bigrams(sequence)) pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
  }
  return new Set(
    [...pairs]
      .filter(([pair, count]) => {
        if (count < MIN_PHRASE_OCCURRENCES) return false;
        const [first, second] = pair.split(' ');
        const expected = ((unigrams.get(first ?? '') ?? 0) * (unigrams.get(second ?? '') ?? 0)) / Math.max(1, total);
        return expected > 0 && Math.log(count / expected) >= MIN_PHRASE_PMI;
      })
      .map(([pair]) => pair)
  );
}

/**
 * Weighted counts over unigrams plus the corpus's phrases, for one
 * set of documents. Each document's evidence for a term saturates at
 * TOPIC_WEIGHT — the strongest single field signal — so repetition
 * inside one repository cannot impersonate a theme its neighbours
 * share; only accumulation across documents builds a term's mass.
 */
function termCounts(
  documents: readonly RepoDocument[],
  phraseSet: ReadonlySet<string>,
  stop: ReadonlySet<string>
): Map<string, number> {
  const counts = new Map<string, number>();
  const merge = (local: ReadonlyMap<string, number>) => {
    for (const [term, count] of local) {
      counts.set(term, (counts.get(term) ?? 0) + Math.min(count, TOPIC_WEIGHT));
    }
  };
  for (const docCounts of corpusTokenCounts(documents)) merge(docCounts);
  for (const doc of documents) {
    const local = new Map<string, number>();
    tokenSequences(doc, stop).forEach((sequence, index) => {
      const weight = sequenceWeight(doc, index);
      for (const pair of bigrams(sequence)) {
        if (phraseSet.has(pair)) local.set(pair, (local.get(pair) ?? 0) + weight);
      }
    });
    merge(local);
  }
  return counts;
}

export interface DistinctiveTerm {
  readonly term: string;
  /** Weighted log-odds z-score against the background corpus. */
  readonly score: number;
}

/**
 * Total prior mass of the log-odds shrinkage, spread over the
 * vocabulary in proportion to background rates. Ten is deliberately
 * weak: enough that a word seen once cannot outrank a word an phase
 * genuinely shares, light enough that real distinctiveness survives.
 */
const PRIOR_MASS = 10;

/**
 * What a subset of the corpus is *about*, against the rest of it:
 * weighted log-odds with an informative prior (Monroe, Colaresi &
 * Quinn's "fightin' words"), over unigrams and mined phrases. When
 * the subset is the whole corpus there is nothing to contrast with,
 * and the ranking falls back to the subset's own most-used terms.
 *
 * Raw distinctiveness (BM25, plain log-odds) crowns whatever is rarest
 * — one repository's name fragments and pet words. The prior shrinks
 * every term toward the corpus rate in proportion to how little
 * evidence backs it, and ranking by the z-score divides by the
 * remaining uncertainty: a term an phase shares across its repositories
 * outranks a term one repository happens to repeat, on any profile.
 */
export function distinctiveTerms(
  subset: readonly RepoDocument[],
  background: readonly RepoDocument[],
  limit = 3
): DistinctiveTerm[] {
  if (subset.length === 0 || background.length === 0) return [];
  const stop = ownerStopwords(background);
  const phraseSet = phrases(background);
  const vocabulary = labelVocabulary(background);
  // A label term must be attested as writing (labelVocabulary), and
  // the picked terms must not overlap: once "tic tac" speaks for an
  // phase, "tic" and "tac" have nothing left to add. Two picked words
  // that the corpus itself phrases together are merged into their
  // phrase — the parts pool their evidence separately and can each
  // outrank the pair they form, but the pair is what a reader means.
  const eligible = (term: string): boolean =>
    vocabulary.has(term) || (term.includes(' ') && term.split(' ').every((part) => vocabulary.has(part)));
  const select = (ranked: DistinctiveTerm[]): DistinctiveTerm[] => {
    const used = new Set<string>();
    const picked: DistinctiveTerm[] = [];
    for (const entry of ranked) {
      if (picked.length >= limit) break;
      if (!eligible(entry.term)) continue;
      const parts = entry.term.split(' ');
      if (parts.some((part) => used.has(part))) continue;
      const previous = picked.at(-1);
      if (previous && !previous.term.includes(' ') && parts.length === 1) {
        const merged = [`${previous.term} ${entry.term}`, `${entry.term} ${previous.term}`].find((pair) =>
          phraseSet.has(pair)
        );
        if (merged) {
          picked[picked.length - 1] = { term: merged, score: previous.score };
          used.add(entry.term);
          continue;
        }
      }
      picked.push(entry);
      for (const part of parts) used.add(part);
    }
    return picked;
  };
  const a = termCounts(subset, phraseSet, stop);
  const inSubset = new Set(subset);
  const rest = background.filter((doc) => !inSubset.has(doc));
  if (rest.length === 0) {
    return select(
      [...a.entries()]
        .map(([term, score]) => ({ term, score }))
        .toSorted((x, y) => y.score - x.score || x.term.localeCompare(y.term))
    );
  }
  const b = termCounts(rest, phraseSet, stop);
  const totalA = [...a.values()].reduce((sum, value) => sum + value, 0);
  const totalB = [...b.values()].reduce((sum, value) => sum + value, 0);
  if (totalA === 0 || totalB === 0) return [];
  const scored = [...new Set([...a.keys(), ...b.keys()])]
    .map((term) => {
      const av = a.get(term) ?? 0;
      const bv = b.get(term) ?? 0;
      const alpha = (PRIOR_MASS * (av + bv)) / (totalA + totalB);
      const delta =
        Math.log((av + alpha) / (totalA + PRIOR_MASS - av - alpha)) -
        Math.log((bv + alpha) / (totalB + PRIOR_MASS - bv - alpha));
      const z = delta / Math.sqrt(1 / (av + alpha) + 1 / (bv + alpha));
      return { term, score: z };
    })
    .filter((entry) => entry.score > 0)
    .toSorted((x, y) => y.score - x.score || x.term.localeCompare(y.term));
  return select(scored);
}
