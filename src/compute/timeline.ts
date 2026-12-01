/**
 * Lifetime timeline: repository evidence as a monthly series, segmented
 * into phases by change-point detection.
 *
 * Two design commitments, both deliberate. First, raw accumulation: a
 * repository contributes its full evidence to every month of its active
 * span and nothing is divided by span length or month totals — busy
 * periods weigh more because they contain more evidence, and diluting
 * them would manufacture calm years that never happened. Second,
 * segmentation runs over quarterly aggregates of the monthly series:
 * repository text is sparse (a one-line description is the norm), and a
 * quarter is the coarsest resolution at which this corpus carries
 * enough signal to place a boundary honestly. The card still draws the
 * monthly stream; only the decisions are quarterly.
 *
 * The series spans the profile's whole lifetime — account creation to
 * generation time — when the caller supplies it: the years before the
 * first repository are part of the record, drawn as empty months and
 * folded into the first phase rather than silently cropped.
 */

import type { RepoDocument } from '../model.js';
import { range } from '../iter.js';
import { formatMonthYear } from '../svg/text.js';
import { cosine, DOMAINS, scoreDocument } from './domains.js';
import { latentAxes } from './lsa.js';
import { distinctiveTerms } from './topics.js';

/** Channel id for evidence that matched nothing — a label, never a stream channel. */
export const UNCLASSIFIED = 'unclassified';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Latent (LSA) channels may carry at most this fraction of the curated
 * taxonomy's total energy. Discovered themes should inform the
 * segmentation, not outvote the vocabulary a human chose on purpose.
 */
const LATENT_ENERGY_SHARE = 0.35;

/**
 * Months a repository's evidence echoes after creation. `pushedAt` can
 * be years later on the strength of one stray commit; a project's
 * topical burst is months, and the cap keeps an old repository from
 * smearing across phases it did not participate in.
 */
export const MAX_ACTIVE_MONTHS = 6;

/** Shared empty subcategory map for the subcategories-off path. */
const NO_SUBS: ReadonlyMap<string, number> = new Map();

/** One evidence channel: a taxonomy domain or a discovered latent theme. */
export interface Channel {
  readonly id: string;
  readonly label: string;
}

/**
 * A subcategory inside a channel, rendered as a shade of the channel's
 * hue. The first subchannel of a parent is always its `general` bucket —
 * evidence matching no named subcategory. Latent channels have none:
 * a discovered theme is already as specific as it gets.
 */
export interface Subchannel {
  readonly id: string;
  readonly parentId: string;
  readonly label: string;
}

/** The profile's lifetime bounds, as ISO datetimes (account creation, generation). */
export interface ProfileLifetime {
  readonly createdAt: string;
  readonly generatedAt: string;
}

/** The phases card's data-layer tuning knobs; every default preserves the long-standing behaviour. */
export interface TimelineOptions extends Partial<ProfileLifetime> {
  /** Include the LSA latent channels discovered from the corpus (default true). */
  readonly latent?: boolean;
  /** Split domains into their shade-stepped subcategories (default true). */
  readonly subcategories?: boolean;
  /** Months a repository's evidence echoes after creation (default MAX_ACTIVE_MONTHS). */
  readonly activeMonths?: number;
}

/** One month of the lifetime series. */
export interface MonthPoint {
  /** Absolute month index (year × 12 + month), so ranges are arithmetic. */
  readonly index: number;
  /** Channel id -> raw evidence accumulated that month. */
  readonly totals: ReadonlyMap<string, number>;
  /** Subchannel id -> that month's evidence, for channels that split. */
  readonly subTotals: ReadonlyMap<string, number>;
  /** Sum of all channels that month — the month's evidence density. */
  readonly magnitude: number;
}

/** One segment of the timeline: an phase. */
export interface TimelinePhase {
  /** First month of the phase, as an absolute month index. */
  readonly startIndex: number;
  /** Last month of the phase, inclusive. */
  readonly endIndex: number;
  /** Human range, e.g. "May 2023 – Apr 2024". */
  readonly rangeLabel: string;
  /** Dominant channel's label, or "Mixed · A + B" when no channel leads clearly. */
  readonly label: string;
  /** Channel mix within the phase, largest first, shares of the phase's total evidence. */
  readonly domains: readonly {
    id: string;
    label: string;
    share: number;
    /** Subcategory mix inside this channel, in taxonomy order; sums to `share`. */
    subs: readonly { id: string; label: string; share: number }[];
  }[];
  /** Repositories whose active span intersects the phase. */
  readonly documents: readonly RepoDocument[];
  /** The phase's most distinctive BM25 terms, for the card's sub-line. */
  readonly terms: readonly string[];
}

/**
 * Segmentation penalty per granularity: shorter minimum phases and a lower
 * gain bar split more readily. `minLength` counts series points —
 * quarters, at the resolution `computeTimeline` feeds in.
 */
/**
 * How eagerly the segmentation splits a lifetime into phases — the
 * phases card's one tuning knob, as a word rather than a float.
 * `coarse`: fewer, longer phases. `fine`: more, shorter phases. The
 * presets map to segmentation penalties below.
 */
export type PhaseGranularity = 'coarse' | 'balanced' | 'fine';

const PARAMS: Readonly<Record<PhaseGranularity, { minLength: number; gain: number; maxSegments: number }>> = {
  coarse: { minLength: 6, gain: 0.12, maxSegments: 4 },
  balanced: { minLength: 4, gain: 0.1, maxSegments: 6 },
  fine: { minLength: 2, gain: 0.05, maxSegments: 9 },
};

function monthIndex(iso: string): number {
  const date = new Date(iso);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

export function monthLabel(index: number): string {
  const year = Math.floor(index / 12);
  const month = String((index % 12) + 1).padStart(2, '0');
  return formatMonthYear(`${year}-${month}-01`);
}

/** The head of a compound label, for "Mixed · A + B" naming. */
function shortLabel(label: string): string {
  return label.split(' & ')[0] ?? label;
}

function rangeLabel(start: number, end: number): string {
  if (start === end) return monthLabel(start);
  const sameYear = Math.floor(start / 12) === Math.floor(end / 12);
  if (sameYear) return `${MONTH_NAMES[start % 12]} – ${monthLabel(end)}`;
  return `${monthLabel(start)} – ${monthLabel(end)}`;
}

/**
 * Build the monthly series and its channel list. Every repository weighs
 * the same — commit counts measure effort, not aboutness, and weighting
 * by them let two high-commit repositories name whole phases.
 */
export function monthlySeries(
  documents: readonly RepoDocument[],
  options?: TimelineOptions
): { points: MonthPoint[]; channels: Channel[]; subchannels: Subchannel[] } {
  if (documents.length === 0) return { points: [], channels: [], subchannels: [] };
  const axes = options?.latent === false ? [] : latentAxes(documents);
  const channels: Channel[] = [
    ...DOMAINS.map((domain) => ({ id: domain.id, label: domain.label })),
    ...axes.map((axis) => ({ id: axis.id, label: axis.label })),
  ];
  const subchannels: Subchannel[] =
    options?.subcategories === false
      ? []
      : DOMAINS.flatMap((domain) =>
          domain.subcategories
            ? [
                { id: `${domain.id}/general`, parentId: domain.id, label: 'General' },
                ...domain.subcategories.map((sub) => ({
                  id: `${domain.id}/${sub.id}`,
                  parentId: domain.id,
                  label: sub.label,
                })),
              ]
            : []
        );
  const activeMonths = options?.activeMonths ?? MAX_ACTIVE_MONTHS;
  const spans = documents.map((doc) => {
    const start = monthIndex(doc.createdAt);
    const pushed = Math.max(start, monthIndex(doc.pushedAt ?? doc.createdAt));
    return { doc, start, end: Math.min(pushed, start + activeMonths - 1) };
  });
  const min = options?.createdAt
    ? Math.min(monthIndex(options.createdAt), ...spans.map((span) => span.start))
    : Math.min(...spans.map((span) => span.start));
  const max = options?.generatedAt
    ? Math.max(monthIndex(options.generatedAt), ...spans.map((span) => span.end))
    : Math.max(...spans.map((span) => span.end));
  const prepared = spans.map((span) => {
    const rawScored = scoreDocument(span.doc);
    const scored = options?.subcategories === false ? { scores: rawScored.scores, subScores: NO_SUBS } : rawScored;
    const coords = axes
      .map((axis) => ({ id: axis.id, coord: axis.scores.get(span.doc.nameWithOwner) ?? 0 }))
      .filter((entry) => entry.coord > 0);
    const peak = Math.max(0, ...coords.map((entry) => entry.coord));
    const latent = coords
      .filter((entry) => entry.coord >= 0.5 * peak)
      .map((entry) => ({ id: entry.id, value: entry.coord * entry.coord }));
    const months = span.end - span.start + 1;
    const taxPerMonth = [...scored.scores.values()].reduce((sum, value) => sum + value, 0);
    const latentPerMonth = latent.reduce((sum, entry) => sum + entry.value, 0);
    return { ...span, scored, latent, months, taxPerMonth, latentPerMonth };
  });
  const taxTotal = prepared.reduce((sum, entry) => sum + entry.taxPerMonth * entry.months, 0);
  const latentTotal = prepared.reduce((sum, entry) => sum + entry.latentPerMonth * entry.months, 0);
  const latentFactor = latentTotal === 0 ? 0 : taxTotal === 0 ? 1 : (LATENT_ENERGY_SHARE * taxTotal) / latentTotal;
  const byMonth = new Map<number, Map<string, number>>();
  const bySubMonth = new Map<number, Map<string, number>>();
  for (const entry of prepared) {
    for (const offset of range(entry.months)) {
      const totals = byMonth.get(entry.start + offset) ?? new Map<string, number>();
      for (const latentEntry of entry.latent) {
        totals.set(latentEntry.id, (totals.get(latentEntry.id) ?? 0) + latentEntry.value * latentFactor);
      }
      for (const [id, score] of entry.scored.scores) totals.set(id, (totals.get(id) ?? 0) + score);
      byMonth.set(entry.start + offset, totals);
      const subTotals = bySubMonth.get(entry.start + offset) ?? new Map<string, number>();
      for (const [id, score] of entry.scored.subScores) subTotals.set(id, (subTotals.get(id) ?? 0) + score);
      bySubMonth.set(entry.start + offset, subTotals);
    }
  }
  const points = range(max - min + 1).map((offset) => {
    const totals = byMonth.get(min + offset) ?? new Map<string, number>();
    return {
      index: min + offset,
      totals,
      subTotals: bySubMonth.get(min + offset) ?? new Map<string, number>(),
      magnitude: [...totals.values()].reduce((sum, value) => sum + value, 0),
    };
  });
  return { points, channels, subchannels };
}

function vectorOf(point: MonthPoint, channels: readonly Channel[]): number[] {
  return channels.map((channel) => point.totals.get(channel.id) ?? 0);
}

function segmentCost(vectors: readonly number[][], width: number, start: number, end: number): number {
  if (end - start <= 0) return 0;
  const mean = range(width).map(
    (axis) => range(end - start).reduce((sum, k) => sum + (vectors[start + k]?.[axis] ?? 0), 0) / (end - start)
  );
  return range(end - start).reduce(
    (cost, k) =>
      cost +
      range(width).reduce((inner, axis) => {
        const diff = (vectors[start + k]?.[axis] ?? 0) - (mean[axis] ?? 0);
        return inner + diff * diff;
      }, 0),
    0
  );
}

interface Range {
  start: number;
  end: number;
}

/**
 * Binary change-point segmentation: recursively split the series where
 * doing so most reduces within-segment squared distance, while the gain
 * clears the granularity's bar. Adjacent segments whose summed channel
 * vectors are near-parallel (cosine ≥ 0.85) merge afterwards — volume
 * changes alone should not fragment one regime into two phases — and a
 * segment with no evidence at all folds into its predecessor.
 */
export function segmentRanges(
  points: readonly MonthPoint[],
  channels: readonly Channel[],
  granularity: PhaseGranularity
): readonly Range[] {
  const params = PARAMS[granularity];
  const width = channels.length;
  const vectors = points.map((point) => vectorOf(point, channels));
  const split = (start: number, end: number, maxLeaves: number): Range[] => {
    if (end - start < params.minLength * 2 || maxLeaves <= 1) return [{ start, end }];
    const whole = segmentCost(vectors, width, start, end);
    if (whole === 0) return [{ start, end }];
    const candidates = range(end - start - params.minLength * 2 + 1).map((offset) => {
      const at = start + params.minLength + offset;
      return { at, gain: whole - segmentCost(vectors, width, start, at) - segmentCost(vectors, width, at, end) };
    });
    const best = candidates.reduce((a, b) => (b.gain > a.gain ? b : a), { at: -1, gain: 0 });
    if (best.at < 0 || best.gain < params.gain * whole) return [{ start, end }];
    const left = split(start, best.at, maxLeaves - 1);
    return [...left, ...split(best.at, end, maxLeaves - left.length)];
  };
  const raw = points.length > 0 ? split(0, points.length, params.maxSegments) : [];
  const sumOf = (segment: Range): ReadonlyMap<string, number> => {
    const sums = new Map<string, number>();
    for (const point of points.slice(segment.start, segment.end)) {
      for (const [id, value] of point.totals) sums.set(id, (sums.get(id) ?? 0) + value);
    }
    return sums;
  };
  const mergedRanges = raw.reduce<Range[]>((merged, candidate) => {
    const previous = merged.at(-1);
    const rangeTotal = [...sumOf(candidate).values()].reduce((sum, value) => sum + value, 0);
    if (previous && rangeTotal === 0) {
      return [...merged.slice(0, -1), { start: previous.start, end: candidate.end }];
    }
    if (previous && cosine(sumOf(previous), sumOf(candidate)) >= 0.85) {
      return [...merged.slice(0, -1), { start: previous.start, end: candidate.end }];
    }
    return [...merged, candidate];
  }, []);
  // A leading run of empty points (the years before the first repository,
  // when the series spans the profile's lifetime) has no predecessor to
  // fold into; it joins the first real phase instead of standing as an phase
  // of nothing.
  const [first, second] = mergedRanges;
  if (first && second && [...sumOf(first).values()].reduce((sum, value) => sum + value, 0) === 0) {
    return [{ start: first.start, end: second.end }, ...mergedRanges.slice(2)];
  }
  return mergedRanges;
}

/**
 * The full pipeline: monthly series, quarterly aggregation, change-point
 * segmentation, and phase assembly. Naming is plurality-honest — a channel
 * under 35% of an phase's evidence shares the name ("Mixed · A + B")
 * instead of claiming the phase outright.
 */
export function computeTimeline(
  documents: readonly RepoDocument[],
  granularity: PhaseGranularity = 'balanced',
  options?: TimelineOptions
): { points: MonthPoint[]; channels: Channel[]; subchannels: Subchannel[]; phases: TimelinePhase[] } {
  const { points, channels, subchannels } = monthlySeries(documents, options);
  if (points.length === 0) return { points, channels, subchannels, phases: [] };
  const quarters: MonthPoint[] = range(Math.ceil(points.length / 3)).map((quarter) => {
    const members = points.slice(quarter * 3, quarter * 3 + 3);
    const totals = new Map<string, number>();
    const subTotals = new Map<string, number>();
    for (const member of members) {
      for (const [id, value] of member.totals) totals.set(id, (totals.get(id) ?? 0) + value);
      for (const [id, value] of member.subTotals) subTotals.set(id, (subTotals.get(id) ?? 0) + value);
    }
    return {
      index: members[0]?.index ?? 0,
      totals,
      subTotals,
      magnitude: members.reduce((sum, member) => sum + member.magnitude, 0),
    };
  });
  const ranges = segmentRanges(quarters, channels, granularity);
  const phases = ranges.map((span) => {
    const startQuarter = quarters[span.start];
    const endQuarter = quarters[span.end - 1];
    if (!startQuarter || !endQuarter) throw new Error('segment range outside the series');
    const startPoint = { index: startQuarter.index };
    const lastMonth = points.at(-1)?.index ?? endQuarter.index;
    const endPoint = { index: Math.min(endQuarter.index + 2, lastMonth) };
    const sums = new Map<string, number>();
    const subSums = new Map<string, number>();
    for (const point of quarters.slice(span.start, span.end)) {
      for (const [id, value] of point.totals) sums.set(id, (sums.get(id) ?? 0) + value);
      for (const [id, value] of point.subTotals) subSums.set(id, (subSums.get(id) ?? 0) + value);
    }
    const total = [...sums.values()].reduce((sum, value) => sum + value, 0);
    const domains = [...sums.entries()]
      .map(([id, value]) => {
        const channel = channels.find((entry) => entry.id === id);
        return {
          id,
          label: channel?.label ?? 'Unclassified',
          share: total > 0 ? value / total : 0,
          subs: subchannels
            .filter((sub) => sub.parentId === id && (subSums.get(sub.id) ?? 0) > 0)
            .map((sub) => ({
              id: sub.id,
              label: sub.label,
              share: total > 0 ? (subSums.get(sub.id) ?? 0) / total : 0,
            })),
        };
      })
      .filter((entry) => entry.share >= 0.04)
      .toSorted((a, b) => b.share - a.share);
    const active = documents.filter((doc) => {
      const start = monthIndex(doc.createdAt);
      const pushed = Math.max(start, monthIndex(doc.pushedAt ?? doc.createdAt));
      const end = Math.min(pushed, start + (options?.activeMonths ?? MAX_ACTIVE_MONTHS) - 1);
      return start <= endPoint.index && end >= startPoint.index;
    });
    const dominant = domains[0];
    const runnerUp = domains[1];
    return {
      startIndex: startPoint.index,
      endIndex: endPoint.index,
      rangeLabel: rangeLabel(startPoint.index, endPoint.index),
      label:
        !dominant || dominant.id === UNCLASSIFIED
          ? 'Unclassified'
          : dominant.share >= 0.35 || !runnerUp
            ? dominant.label
            : `Mixed · ${shortLabel(dominant.label)} + ${shortLabel(runnerUp.label)}`,
      domains,
      documents: active,
      terms: distinctiveTerms(active, documents, 3).map((term) => term.term),
    };
  });
  return { points, channels, subchannels, phases };
}
