/**
 * Phases card: a lifetime, segmented into phases by what the work was about.
 *
 * Top: the monthly evidence stream — one stacked column per month,
 * coloured by channel (taxonomy domains plus the corpus's latent themes),
 * with a domain's subcategories stacked inside it as shades of its hue
 * — with a band per phase beneath it. Below: one row per phase with its
 * month range, the repositories active in it, its distinctive terms,
 * and a stacked bar of its channel mix, because an phase is rarely only
 * one thing (the Spotify years are music *and* graphs).
 */

import { Waypoints } from 'lucide';
import { CARD_PADDING, CARD_WIDTH } from '../config.js';
import { type PhaseGranularity, type TimelineOptions } from '../compute/timeline.js';
import { computeTimeline, monthLabel, type Channel, type MonthPoint, type Subchannel } from '../compute/timeline.js';
import type { ProfileData } from '../model.js';
import { el, textNode } from '../svg/dsl.js';
import { hGuide, vGuide } from '../svg/guides.js';
import { formatInt } from '../svg/text.js';
import { shiftLightness, type Theme } from '../theme.js';
import { type Card, cardFrame } from './frame.js';

const STREAM_TOP = 60;
const STREAM_H = 150;
const BAND_Y = STREAM_TOP + STREAM_H + 8;
const ROW_TOP = BAND_Y + 42;
const ROW_H = 54;
const BAR_X = CARD_PADDING + 430;
const BAR_WIDTH = CARD_WIDTH - CARD_PADDING - BAR_X;
const CONTENT_W = CARD_WIDTH - CARD_PADDING * 2;

/**
 * Channel colours, from the theme's own series ramp — the same five
 * hues the composition card cycles — so the card matches the rest of
 * the deck and follows the chosen palette. Colours are assigned by
 * prominence: the channels carrying the most evidence get the pure
 * ramp hues, and the rest repeat them at shifted lightness (the
 * theme's own way of extending a ramp) rather than introducing new
 * colours. Identity is carried by the labels; colour encodes weight.
 */
function channelColors(
  theme: Theme,
  channels: readonly Channel[],
  points: readonly MonthPoint[]
): ReadonlyMap<string, string> {
  const totals = new Map<string, number>();
  for (const point of points) {
    for (const [id, value] of point.totals) totals.set(id, (totals.get(id) ?? 0) + value);
  }
  const ranked = channels
    .map((channel, index) => ({ id: channel.id, index, total: totals.get(channel.id) ?? 0 }))
    .toSorted((a, b) => b.total - a.total || a.index - b.index);
  const ramp = theme.seriesRamp;
  // On the dark canvas the ramp hues sit a touch dull at deck weight, so
  // every channel lifts slightly; the light canvas needs no help.
  const lift = theme.id === 'dark' ? 0.045 : 0;
  return new Map(
    ranked.map((entry, rank) => {
      const base = ramp[rank % ramp.length] ?? theme.accent;
      const cycle = Math.floor(rank / ramp.length);
      const delta = lift + (theme.id === 'dark' ? 0.07 : -0.07) * cycle;
      const color = delta === 0 ? base : shiftLightness(base, delta);
      return [entry.id, color] as const;
    })
  );
}

export function renderPhases(
  data: ProfileData,
  theme: Theme,
  granularity: PhaseGranularity = 'balanced',
  tuning?: Pick<TimelineOptions, 'latent' | 'subcategories' | 'activeMonths'>
): Card {
  const { points, channels, subchannels, phases } = computeTimeline(data.documents, granularity, {
    createdAt: data.accountCreatedAt,
    generatedAt: data.generatedAt,
    ...tuning,
  });
  const colors = channelColors(theme, channels, points);
  const fillFor = (id: string): string => colors.get(id) ?? theme.track;
  const subsByParent = new Map<string, Subchannel[]>();
  for (const sub of subchannels) subsByParent.set(sub.parentId, [...(subsByParent.get(sub.parentId) ?? []), sub]);
  // A subcategory is a shade of its channel's hue — a *very* slight
  // one: the general bucket keeps the pure hue and each named
  // subcategory steps just a breath away from it (barely-different
  // greens inside a green domain), lighter on the dark canvas,
  // deeper on the light one.
  const shadeFor = (parentId: string, subId: string): string => {
    const index = (subsByParent.get(parentId) ?? []).findIndex((sub) => sub.id === subId);
    if (index <= 0) return fillFor(parentId);
    return shiftLightness(fillFor(parentId), (theme.id === 'dark' ? 0.022 : -0.022) * index);
  };
  if (phases.length === 0 || points.length === 0) {
    return cardFrame(
      { theme, icon: Waypoints, height: 96, title: 'Phases', description: `No phase data for ${data.login}.` },
      el('text', { x: CARD_PADDING, y: 72, class: 't-label' }, textNode('No repository descriptions or topics'))
    );
  }

  const maxMagnitude = Math.max(1, ...points.map((point) => point.magnitude));
  const monthWidth = CONTENT_W / points.length;
  const firstIndex = points[0]?.index ?? 0;
  const xForMonth = (index: number) => CARD_PADDING + (index - firstIndex) * monthWidth;

  const guides = [0.2, 0.4, 0.6, 0.8].map((fraction) =>
    hGuide(CARD_PADDING, CARD_WIDTH - CARD_PADDING, STREAM_TOP + STREAM_H * (1 - fraction), theme)
  );
  // A hairline each January, so the monthly columns stay readable
  // against the calendar across a whole lifetime.
  const yearLines = points.flatMap((point, i) =>
    i > 0 && point.index % 12 === 0
      ? [vGuide(CARD_PADDING + i * monthWidth, STREAM_TOP, STREAM_TOP + STREAM_H, theme)]
      : []
  );

  const stream = points.flatMap((point, i) => {
    const x = CARD_PADDING + i * monthWidth;
    const segments = channels.flatMap((channel) => {
      const subs = subsByParent.get(channel.id);
      if (!subs) return [{ value: point.totals.get(channel.id) ?? 0, fill: fillFor(channel.id) }];
      return subs.map((sub) => ({ value: point.subTotals.get(sub.id) ?? 0, fill: shadeFor(channel.id, sub.id) }));
    });
    const heights = segments.map((segment) => (segment.value / maxMagnitude) * STREAM_H);
    return segments.flatMap((segment, k) => {
      const height = heights[k] ?? 0;
      if (height <= 0) return [];
      const above = heights.slice(0, k + 1).reduce((sum, value) => sum + value, 0);
      return [
        el('rect', {
          x,
          y: STREAM_TOP + STREAM_H - above,
          width: Math.max(1, monthWidth),
          height,
          fill: segment.fill,
        }),
      ];
    });
  });

  const band = phases.map((phase) => {
    const x = xForMonth(phase.startIndex);
    const width = Math.max(6, (phase.endIndex - phase.startIndex + 1) * monthWidth - 2);
    const dominant = phase.domains[0];
    return el(
      'g',
      { class: 'fade' },
      el('rect', {
        x,
        y: BAND_Y,
        width,
        height: 12,
        rx: 3,
        fill: dominant ? fillFor(dominant.id) : theme.track,
      }),
      el('text', { x: x + 2, y: BAND_Y + 26, class: 't-tick' }, textNode(monthLabel(phase.startIndex)))
    );
  });

  const rows = phases.map((phase, index) => {
    const y = ROW_TOP + index * ROW_H;
    const parts = phase.domains.flatMap((domain) =>
      domain.subs.length > 0
        ? domain.subs.map((sub) => ({ width: sub.share * BAR_WIDTH, fill: shadeFor(domain.id, sub.id) }))
        : [{ width: domain.share * BAR_WIDTH, fill: fillFor(domain.id) }]
    );
    const segments = parts.flatMap((part, k) => {
      if (part.width < 1) return [];
      const cursor = BAR_X + parts.slice(0, k).reduce((sum, entry) => sum + entry.width, 0);
      return [
        el('rect', {
          x: cursor,
          y: y - 11,
          width: Math.max(0, part.width - 1),
          height: 10,
          rx: 3,
          fill: part.fill,
        }),
      ];
    });
    return el(
      'g',
      { class: 'fade' },
      el('text', { x: CARD_PADDING, y, class: 'phase-label' }, textNode(phase.label)),
      el(
        'text',
        { x: CARD_PADDING, y: y + 18, class: 't-label' },
        textNode(
          `${phase.rangeLabel} · ${phase.documents.length} repositories active${phase.terms.length > 0 ? ` · ${phase.terms.join(' · ')}` : ''}`
        )
      ),
      ...segments,
      el(
        'text',
        { x: CARD_WIDTH - CARD_PADDING, y: y + 18, class: 't-num', 'text-anchor': 'end' },
        textNode(
          phase.domains
            .slice(0, 4)
            .map(
              (domain) =>
                `${domain.label.startsWith('Latent · ') ? `Latent · ${domain.label.slice(9).split(' / ')[0] ?? ''}` : domain.label.split(' ')[0]} ${Math.round(domain.share * 100)}%`
            )
            .join('  ')
        )
      )
    );
  });

  const footerBaseline = ROW_TOP + phases.length * ROW_H + 10;
  const footer = el(
    'text',
    { x: CARD_PADDING, y: footerBaseline, class: 't-label' },
    el('tspan', { class: 't-stat' }, textNode(formatInt(phases.length))),
    textNode(' phases across '),
    el('tspan', { class: 't-stat' }, textNode(formatInt(data.documents.length))),
    textNode(
      ' source repositories · monthly activity-weighted, change-point segmented, LSA latent channels · shades are subcategories'
    )
  );

  return cardFrame(
    {
      theme,
      icon: Waypoints,
      height: footerBaseline + CARD_PADDING,
      title: 'Phases',
      note: 'lifetime · phases by domain, not by calendar',
      description: `Lifetime phases for ${data.login}: ${phases.map((phase) => phase.label).join('; ')}.`,
      extraCss: `.phase-label{font-size:13.5px;font-weight:600;fill:${theme.fg}}`,
    },
    ...guides,
    ...yearLines,
    ...stream,
    ...band,
    ...rows,
    footer
  );
}
