import { buildPopularRecord } from './popular.mjs';

/** @typedef {import('./solver.mjs').Slots} Slots */
/** @typedef {import('./solver.mjs').CurrentAffixInput} CurrentAffixInput */
/** @typedef {import('./solver.mjs').TargetAffixInput} TargetAffixInput */
/** @typedef {import('./popular.mjs').PopularRecord} PopularRecord */

/**
 * Curated default popular searches for static hosting (e.g. GitHub Pages)
 * when no backend API is present.
 * @type {readonly { slots: Slots, current: readonly CurrentAffixInput[], targets: readonly TargetAffixInput[], count: number }[]}
 */
export const DEFAULT_POPULAR_SEEDS = [
  {
    slots: 4,
    current: [
      { id: 'crit', rank: 5 },
      { id: 'crit_dmg', rank: 26 },
      { id: 'matk', rank: 11 },
    ],
    targets: [
      { id: 'crit', minRank: 5 },
      { id: 'crit_dmg', minRank: 26 },
      { id: 'matk', minRank: 11 },
      { id: 'matk_flat', minRank: 11 },
    ],
    count: 3,
  },
  {
    slots: 4,
    current: [
      { id: 'crit', rank: 5 },
      { id: 'crit_dmg', rank: 26 },
      { id: 'hit', rank: 5 },
    ],
    targets: [
      { id: 'atk', minRank: 11 },
      { id: 'crit', minRank: 5 },
      { id: 'crit_dmg', minRank: 26 },
      { id: 'hit', minRank: 5 },
    ],
    count: 2,
  },
  {
    slots: 4,
    current: [
      { id: 'crit', rank: 5 },
      { id: 'mdef', rank: 11 },
      { id: 'pdef', rank: 11 },
    ],
    targets: [
      { id: 'crit', minRank: 5 },
      { id: 'crit_dmg', minRank: 26 },
      { id: 'mdef', minRank: 11 },
      { id: 'pdef', minRank: 11 },
    ],
    count: 2,
  },
  {
    slots: 3,
    current: [
      { id: 'crit_res', rank: 8 },
      { id: 'pdef', rank: 11 },
    ],
    targets: [
      { id: 'crit_res', minRank: 8 },
      { id: 'mdef', minRank: 11 },
      { id: 'pdef', minRank: 11 },
    ],
    count: 1,
  },
  {
    slots: 5,
    current: [
      { id: 'hit', rank: 5 },
      { id: 'speed', rank: 5 },
      { id: 'sum_atk', rank: 16 },
      { id: 'sum_crit', rank: 6 },
    ],
    targets: [
      { id: 'hit', minRank: 5 },
      { id: 'speed', minRank: 5 },
      { id: 'sum_atk', minRank: 16 },
      { id: 'sum_crit', minRank: 6 },
      { id: 'sum_hit', minRank: 6 },
    ],
    count: 1,
  },
  {
    slots: 4,
    current: [
      { id: 'hit', rank: 5 },
      { id: 'sum_atk', rank: 16 },
      { id: 'sum_crit', rank: 6 },
    ],
    targets: [
      { id: 'hit', minRank: 5 },
      { id: 'sum_atk', minRank: 16 },
      { id: 'sum_crit', minRank: 6 },
      { id: 'sum_hit', minRank: 6 },
    ],
    count: 1,
  },
  {
    slots: 5,
    current: [
      { id: 'atk', rank: 11 },
      { id: 'crit', rank: 5 },
      { id: 'crit_dmg', rank: 26 },
      { id: 'hit', rank: 5 },
    ],
    targets: [
      { id: 'atk', minRank: 11 },
      { id: 'atk_flat', minRank: 11 },
      { id: 'crit', minRank: 5 },
      { id: 'crit_dmg', minRank: 26 },
      { id: 'hit', minRank: 5 },
    ],
    count: 1,
  },
  {
    slots: 3,
    current: [
      { id: 'hit', rank: 5 },
      { id: 'pdef', rank: 11 },
    ],
    targets: [
      { id: 'crit_res', minRank: 8 },
      { id: 'hit', minRank: 5 },
      { id: 'pdef', minRank: 11 },
    ],
    count: 1,
  },
  {
    slots: 4,
    current: [
      { id: 'hit', rank: 5 },
      { id: 'mdef', rank: 11 },
      { id: 'speed', rank: 5 },
    ],
    targets: [
      { id: 'dot', minRank: 15 },
      { id: 'hit', minRank: 5 },
      { id: 'mdef', minRank: 11 },
      { id: 'speed', minRank: 5 },
    ],
    count: 1,
  },
  {
    slots: 4,
    current: [
      { id: 'crit_res', rank: 8 },
      { id: 'hit', rank: 5 },
      { id: 'pdef', rank: 11 },
    ],
    targets: [
      { id: 'crit_res', minRank: 8 },
      { id: 'dot', minRank: 15 },
      { id: 'hit', minRank: 5 },
      { id: 'pdef', minRank: 11 },
    ],
    count: 1,
  },
];

/**
 * Build ready-to-display default PopularRecord items from curated seeds.
 * @returns {PopularRecord[]}
 */
export function buildDefaultPopularRecords() {
  const baseTime = 1_700_000_000_000;
  /** @type {PopularRecord[]} */
  const records = [];
  DEFAULT_POPULAR_SEEDS.forEach((seed, idx) => {
    const built = buildPopularRecord(
      { slots: seed.slots, current: seed.current, targets: seed.targets },
      baseTime + (DEFAULT_POPULAR_SEEDS.length - idx) * 1000,
    );
    if (built) {
      built.record.count = seed.count;
      records.push(built.record);
    }
  });
  return records;
}
