import { describe, expect, it } from 'vitest';
import { computeTimeline, monthlySeries } from '../src/compute/timeline.js';
import type { RepoDocument } from '../src/model.js';
import { makeFixture } from './fixture.js';

const doc = (
  name: string,
  createdAt: string,
  pushedAt: string | null,
  description: string | null,
  topics: readonly string[] = [],
  languages: readonly string[] = []
): RepoDocument => ({
  nameWithOwner: `octo/${name}`,
  name,
  createdAt,
  pushedAt,
  description,
  topics,
  languages,
});

describe('monthlySeries', () => {
  it('accumulates raw: a long-lived repository contributes its full weight every active month', () => {
    const docs = [doc('a', '2024-01-01T00:00:00Z', '2024-12-01T00:00:00Z', 'spotify music', ['spotify'])];
    const { points } = monthlySeries(docs);
    expect(points).toHaveLength(6);
    const magnitudes = points.map((point) => point.magnitude);
    expect(Math.min(...magnitudes)).toBe(Math.max(...magnitudes));
    expect(magnitudes[0]).toBeGreaterThan(0);
  });

  it('honours activeMonths: a shorter cap shortens the echo', () => {
    const docs = [doc('a', '2024-01-01T00:00:00Z', '2024-12-01T00:00:00Z', 'spotify music', ['spotify'])];
    expect(monthlySeries(docs, { activeMonths: 2 }).points).toHaveLength(2);
    expect(monthlySeries(docs).points).toHaveLength(6);
  });

  it('honours latent off: channels are the taxonomy alone', () => {
    const docs = [
      doc('a', '2024-01-01T00:00:00Z', null, 'kubernetes cluster orchestration tooling', ['kubernetes']),
      doc('b', '2024-02-01T00:00:00Z', null, 'kubernetes cluster orchestration tooling', ['kubernetes']),
      doc('c', '2024-03-01T00:00:00Z', null, 'kubernetes cluster orchestration tooling', ['kubernetes']),
      doc('d', '2024-04-01T00:00:00Z', null, 'kubernetes cluster orchestration tooling', ['kubernetes']),
    ];
    const off = monthlySeries(docs, { latent: false });
    expect(off.channels.every((channel) => !channel.id.startsWith('latent'))).toBe(true);
  });

  it('honours subcategories off: no subchannels and no sub-totals', () => {
    const docs = [doc('a', '2024-01-01T00:00:00Z', null, 'spotify music', ['spotify'])];
    const off = monthlySeries(docs, { subcategories: false });
    expect(off.subchannels).toEqual([]);
    expect(off.points.every((point) => point.subTotals.size === 0)).toBe(true);
    const on = monthlySeries(docs);
    expect(on.subchannels.length).toBeGreaterThan(0);
  });

  it('weighs every repository equally: commits measure effort, not aboutness', () => {
    const docs = [doc('a', '2024-01-01T00:00:00Z', null, 'spotify music', ['spotify'])];
    const { points } = monthlySeries(docs);
    expect(points[0]?.magnitude).toBe(4);
  });
});

describe('computeTimeline', () => {
  it('segments the fixture into month-labelled phases', () => {
    const fixture = makeFixture();
    const { points, phases } = computeTimeline(fixture.documents, 'balanced');
    expect(points.length).toBeGreaterThan(60);
    expect(phases.length).toBeGreaterThanOrEqual(3);
    expect(phases[0]?.rangeLabel).toMatch(/[A-Z][a-z]{2} \d{4}/);
  });

  it('finds a sharp change-point between two regimes', () => {
    const docs = [
      doc('m1', '2020-01-01T00:00:00Z', '2020-06-01T00:00:00Z', 'spotify playlist music', ['spotify']),
      doc('m2', '2020-02-01T00:00:00Z', '2020-07-01T00:00:00Z', 'spotify playlist music', ['spotify']),
      doc('x1', '2022-01-01T00:00:00Z', '2022-06-01T00:00:00Z', 'embeddings vector nlp model', ['nlp']),
      doc('x2', '2022-02-01T00:00:00Z', '2022-07-01T00:00:00Z', 'embeddings vector nlp model', ['nlp']),
    ];
    const { phases } = computeTimeline(docs, 'balanced');
    const labels = phases.map((phase) => phase.label);
    expect(labels.some((label) => label.includes('Music') || label.includes('spotify'))).toBe(true);
    expect(labels.some((label) => label.includes('ML') || label.includes('embeddings'))).toBe(true);
  });
});

describe('profile lifetime range', () => {
  it('spans account creation to generation, folding the empty head into the first phase', () => {
    const docs = [doc('a', '2024-06-01T00:00:00Z', '2024-11-01T00:00:00Z', 'spotify music', ['spotify'])];
    const { points, phases } = computeTimeline(docs, 'balanced', {
      createdAt: '2023-01-15T00:00:00Z',
      generatedAt: '2025-03-10T00:00:00Z',
    });
    expect(points[0]?.index).toBe(2023 * 12 + 0);
    expect(points.at(-1)?.index).toBe(2025 * 12 + 2);
    expect(phases[0]?.startIndex).toBe(2023 * 12 + 0);
    expect(phases[0]?.rangeLabel).toContain('Jan 2023');
  });
});

describe('subcategories in the timeline', () => {
  it('accumulates sub-totals per month and per phase, summing to the parent channel', () => {
    const docs = [
      doc('vec-lab', '2024-01-01T00:00:00Z', null, 'embedding vectors and semantic search', ['ml']),
      doc('agent-lab', '2024-01-01T00:00:00Z', null, 'llm chatbot with agentic prompts', ['agents']),
    ];
    const { points, subchannels, phases } = computeTimeline(docs, 'balanced');
    expect(subchannels.some((sub) => sub.id === 'ml/embeddings')).toBe(true);
    const first = points.find((point) => point.magnitude > 0);
    const subSum = [...(first?.subTotals.entries() ?? [])]
      .filter(([id]) => id.startsWith('ml/'))
      .reduce((sum, [, value]) => sum + value, 0);
    expect(subSum).toBe(first?.totals.get('ml'));
    const ml = phases[0]?.domains.find((domain) => domain.id === 'ml');
    expect(ml?.subs.length).toBeGreaterThan(0);
    const subsShare = (ml?.subs ?? []).reduce((sum, sub) => sum + sub.share, 0);
    expect(subsShare).toBeCloseTo(ml?.share ?? 0, 10);
  });
});

describe('phase terms', () => {
  it('names an phase by the vocabulary its repositories share', () => {
    const docs = [
      doc('g-one', '2024-01-01T00:00:00Z', null, 'graph database engine', []),
      doc('g-two', '2024-02-01T00:00:00Z', null, 'graph database queries', []),
      doc('g-three', '2024-03-01T00:00:00Z', null, 'graph database storage', []),
      doc('c-one', '2020-01-01T00:00:00Z', null, 'sourdough baking journal', []),
      doc('c-two', '2020-02-01T00:00:00Z', null, 'sourdough baking recipes', []),
    ];
    const { phases } = computeTimeline(docs, 'balanced');
    const allTerms = phases.flatMap((phase) => phase.terms);
    expect(allTerms.some((term) => term.includes('graph'))).toBe(true);
  });
});
