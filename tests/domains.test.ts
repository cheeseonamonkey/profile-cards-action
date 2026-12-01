/** Domain taxonomy scoring and lifetime phase segmentation. */

import { describe, expect, it } from 'vitest';
import { DOMAINS, scoreDocument } from '../src/compute/domains.js';
import type { RepoDocument } from '../src/model.js';

const doc = (
  name: string,
  createdAt: string,
  description: string | null,
  topics: readonly string[] = [],
  languages: readonly string[] = []
): RepoDocument => ({
  nameWithOwner: `octo/${name}`,
  name,
  createdAt,
  pushedAt: null,
  description,
  topics,
  languages,
});

describe('scoreDocument', () => {
  it('classifies a Spotify repository as music, with topics counting as evidence', () => {
    const scored = scoreDocument(
      doc('mix', '2020-01-01T00:00:00Z', 'Spotify playlist tool', ['spotify', 'music'], ['Python'])
    );
    expect(scored.dominant).toBe('music');
  });

  it('does not classify on language alone: Kotlin is not necessarily Android', () => {
    const scored = scoreDocument(doc('thing', '2019-01-01T00:00:00Z', 'A small thing', [], ['Kotlin']));
    expect(scored.dominant).toBeNull();
  });

  it('counts language evidence once a domain has a semantic co-signal', () => {
    const scored = scoreDocument(doc('thing', '2019-01-01T00:00:00Z', 'An android thing', [], ['Kotlin']));
    expect(scored.dominant).toBe('android');
    expect(scored.scores.get('android')).toBe(2);
  });

  it('does not let the word "track" make a repository a music project', () => {
    const scored = scoreDocument(doc('PoolTrack', '2020-01-01T00:00:00Z', 'Pool tracking log for work', [], ['C#']));
    expect(scored.dominant).not.toBe('music');
  });

  it('leaves an unmatched repository unclassified', () => {
    const scored = scoreDocument(doc('zzz', '2019-01-01T00:00:00Z', 'zzz qqq', [], []));
    expect(scored.dominant).toBeNull();
  });
});

describe('finance domain', () => {
  it('scores market and trading vocabulary as Finance & markets', () => {
    const scored = scoreDocument(
      doc('paper-lab', '2025-01-01T00:00:00Z', 'Polymarket paper trading lab with backtesting')
    );
    expect(scored.dominant).toBe('finance');
  });
});

describe('subcategories', () => {
  it('partition their domain keywords: subsets, disjoint, in a slight majority of domains', () => {
    const withSubs = DOMAINS.filter((domain) => domain.subcategories);
    expect(withSubs.length).toBeGreaterThan(DOMAINS.length / 2);
    expect(withSubs.length).toBeLessThan(DOMAINS.length);
    for (const domain of withSubs) {
      const seen = new Set<string>();
      for (const sub of domain.subcategories ?? []) {
        for (const keyword of sub.keywords) {
          expect(domain.keywords).toContain(keyword);
          expect(seen.has(keyword)).toBe(false);
          seen.add(keyword);
        }
      }
    }
  });

  it('splits a domain score across subcategories plus the general remainder', () => {
    const scored = scoreDocument(
      doc('vec-lab', '2024-01-01T00:00:00Z', 'embedding vectors and an llm chatbot with a transformer model')
    );
    const ml = scored.scores.get('ml') ?? 0;
    expect(ml).toBeGreaterThan(0);
    expect(scored.subScores.get('ml/embeddings')).toBeGreaterThan(0);
    expect(scored.subScores.get('ml/llms')).toBeGreaterThan(0);
    expect(scored.subScores.get('ml/models')).toBeGreaterThan(0);
    const sum = [...scored.subScores.entries()]
      .filter(([id]) => id.startsWith('ml/'))
      .reduce((total, [, value]) => total + value, 0);
    expect(sum).toBe(ml);
  });

  it('puts unattributable language evidence in the general bucket', () => {
    const scored = scoreDocument({
      ...doc('plain-thing', '2024-01-01T00:00:00Z', 'a linux thing'),
      languages: ['Shell'],
    });
    // 'linux' names the linux subcategory; the Shell point cannot be
    // attributed to a subcategory, so it lands in general.
    expect(scored.subScores.get('systems/linux')).toBe(1);
    expect(scored.subScores.get('systems/general')).toBe(1);
  });
});
