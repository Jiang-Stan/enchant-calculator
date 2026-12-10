import { AFFIXES, RULES_VERSION, getAffixById } from './rules.mjs';
import { solveEnchantPlan } from './solver.mjs';

/** @typedef {import('./solver.mjs').Slots} Slots */
/** @typedef {import('./solver.mjs').CurrentAffixInput} CurrentAffixInput */
/** @typedef {import('./solver.mjs').TargetAffixInput} TargetAffixInput */
/** @typedef {import('./solver.mjs').SolveInput} SolveInput */
/** @typedef {import('./solver.mjs').SolveResult} SolveResult */
/** @typedef {import('./solver.mjs').OptimalPlan} OptimalPlan */
/** @typedef {import('./solver.mjs').Policy} Policy */

/**
 * @typedef {object} CanonicalQuery
 * @property {string} key
 * @property {Slots} slots
 * @property {CurrentAffixInput[]} current
 * @property {TargetAffixInput[]} targets
 */

/**
 * @typedef {object} PopularRecord
 * @property {string} key
 * @property {Slots} slots
 * @property {CurrentAffixInput[]} current
 * @property {TargetAffixInput[]} targets
 * @property {string} summary
 * @property {number} expectedStones
 * @property {number} count
 * @property {number} updatedAt
 * @property {string} rulesVersion
 */

export const MAX_POPULAR_ITEMS = 10;

const AFFIX_ORDER = new Map(AFFIXES.map((a, idx) => [a.id, idx]));

/** @type {Record<string, string>} */
const SHORT_NAMES = {
  dot: '持续',
};

/** @param {string} id */
function shortName(id) {
  return SHORT_NAMES[id] ?? getAffixById(id)?.name ?? id;
}

/** @param {readonly string[]} ids */
function joinTight(ids) {
  const names = ids.map(shortName);
  return names.some(n => n.length >= 3) ? names.join('、') : names.join('');
}

/** @param {string} id @param {number} rank @param {boolean} isTarget */
function formatCompactToken(id, rank, isTarget) {
  const affix = getAffixById(id);
  if (!affix) return id;
  const name = shortName(id);
  const tier = affix.tiers[rank - 1];
  if (!tier) return name;

  if (tier.value === null) {
    if (rank === affix.tierCount) return name + '满';
    if (isTarget && rank === 1) return name + '任意';
    return isTarget ? `${name}≥${rank}档` : `${name}${rank}档`;
  }
  if (isTarget) {
    if (rank === affix.tierCount) return `${name}${tier.value}`;
    if (rank === 1) return `${name}任意`;
    return `${name}≥${tier.value}`;
  }
  return `${name}${tier.value}`;
}

/**
 * Sort affixes for compact display by rarity (harder/more tiers first), then catalog order.
 * @param {readonly { id: string, rank: number }[]} items
 * @param {boolean} isTarget
 */
function sortForDisplay(items, isTarget) {
  return [...items].sort((a, b) => {
    const defA = getAffixById(a.id);
    const defB = getAffixById(b.id);
    const probA = defA ? (isTarget ? (defA.tierCount - a.rank + 1) / defA.tierCount : 1 / defA.tierCount) : 1;
    const probB = defB ? (isTarget ? (defB.tierCount - b.rank + 1) / defB.tierCount : 1 / defB.tierCount) : 1;
    if (probA !== probB) return probA - probB;
    return (AFFIX_ORDER.get(a.id) ?? 999) - (AFFIX_ORDER.get(b.id) ?? 999);
  });
}

/** @param {number} mask */
function popcount(mask) {
  let count = 0;
  for (let bits = mask; bits; bits &= bits - 1) count++;
  return count;
}

/** @param {number} lock @param {Policy} policy */
function singleHitTriggers(lock, { fullMask, bestLockMask }) {
  let triggers = 0;
  for (let bit = 1; bit <= fullMask; bit <<= 1) {
    if (!(lock & bit) && bestLockMask[lock | bit] !== lock) triggers |= bit;
  }
  return triggers;
}

/** @param {number} lock @param {number} auto @param {Policy} policy */
function converges(lock, auto, policy) {
  for (let part = auto; part; part = (part - 1) & auto) {
    const state = lock | part;
    if (policy.bestLockMask[state] !== state) return false;
    if (part !== auto && singleHitTriggers(state, policy) !== (auto ^ part)) return false;
  }
  return auto !== 0;
}

/** @param {number} lock @param {number} ignored @param {number[]} best */
function firstJointTrigger(lock, ignored, best) {
  /** @type {number[]} */
  const hits = [];
  for (let b = ignored; b; b = (b - 1) & ignored) {
    if (best[lock | b] !== lock) hits.push(b);
  }
  const minimal = hits.filter(b => !hits.some(a => a !== b && (a & b) === a));
  minimal.sort((a, b) => popcount(a) - popcount(b) || a - b);
  return minimal[0] ?? 0;
}

/** @param {OptimalPlan} plan */
function formatCompactStrategy(plan) {
  const { targets, policy, initialAction } = plan;
  const targetById = new Map(targets.map(t => [t.id, t]));
  /** @param {readonly string[]} ids */
  const sortIds = ids => [...ids].sort((a, b) => {
    const ta = targetById.get(a);
    const tb = targetById.get(b);
    if (ta && tb && ta.hitProb !== tb.hitProb) return ta.hitProb - tb.hitProb;
    return (AFFIX_ORDER.get(a) ?? 999) - (AFFIX_ORDER.get(b) ?? 999);
  });

  const parts = [];

  if (initialAction.shouldUnlock) {
    parts.push(
      initialAction.keepIds.length === 0
        ? '全解锁'
        : '锁' + joinTight(sortIds(initialAction.keepIds)),
    );
  } else if (initialAction.keepIds.length > 0) {
    parts.push('保留' + joinTight(sortIds(initialAction.keepIds)));
  }

  /** @param {number} mask */
  const maskIds = mask => sortIds(targets.filter(t => mask & (1 << t.index)).map(t => t.id));

  /** @type {Array<{ text: string, multi: boolean, raw?: boolean }>} */
  const steps = [];
  /** @type {Set<number>} */
  const visited = new Set();
  let lock = initialAction.optimalInitialLockMask;

  while (lock !== policy.fullMask && !visited.has(lock)) {
    visited.add(lock);
    const auto = singleHitTriggers(lock, policy);
    if (auto === 0) {
      const joint = firstJointTrigger(lock, policy.fullMask ^ lock, policy.bestLockMask);
      const combo = joint ? maskIds(joint).map(shortName).join('+') : '组合';
      steps.push({ text: `等${combo}同出再锁`, multi: true, raw: true });
      break;
    }

    const ids = maskIds(auto);
    const label = ids.map(shortName).join('/');
    if (converges(lock, auto, policy)) {
      steps.push({ text: label, multi: ids.length > 1 });
      lock |= auto;
    } else if (ids.length === 1) {
      steps.push({ text: label, multi: false });
      lock = policy.bestLockMask[lock | auto];
    } else {
      steps.push({ text: `${label}先出先锁，后续分步补齐`, multi: true, raw: true });
      break;
    }
  }

  let routeText = '';
  if (steps.length === 1) {
    routeText = steps[0].raw ? steps[0].text : '洗' + steps[0].text;
  } else if (steps.length === 2) {
    const first = steps[0].raw ? steps[0].text : '先洗' + steps[0].text;
    const second = steps[1].raw
      ? '，' + steps[1].text
      : (steps[1].multi ? '再补' + steps[1].text : '再' + steps[1].text);
    routeText = first + second;
  } else if (steps.length >= 3) {
    const first = steps[0].raw ? steps[0].text : '先洗' + steps[0].text;
    const middle = steps.slice(1, -1).map(s => (s.raw ? s.text : '再' + s.text));
    const lastStep = steps[steps.length - 1];
    const last = lastStep.raw ? lastStep.text : '最后' + lastStep.text;
    routeText = [first, ...middle, last].join('，');
  }

  if (routeText) parts.push(routeText);
  return parts.join('，');
}

/**
 * Canonicalize a query into an order-independent key and sorted arrays.
 * Validates inputs via solveEnchantPlan.
 * @param {SolveInput} input
 * @returns {{ canonical: CanonicalQuery, result: SolveResult }}
 */
export function canonicalizeAndSolve(input) {
  const result = solveEnchantPlan(input);
  const current = [...input.current]
    .map(item => ({ id: item.id, rank: item.rank }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const targets = [...input.targets]
    .map(item => ({ id: item.id, minRank: item.minRank }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const key = JSON.stringify([
    input.slots,
    current.map(item => [item.id, item.rank]),
    targets.map(item => [item.id, item.minRank]),
  ]);
  return {
    canonical: { key, slots: input.slots, current, targets },
    result,
  };
}

/**
 * Format an ultra-compact single-line summary for a solved query.
 * Example: `4词条｜物防13抗暴11命中5→持续19物防13抗暴11命中5：锁物防抗暴，先洗持续再命中`
 * @param {CanonicalQuery} canonical
 * @param {SolveResult} result
 * @returns {string}
 */
export function formatCompactSummary(canonical, result) {
  const currentPart = canonical.current.length === 0
    ? '从零'
    : sortForDisplay(canonical.current, false)
        .map(item => formatCompactToken(item.id, item.rank, false))
        .join('');
  const targetPart = sortForDisplay(
    canonical.targets.map(t => ({ id: t.id, rank: t.minRank })),
    true,
  )
    .map(item => formatCompactToken(item.id, item.rank, true))
    .join('');

  let actionPart = '';
  if (result.status === 'already_done') {
    actionPart = '已全部达标，无需再洗';
  } else if (result.status === 'ok') {
    actionPart = formatCompactStrategy(result);
  }

  return `${canonical.slots}词条｜${currentPart}→${targetPart}：${actionPart}`;
}

/**
 * Build a PopularRecord payload (count = 1) from a validated query.
 * @param {SolveInput} input
 * @param {number} [now]
 * @returns {{ record: PopularRecord, result: SolveResult } | null}
 */
export function buildPopularRecord(input, now = Date.now()) {
  const { canonical, result } = canonicalizeAndSolve(input);
  if (result.status === 'empty_targets') return null;
  return {
    record: {
      key: canonical.key,
      slots: canonical.slots,
      current: canonical.current,
      targets: canonical.targets,
      summary: formatCompactSummary(canonical, result),
      expectedStones: result.expectedStones,
      count: 1,
      updatedAt: now,
      rulesVersion: RULES_VERSION,
    },
    result,
  };
}

/**
 * Sort popular records by count desc, updatedAt desc, key asc, and slice top N.
 * @param {Iterable<PopularRecord>} records
 * @param {number} [limit]
 * @returns {PopularRecord[]}
 */
export function rankPopularRecords(records, limit = MAX_POPULAR_ITEMS) {
  return Array.from(records)
    .sort((a, b) => b.count - a.count || b.updatedAt - a.updatedAt || a.key.localeCompare(b.key))
    .slice(0, limit);
}
