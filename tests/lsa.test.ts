import { describe, expect, it } from 'vitest';
import { latentAxes } from '../src/compute/lsa.js';
import type { RepoDocument } from '../src/model.js';

const doc = (name: string, description: string): RepoDocument => ({
  nameWithOwner: `octo/${name}`,
  name,
  createdAt: '2024-01-01T00:00:00Z',
  pushedAt: null,
  description,
  topics: [],
  languages: [],
});

const corpus: RepoDocument[] = [
  doc('tunes-a', 'spotify playlist music songs artist listening'),
  doc('tunes-b', 'spotify playlist music album artist songs'),
  doc('tunes-c', 'music playlist spotify songs listening album'),
  doc('vec-a', 'embeddings vector nlp semantic model tokens'),
  doc('vec-b', 'vector embeddings semantic nlp tokens model'),
  doc('vec-c', 'nlp embeddings model vector semantic search'),
  doc('mixer', 'music data pipeline songs dataset'),
];

describe('latentAxes', () => {
  it('separates the two latent themes of a synthetic corpus', () => {
    const axes = latentAxes(corpus);
    expect(axes.length).toBeGreaterThanOrEqual(2);
    const termSets = axes.map((axis) => axis.terms.map((term) => term.term));
    const musicAxis = termSets.findIndex((terms) => terms.some((term) => term.includes('spotify')));
    const vectorAxis = termSets.findIndex((terms) => terms.includes('embeddings'));
    expect(musicAxis).toBeGreaterThanOrEqual(0);
    expect(vectorAxis).toBeGreaterThanOrEqual(0);
    expect(musicAxis).not.toBe(vectorAxis);
  });

  it('is deterministic', () => {
    expect(latentAxes(corpus)).toEqual(latentAxes(corpus));
  });

  it('returns nothing for a tiny corpus', () => {
    expect(latentAxes(corpus.slice(0, 3))).toEqual([]);
  });
});
