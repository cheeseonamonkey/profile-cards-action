/** The repository population rule: which owned repositories count as the profile's own work. */

import { describe, expect, it } from 'vitest';
import { affiliationsFor, DEFAULT_POPULATION, inPopulation, type RepoPopulation } from '../src/github/fetch-profile.js';

const repo = (name: string, flags: { fork?: boolean; archived?: boolean } = {}) => ({
  name,
  nameWithOwner: `octo/${name}`,
  isFork: flags.fork ?? false,
  isArchived: flags.archived ?? false,
});

const population = (overrides: Partial<RepoPopulation>): RepoPopulation => ({ ...DEFAULT_POPULATION, ...overrides });

describe('inPopulation', () => {
  it('keeps the long-standing rule by default: originals, still maintained', () => {
    expect(inPopulation(repo('live'), DEFAULT_POPULATION)).toBe(true);
    expect(inPopulation(repo('forked', { fork: true }), DEFAULT_POPULATION)).toBe(false);
    expect(inPopulation(repo('shelved', { archived: true }), DEFAULT_POPULATION)).toBe(false);
  });

  it('admits archived work when asked — finished work is still work', () => {
    const withArchived = population({ includeArchived: true });
    expect(inPopulation(repo('shelved', { archived: true }), withArchived)).toBe(true);
    expect(inPopulation(repo('forked', { fork: true }), withArchived)).toBe(false);
  });

  it('admits forks when asked, independently of archived', () => {
    const withForks = population({ includeForks: true });
    expect(inPopulation(repo('forked', { fork: true }), withForks)).toBe(true);
    expect(inPopulation(repo('shelved', { archived: true }), withForks)).toBe(false);
    expect(
      inPopulation(
        repo('both', { fork: true, archived: true }),
        population({ includeForks: true, includeArchived: true })
      )
    ).toBe(true);
  });

  it('excludes named repositories regardless, by bare name or owner/name', () => {
    const excluding = population({ includeArchived: true, exclude: ['shelved', 'octo/live'] });
    expect(inPopulation(repo('shelved', { archived: true }), excluding)).toBe(false);
    expect(inPopulation(repo('live'), excluding)).toBe(false);
    expect(inPopulation(repo('other'), excluding)).toBe(true);
  });
});

describe('affiliationsFor', () => {
  it('counts owned repositories only by default', () => {
    expect(affiliationsFor(false)).toEqual(['OWNER']);
  });

  it('adds collaborations when asked', () => {
    expect(affiliationsFor(true)).toEqual(['OWNER', 'COLLABORATOR']);
  });
});
