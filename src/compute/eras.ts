/** Lifetime eras: opinionated domain taxonomy + chronological segmentation. */

import type { RepoDocument } from '../model.js';
import { tokenize } from './topics.js';

/**
 * An opinionated, domain-focused taxonomy — deliberately NOT generic NLP.
 *
 * A keyword card can tell you a word is frequent; it cannot tell you that
 * "spotify + playlist + listening" is a *music-API phase* and "kotlin +
 * sensor" is an *Android phase*. That judgement lives here, as data: each
 * domain is a lexicon of semantic keywords (matched over topics, name and
 * description) plus tooling signals (languages). Every assignment is
 * explainable — the matched words are the evidence — and the table is
 * meant to be argued with and edited, like any ontology.
 */
export interface DomainDef {
  readonly id: string;
  readonly label: string;
  readonly keywords: readonly string[];
  /** Language names that count as tooling evidence for this domain. */
  readonly languages: readonly string[];
  /**
   * Optional named subcategories: disjoint subsets of `keywords` that
   * carry their own label, so a domain can shade into its specialisms
   * (ML into embeddings vs LLMs & agents) in the card's rendering.
   * Evidence matching no subcategory — and all language evidence,
   * which cannot be attributed — falls into the domain's general
   * bucket. Most domains carry subcategories; a small or indivisible
   * lexicon simply omits them.
   */
  readonly subcategories?: readonly SubcategoryDef[];
}

/** A named specialism inside a domain, defined by a subset of its keywords. */
export interface SubcategoryDef {
  readonly id: string;
  readonly label: string;
  readonly keywords: readonly string[];
}

export const DOMAINS: readonly DomainDef[] = [
  {
    id: 'music',
    label: 'Music & audio APIs',
    keywords: [
      'spotify',
      'music',
      'audio',
      'playlist',
      'playlists',
      'artist',
      'artists',
      'song',
      'songs',
      'listening',
      'album',
      'albums',
      'musicbrainz',
      // Deliberately no 'track': everything tracks something, and a pool
      // tracking log became a one-repository "music era" on a real profile.
    ],
    subcategories: [
      { id: 'streaming', label: 'Spotify & streaming', keywords: ['spotify', 'playlist', 'playlists', 'listening'] },
      {
        id: 'catalogs',
        label: 'Artists & catalogs',
        keywords: ['artist', 'artists', 'song', 'songs', 'album', 'albums', 'musicbrainz'],
      },
    ],
    languages: [],
  },
  {
    id: 'android',
    label: 'Android & mobile',
    keywords: ['android', 'mobile', 'ios', 'flutter', 'sensor', 'sensors', 'transit', 'campus'],
    languages: ['Kotlin', 'Java', 'Swift', 'Dart'],
  },
  {
    id: 'ml',
    label: 'ML & embeddings',
    keywords: [
      'mlp',
      'embedding',
      'embeddings',
      'vector',
      'vectors',
      'neural',
      'transformer',
      'clustering',
      'whitening',
      'pytorch',
      'llm',
      'llms',
      'model',
      'models',
      'nlp',
      'semantic',
      'word2vec',
      'agentic',
      'chatbot',
      'prompt',
      'prompts',
    ],
    subcategories: [
      {
        id: 'embeddings',
        label: 'Embeddings & vectors',
        keywords: ['embedding', 'embeddings', 'vector', 'vectors', 'word2vec', 'semantic', 'whitening', 'clustering'],
      },
      {
        id: 'llms',
        label: 'LLMs & agents',
        keywords: ['llm', 'llms', 'agentic', 'chatbot', 'prompt', 'prompts', 'nlp'],
      },
      {
        id: 'models',
        label: 'Models & training',
        keywords: ['mlp', 'neural', 'transformer', 'pytorch', 'model', 'models'],
      },
    ],
    languages: [],
  },
  {
    id: 'web',
    label: 'Web apps',
    keywords: [
      'realtime',
      'collaborative',
      'component',
      'components',
      'frontend',
      'react',
      'vite',
      'tailwind',
      'nextjs',
      'vue',
      'svelte',
      'website',
      'dashboard',
      'board',
      'gallery',
      'design',
    ],
    subcategories: [
      {
        id: 'frameworks',
        label: 'Frameworks & frontend',
        keywords: ['frontend', 'react', 'vite', 'tailwind', 'nextjs', 'vue', 'svelte', 'component', 'components'],
      },
      { id: 'sites', label: 'Sites & dashboards', keywords: ['website', 'dashboard', 'gallery', 'design', 'board'] },
    ],
    languages: ['Vue', 'Svelte', 'Astro'],
  },
  {
    id: 'systems',
    label: 'Systems & Linux',
    keywords: ['linux', 'debian', 'iso', 'terminal', 'shell', 'kernel', 'docker', 'systemd', 'cli'],
    subcategories: [
      { id: 'linux', label: 'Linux & images', keywords: ['linux', 'debian', 'iso', 'kernel', 'systemd'] },
      { id: 'shell', label: 'Shell & terminal', keywords: ['terminal', 'shell', 'cli'] },
    ],
    languages: ['Shell', 'Rust', 'Go', 'C', 'C++'],
  },
  {
    id: 'data',
    label: 'Data & graphs',
    keywords: ['graph', 'graphs', 'data', 'dataset', 'datasets', 'atlas', 'network', 'relationships', 'search'],
    subcategories: [
      { id: 'graphs', label: 'Graphs & networks', keywords: ['graph', 'graphs', 'atlas', 'network', 'relationships'] },
      { id: 'datasets', label: 'Datasets & search', keywords: ['dataset', 'datasets', 'search'] },
    ],
    languages: [],
  },
  {
    id: 'devtools',
    label: 'Dev tools & GitHub',
    keywords: ['github', 'svg', 'cards', 'profile', 'workflow', 'developer', 'action', 'actions'],
    languages: [],
  },
  {
    id: 'finance',
    label: 'Finance & markets',
    keywords: [
      'polymarket',
      'trading',
      'trader',
      'backtest',
      'backtesting',
      'betting',
      'odds',
      'stocks',
      'crypto',
      'finance',
      'markets',
      'market',
    ],
    subcategories: [
      { id: 'trading', label: 'Trading & backtests', keywords: ['trading', 'trader', 'backtest', 'backtesting'] },
      {
        id: 'markets',
        label: 'Markets & odds',
        keywords: ['polymarket', 'betting', 'odds', 'stocks', 'crypto', 'markets', 'market'],
      },
    ],
    languages: [],
  },
  {
    id: 'games',
    label: 'Games & play',
    keywords: ['chess', 'game', 'games', 'gaming', 'osrs', 'runescape', 'tic', 'tac', 'toe', 'boardgame'],
    languages: [],
  },
  {
    id: 'utility',
    label: 'Work & utilities',
    keywords: [
      'tracker',
      'tracking',
      'logger',
      'logging',
      'inventory',
      'roster',
      'timesheet',
      'checklist',
      'scheduling',
      'reminder',
      'reminders',
    ],
    languages: [],
  },
];

export interface RepoDomains {
  readonly doc: RepoDocument;
  /** Domain id -> evidence score (keyword hits weighted, languages +1). */
  readonly scores: ReadonlyMap<string, number>;
  /**
   * Subcategory id (`<domain>/<sub>`, plus `<domain>/general` for the
   * unattributed remainder) -> evidence score. Only domains that define
   * subcategories appear; a domain's sub-scores always sum to its score.
   */
  readonly subScores: ReadonlyMap<string, number>;
  /** Highest-scoring domain, or null when nothing matched. */
  readonly dominant: string | null;
}

/**
 * Score one document against every domain. Topics count double: they are
 * curated.
 *
 * Language (tooling) evidence is *gated* on a semantic co-signal: a
 * language only adds its point when the domain already scored from
 * keywords. Kotlin is not necessarily Android (a Kotlin terminal tool is
 * not a phone app) and Shell is not necessarily a Linux project (every
 * repo accretes a script or two) — on a real profile, ungated language
 * evidence merged four years into one "Android" era and crowned a
 * "Systems" era out of stray shell scripts.
 */
export function scoreDocument(doc: RepoDocument): RepoDomains {
  const textTokens = new Set([...tokenize(doc.name), ...tokenize(doc.description ?? '')]);
  const topicTokens = new Set(doc.topics.flatMap((topic) => tokenize(topic)));
  const scores = new Map<string, number>();
  const subScores = new Map<string, number>();
  for (const domain of DOMAINS) {
    const hits = new Map(
      domain.keywords.map((keyword) => [
        keyword,
        (topicTokens.has(keyword) ? 2 : 0) + (textTokens.has(keyword) ? 1 : 0),
      ])
    );
    const keywordScore = [...hits.values()].reduce((sum, value) => sum + value, 0);
    const score =
      keywordScore === 0
        ? 0
        : keywordScore +
          domain.languages.reduce((sum, language) => sum + (doc.languages.includes(language) ? 1 : 0), 0);
    if (score > 0) {
      scores.set(domain.id, score);
      if (domain.subcategories) {
        const named = domain.subcategories.map((sub) => ({
          id: `${domain.id}/${sub.id}`,
          value: sub.keywords.reduce((sum, keyword) => sum + (hits.get(keyword) ?? 0), 0),
        }));
        const general = score - named.reduce((sum, entry) => sum + entry.value, 0);
        if (general > 0) subScores.set(`${domain.id}/general`, general);
        for (const entry of named) if (entry.value > 0) subScores.set(entry.id, entry.value);
      }
    }
  }
  const dominant = [...scores.entries()].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
  return { doc, scores, subScores, dominant };
}

/**
 * How eagerly the timeline segmentation splits a lifetime into eras —
 * the eras card's one tuning knob, as a word rather than a float.
 * `coarse`: fewer, longer eras. `fine`: more, shorter eras. The presets
 * map to segmentation penalties in `timeline.ts`.
 */
export type EraGranularity = 'coarse' | 'balanced' | 'fine';

/** Cosine similarity between two domain-evidence vectors; 0 when either is empty. */
export function cosine(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number {
  const normA = [...a.values()].reduce((sum, value) => sum + value * value, 0);
  const normB = [...b.values()].reduce((sum, value) => sum + value * value, 0);
  const dot = [...a].reduce((sum, [key, value]) => sum + value * (b.get(key) ?? 0), 0);
  return normA === 0 || normB === 0 ? 0 : dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
