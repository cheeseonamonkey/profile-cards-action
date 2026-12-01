/** Tokenization, phrase mining and distinctive-term scoring over repository documents. */

import { describe, expect, it } from 'vitest';
import { distinctiveTerms, phrases, tokenize } from '../src/compute/topics.js';
import type { RepoDocument } from '../src/model.js';
import { makeFixture } from './fixture.js';

const doc = (name: string, description: string | null, topics: readonly string[] = []): RepoDocument => ({
  nameWithOwner: `octo/${name}`,
  name,
  createdAt: '2024-01-01T00:00:00Z',
  pushedAt: null,
  description,
  topics,
  languages: [],
});

describe('tokenize', () => {
  it('splits kebab, snake and camelCase and drops stopwords', () => {
    expect(tokenize('spotify-web_api GraphQL-client for the web')).toEqual(['spotify', 'graph', 'client']);
    // A dotted token is a domain or versioned name: the head is the word.
    expect(tokenize('chess.com engine and node.js tooling')).toEqual(['chess', 'engine', 'node', 'tooling']);
  });
});

describe('phrases', () => {
  it('mines pairs that recur and cohere', () => {
    const docs = [
      doc('a', 'paper trading simulator'),
      doc('b', 'paper trading journal'),
      doc('c', 'rock climbing notes'),
      doc('d', 'rock climbing gear'),
    ];
    const mined = phrases(docs);
    expect(mined.has('paper trading')).toBe(true);
    expect(mined.has('rock climbing')).toBe(true);
  });

  it('a pair seen once is not a phrase', () => {
    const docs = [doc('a', 'lonely pairing here'), doc('b', 'other things entirely')];
    expect(phrases(docs).has('lonely pairing')).toBe(false);
  });

  it('a pair that co-occurs only by chance is not a phrase', () => {
    const docs = [
      doc('a', 'paper trading'),
      doc('b', 'paper trading'),
      doc('c', 'paper notes'),
      doc('d', 'paper notes'),
      doc('e', 'paper notes'),
      doc('f', 'paper notes'),
      doc('g', 'paper notes'),
      doc('h', 'paper notes'),
      doc('i', 'trading post'),
      doc('j', 'trading post'),
      doc('k', 'trading post'),
      doc('l', 'trading post'),
      doc('m', 'trading post'),
      doc('n', 'trading post'),
    ];
    expect(phrases(docs).has('paper trading')).toBe(false);
  });
});

describe('distinctiveTerms', () => {
  it('names a subset by what it shares against the rest — phrases included', () => {
    const graph = [
      doc('g1', 'graph database engine'),
      doc('g2', 'graph database queries'),
      doc('g3', 'graph database storage'),
    ];
    const rest = [doc('c1', 'sourdough baking journal'), doc('c2', 'sourdough baking recipes')];
    const terms = distinctiveTerms(graph, [...graph, ...rest], 5).map((t) => t.term);
    // The phrase speaks for the phase; its head word is subsumed, not repeated.
    expect(terms).toContain('graph database');
    expect(terms).not.toContain('graph');
    expect(terms).not.toContain('sourdough');
  });

  it('never lets a camelCase fragment headline: only attested words label', () => {
    const phase = [doc('PoolTrack', 'pool tracking log'), doc('PoolNotes', 'pool tracking notes')];
    const rest = [doc('c1', 'sourdough baking journal'), doc('c2', 'sourdough baking recipes')];
    const terms = distinctiveTerms(phase, [...phase, ...rest], 5).map((t) => t.term);
    expect(terms).not.toContain('track');
    expect(terms).toContain('pool');
  });

  it('shrinks a term one repository repeats below a term the subset shares', () => {
    const phase = [
      doc('a', 'graph shared theme'),
      doc('b', 'graph shared theme'),
      doc('c', 'graph shared theme'),
      doc('d', 'graph shared theme'),
      doc('e', 'zzq zzq zzq zzq zzq'),
    ];
    const rest = [doc('f', 'sourdough baking journal'), doc('g', 'sourdough baking recipes')];
    const terms = distinctiveTerms(phase, [...phase, ...rest], 5).map((t) => t.term);
    // The shared phrase outranks even its own head word — and both
    // outrank the one repository's repeated pet word.
    expect(terms[0]).toBe('graph shared');
    expect(terms.indexOf('zzq') === -1 || terms.indexOf('zzq') > terms.indexOf('graph')).toBe(true);
  });

  it('never surfaces the corpus owner login', () => {
    const docs = [doc('cheeseonamonkey', 'graph tooling'), doc('cheeseonamonkey.github.io', 'graph pages')];
    const owned = docs.map((d) => ({ ...d, nameWithOwner: `cheeseonamonkey/${d.name}` }));
    const terms = distinctiveTerms(owned.slice(0, 1), owned, 12).map((t) => t.term);
    expect(terms).not.toContain('cheeseonamonkey');
  });

  it('finds the fixture vocabulary when the subset is the whole corpus', () => {
    const docs = makeFixture().documents;
    const terms = distinctiveTerms(docs, docs, 12).map((t) => t.term);
    expect(terms).toContain('spotify');
    expect(terms).toContain('embeddings');
  });

  it('returns nothing for an empty corpus', () => {
    expect(distinctiveTerms([], [])).toEqual([]);
    expect(distinctiveTerms([doc('a', null)], [doc('a', null)])).toEqual([]);
  });
});
