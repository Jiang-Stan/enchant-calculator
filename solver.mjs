import {
  SLOT_OPTIONS, TOTAL_AFFIX_POOL, formatCurrentAffix, formatTargetAffix, getAffixById, getRollCost,
} from './rules.mjs';

/** @typedef {{ id: string, rank: number }} CurrentAffixInput */
/** @typedef {{ id: string, minRank: number }} TargetAffixInput */
/** @typedef {typeof SLOT_OPTIONS[number]} Slots */
/** @typedef {{ slots: Slots, current: readonly CurrentAffixInput[], targets: readonly TargetAffixInput[] }} SolveInput */
/** @typedef {{ index: number, id: string, name: string, minRank: number, tierCount: number, hitProb: number, targetText: string, isMax: boolean }} ResolvedTarget */
/** @typedef {{ id: string, name: string, currentRank: number, currentText: string }} CurrentItem */
/** @typedef {CurrentItem & { targetMinRank: number, targetText: string }} MatchedItem */
/** @typedef {{ satisfied: MatchedItem[], belowTarget: MatchedItem[], unrelated: CurrentItem[], initialSatisfiedMask: number }} CurrentSummary */
/** @typedef {{ fullMask: number, values: number[], bestLockMask: number[] }} Policy */
/** @typedef {{ p50: number | null, p90: number | null, p95: number | null, p99: number | null }} Quantiles */
/** @typedef {{nextMask: number, probability: number}} Outcome */
/** @typedef {{cost: 1 | 2, outcomes: readonly Outcome[]}} PolicyTransition */
/** @typedef {{ expectedStones: number, quantiles: Quantiles, savedStones: number, savedPercent: number }} Baseline */
/** @typedef {{ keepIds: string[], unlockIds: string[], shouldUnlock: boolean, optimalInitialLockMask: number, summary: string }} InitialAction */
/**
 * branchProb is conditional on leaving this stage. nextLockIds and unlockedIds
 * describe the representative outcome when interchangeable outcomes are grouped.
 * @typedef {{ triggerIds: string[], triggerText: string, branchProb: number, nextStageKey: string | null, completesGoal: boolean, nextLockIds: string[], unlockedIds: string[] }} Branch
 */
/**
 * @typedef {object} Stage
 * @property {string} key
 * @property {number} representativeMask
 * @property {number[]} equivalentMasks
 * @property {number} lockCount
 * @property {string[]} lockedIds
 * @property {string} lockedDisplay
 * @property {1 | 2} costPerRoll
 * @property {string[]} autoLockIds
 * @property {string[]} ignoredIds
 * @property {string[][]} synergyTriggers
 * @property {string[]} bonusKeepIds
 * @property {number} triggerProbPerRoll
 * @property {number} expectedStageStones
 * @property {number} expectedRemainingStones
 * @property {Branch[]} branches
 * @property {boolean} isStartStage
 */
/** @typedef {{ slots: Slots, targets: ResolvedTarget[], currentSummary: CurrentSummary }} PlanContext */
/** @typedef {PlanContext & { status: 'ok', expectedStones: number, quantiles: Quantiles, initialAction: InitialAction, keepAllBaseline: Baseline | null, tldrPath: string, stages: Stage[], policy: Policy }} OptimalPlan */
/** @typedef {PlanContext & { status: 'already_done', expectedStones: 0, quantiles: Quantiles, keepAllBaseline: null, tldrPath: string, stages: Stage[] }} CompletedPlan */
/** @typedef {OptimalPlan | CompletedPlan | (PlanContext & {status: 'empty_targets'})} SolveResult */

/** @param {number} mask */
function popcount(mask) {
  let count = 0;
  for (let bits = mask; bits; bits &= bits - 1) count++;
  return count;
}

/** @param {number} n @param {number} k */
function choose(n, k) {
  if (k < 0 || k > n) return 0;
  let count = 1;
  for (let i = 1; i <= k; i++) count = count * (n - i + 1) / i;
  return count;
}

/** @param {string} id @param {number} rank @param {string} source */
function checkedAffix(id, rank, source) {
  const affix = getAffixById(id);
  if (!affix) throw new Error(source + '含未知词条：' + id);
  if (!Number.isInteger(rank) || rank < 1 || rank > affix.tierCount) {
    throw new Error(source + '中' + affix.name + '的档位必须是 1 至 ' + affix.tierCount + ' 的整数');
  }
  return affix;
}

/** @param {TargetAffixInput} target @param {number} index @returns {ResolvedTarget} */
function resolveTarget({ id, minRank }, index) {
  const { name, tierCount } = checkedAffix(id, minRank, '目标词条');
  return {
    index, id, name, minRank, tierCount, hitProb: (tierCount - minRank + 1) / tierCount,
    targetText: formatTargetAffix(id, minRank), isMax: minRank === tierCount,
  };
}

/** @param {SolveInput} input @returns {PlanContext} */
function classifyInput({ slots, current, targets }) {
  if (!SLOT_OPTIONS.includes(slots)) throw new Error('槽位数必须是 3、4 或 5');
  for (const [label, entries] of /** @type {const} */ ([['已有词条', current], ['目标词条', targets]])) {
    if (!Array.isArray(entries)) throw new Error(label + '必须是数组');
    if (entries.length > slots) throw new Error(label + '数量超过槽位数');
    /** @type {Set<string>} */
    const ids = new Set();
    for (const entry of entries) {
      if (!entry || typeof entry.id !== 'string') throw new Error(label + '含未知词条');
      if (ids.has(entry.id)) throw new Error(label + '重复：' + entry.id);
      ids.add(entry.id);
    }
  }
  const resolved = targets.map(resolveTarget);
  /** @type {CurrentSummary} */
  const summary = { satisfied: [], belowTarget: [], unrelated: [], initialSatisfiedMask: 0 };
  for (const { id, rank } of current) {
    const { name } = checkedAffix(id, rank, '已有词条');
    const item = { id, name, currentRank: rank, currentText: formatCurrentAffix(id, rank) };
    const target = resolved.find(t => t.id === id);
    if (!target) {
      summary.unrelated.push(item);
      continue;
    }
    const match = { ...item, targetMinRank: target.minRank, targetText: target.targetText };
    if (rank >= target.minRank) {
      summary.satisfied.push(match);
      summary.initialSatisfiedMask |= 1 << target.index;
    } else {
      summary.belowTarget.push(match);
    }
  }
  return { slots, targets: resolved, currentSummary: summary };
}

/**
 * P[B] is the probability of exactly the newly satisfied bits B. All masks use
 * the original target order. Entries overlapping lockMask have probability zero.
 * @param {Slots} slots
 * @param {readonly (TargetAffixInput | {hitProb: number})[]} targets
 * @param {number} lockMask
 * @returns {number[]}
 */
export function computeTransitionDistribution(slots, targets, lockMask) {
  if (!SLOT_OPTIONS.includes(slots)) throw new Error('槽位数必须是 3、4 或 5');
  if (targets.length > slots) throw new Error('目标词条数量超过槽位数');
  const fullMask = (1 << targets.length) - 1;
  if (!Number.isInteger(lockMask) || lockMask < 0 || lockMask > fullMask) {
    throw new Error('锁定掩码超出目标范围');
  }
  const q = targets.map((target, i) => 'hitProb' in target ? target.hitProb : resolveTarget(target, i).hitProb);
  if (q.some(p => !Number.isFinite(p) || p < 0 || p > 1)) throw new Error('达标概率必须在 0 到 1 之间');
  const unlocked = fullMask ^ lockMask;
  const locks = popcount(lockMask);
  const draws = slots - locks;
  const pool = TOTAL_AFFIX_POOL - locks;
  const other = pool - popcount(unlocked);
  const denominator = choose(pool, draws);
  /** @type {number[]} */
  const probabilities = Array(fullMask + 1).fill(0);
  // H identifies the drawn target identities. Fold each independent tier roll
  // into B, preserving the probability of drawing H and failing even all tiers.
  for (let h = unlocked; ; h = (h - 1) & unlocked) {
    const drawProb = choose(other, draws - popcount(h)) / denominator;
    for (let b = h; ; b = (b - 1) & h) {
      let p = drawProb;
      for (let i = 0; i < q.length; i++) {
        if (h & (1 << i)) p *= (b & (1 << i)) ? q[i] : 1 - q[i];
      }
      probabilities[b] += p;
      if (b === 0) break;
    }
    if (h === 0) break;
  }
  return probabilities;
}

/**
 * Solve the augmented system in place by Gaussian elimination with partial pivoting.
 * @param {number[][]} rows @returns {number[]}
 */
function linearSolve(rows) {
  const n = rows.length;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let i = col + 1; i < n; i++) {
      if (Math.abs(rows[i][col]) > Math.abs(rows[pivot][col])) pivot = i;
    }
    if (rows[pivot][col] === 0) throw new Error('策略方程组没有唯一解');
    [rows[pivot], rows[col]] = [rows[col], rows[pivot]];
    for (let i = col + 1; i < n; i++) {
      const factor = rows[i][col] / rows[col][col];
      if (factor === 0) continue;
      for (let j = col + 1; j <= n; j++) rows[i][j] -= factor * rows[col][j];
    }
  }
  /** @type {number[]} */
  const solution = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let rhs = rows[i][n];
    for (let j = i + 1; j < n; j++) rhs -= rows[i][j] * solution[j];
    solution[i] = rhs / rows[i][i];
  }
  return solution;
}

/**
 * The baseline solves only the closed set of states containing requiredMask.
 * @param {number[][]} rolls @param {number} requiredMask @returns {Policy}
 */
function optimalPolicy(rolls, requiredMask) {
  const fullMask = rolls.length - 1;
  const bestLockMask = rolls.map((_, mask) => mask);
  const states = bestLockMask.filter(x => x !== fullMask && (x & requiredMask) === requiredMask);
  /** @type {number[]} */
  const values = Array(rolls.length).fill(0);
  for (;;) {
    const rows = states.map(x => {
      const lock = bestLockMask[x];
      const row = states.map(y => {
        const p = (y & lock) === lock ? rolls[lock][y ^ lock] : 0;
        return Number(x === y) - p;
      });
      return [...row, getRollCost(popcount(lock))];
    });
    linearSolve(rows).forEach((v, i) => { values[states[i]] = v; });
    const actionValues = rolls.map((dist, lock) => dist.reduce(
      (total, p, b) => total + p * values[lock | b], Number(getRollCost(popcount(lock))),
    ));
    let changed = false;
    for (const x of states) {
      const allowed = states.filter(l => (l & x) === l);
      const minimum = Math.min(...allowed.map(l => actionValues[l]));
      // allowed is in mask order, so equal lock counts keep the smallest mask.
      let best = -1;
      for (const l of allowed) {
        if (actionValues[l] - minimum <= 1e-10 && (best < 0 || popcount(l) > popcount(best))) best = l;
      }
      if (best !== bestLockMask[x]) changed = true;
      bestLockMask[x] = best;
    }
    if (!changed) return { fullMask, values, bestLockMask };
  }
}

/** @param {number[][]} rolls @param {Policy} policy @returns {PolicyTransition[]} */
function buildTransitions(rolls, { bestLockMask }) {
  return rolls.map((dist, lock) => {
    /** @type {Map<number, number>} */
    const mass = new Map();
    dist.forEach((p, b) => {
      if (p === 0) return;
      const next = bestLockMask[lock | b];
      mass.set(next, (mass.get(next) ?? 0) + p);
    });
    const outcomes = Array.from(mass, ([nextMask, probability]) => ({ nextMask, probability }));
    return { cost: getRollCost(popcount(lock)), outcomes };
  });
}

/**
 * Each nonterminal lock mask indexes a row {cost, outcomes}. Each outcome
 * {nextMask, probability} already includes the next policy decision. fullMask
 * is absorbing and needs no row. The stone budget is inclusive.
 * @param {readonly PolicyTransition[]} policyTransitions
 * @param {number} startMask @param {number} fullMask
 * @param {{maxStones?: number, timeoutMs?: number}} [options]
 * @returns {Quantiles}
 */
export function computeQuantiles(policyTransitions, startMask, fullMask, options = {}) {
  if (startMask === fullMask) return { p50: 0, p90: 0, p95: 0, p99: 0 };
  const limit = Math.min(options.maxStones ?? 60000, 60000);
  const deadline = options.timeoutMs === undefined ? Infinity : performance.now() + options.timeoutMs;
  /** @type {Quantiles} */
  const result = { p50: null, p90: null, p95: null, p99: null };
  const layers = Array.from({ length: 3 }, () => new Float64Array(fullMask + 1));
  layers[0][startMask] = 1;
  let completed = 0;
  for (let s = 0; s <= limit; s++) {
    if (deadline !== Infinity && performance.now() >= deadline) break;
    const layer = layers[s % 3];
    completed += layer[fullMask];
    if (completed >= 0.50) result.p50 ??= s;
    if (completed >= 0.90) result.p90 ??= s;
    if (completed >= 0.95) result.p95 ??= s;
    if (completed >= 0.99) result.p99 ??= s;
    if (completed >= 0.995) break;
    for (let lock = 0; lock < fullMask; lock++) {
      const mass = layer[lock];
      if (mass === 0) continue;
      const { cost, outcomes } = policyTransitions[lock];
      const nextLayer = layers[(s + cost) % 3];
      for (const { nextMask, probability } of outcomes) nextLayer[nextMask] += mass * probability;
    }
    layer.fill(0);
  }
  return result;
}

/** @param {ResolvedTarget[]} targets @param {number} mask */
function members(targets, mask) {
  return targets.filter(t => mask & (1 << t.index));
}

/** @param {ResolvedTarget[]} targets @param {number} mask */
function ids(targets, mask) {
  return members(targets, mask).map(t => t.id);
}

/** @param {ResolvedTarget[]} targets @param {number} mask @param {string} [separator] */
function names(targets, mask, separator = '、') {
  return members(targets, mask).map(t => t.name).join(separator);
}

/** @param {ResolvedTarget[]} targets @param {number} satisfied @param {number} keep @returns {InitialAction} */
function describeInitialAction(targets, satisfied, keep) {
  const unlock = satisfied ^ keep;
  let summary;
  if (!satisfied) summary = '无需解锁，从零开始';
  else if (!unlock) summary = '保留现有已达标词条，直接继续洗';
  else if (!keep) summary = '先全部解锁（放开【' + names(targets, unlock) + '】），从零重洗';
  else summary = '先解锁【' + names(targets, unlock) + '】，保留【' + names(targets, keep) + '】';
  return { keepIds: ids(targets, keep), unlockIds: ids(targets, unlock), shouldUnlock: !!unlock,
    optimalInitialLockMask: keep, summary };
}

/** @param {number} lock @param {Policy} policy */
function singleHitTriggers(lock, { fullMask, bestLockMask }) {
  let triggers = 0;
  for (let bit = 1; bit <= fullMask; bit <<= 1) {
    if (!(lock & bit) && bestLockMask[lock | bit] !== lock) triggers |= bit;
  }
  return triggers;
}

/**
 * Group equal-probability targets only if swapping them preserves every policy
 * decision. This also respects the numeric tie-break for optimal lock masks.
 * @param {ResolvedTarget[]} targets @param {number[]} best
 */
function interchangeableGroups(targets, best) {
  /** @type {number[]} */
  const groups = [];
  for (const t of targets) {
    const bit = 1 << t.index;
    const group = groups.findIndex(g => {
      const otherBit = g & -g;
      if (targets[Math.log2(otherBit)].hitProb !== t.hitProb) return false;
      /** @param {number} x */
      const swap = x => Boolean(x & bit) === Boolean(x & otherBit) ? x : x ^ bit ^ otherBit;
      return best.every((l, x) => best[swap(x)] === swap(l));
    });
    if (group < 0) groups.push(bit);
    else groups[group] |= bit;
  }
  return groups;
}

/** @param {ResolvedTarget[]} targets @param {number[]} masks @param {number[]} groups */
function lockedDescription(targets, masks, groups) {
  if (masks[0] === 0) return '不锁任何词条';
  if (masks.length === 1) return '已锁：' + names(targets, masks[0]);
  const common = masks.reduce((a, b) => a & b);
  const variable = masks.reduce((a, b) => a | b) ^ common;
  const parts = members(targets, common).map(t => t.name);
  for (const group of groups) {
    const choices = group & variable;
    if (choices === 0) continue;
    const count = popcount(masks[0] & choices);
    parts.push(names(targets, choices, '/') + (count === 1 ? '其一' : '中的' + count + '条'));
  }
  return '已锁：' + parts.join(' + ');
}

/** @param {number[]} masks */
function minimalSets(masks) {
  return masks.filter(b => !masks.some(a => a !== b && (a & b) === a));
}

/** @param {number} lock @param {number} ignored @param {number[]} best */
function jointTriggers(lock, ignored, best) {
  const hits = [];
  for (let b = ignored; b; b = (b - 1) & ignored) {
    if (best[lock | b] !== lock) hits.push(b);
  }
  return minimalSets(hits);
}

/**
 * Enumerate actual positive-probability rolls for the representative, including
 * simultaneous hits that skip intermediate stages or release an earlier lock.
 * @param {ResolvedTarget[]} targets @param {Policy} policy @param {number[]} distribution
 * @param {number} lock @param {string[]} keys
 */
function describeProgress(targets, { fullMask, bestLockMask }, distribution, lock, keys) {
  /** @type {Map<string, {next: number, hits: number[], mass: number}>} */
  const groups = new Map();
  let triggerProbPerRoll = 0;
  distribution.forEach((p, hits) => {
    const next = bestLockMask[lock | hits];
    if (!p || next === lock) return;
    const key = keys[next];
    const branch = groups.get(key) ?? { next, hits: [], mass: 0 };
    branch.hits.push(hits);
    branch.mass += p;
    groups.set(key, branch);
    triggerProbPerRoll += p;
  });
  /** @type {Branch[]} */
  const branches = [];
  for (const [key, { next, hits, mass }] of groups) {
    const triggers = minimalSets(hits);
    const combinationText = triggers.map(mask => '【' + names(targets, mask, ' + ') + '】');
    branches.push({
      triggerIds: ids(targets, triggers.reduce((a, b) => a | b)),
      triggerText: combinationText.join('或') + '达标',
      branchProb: mass / triggerProbPerRoll,
      nextStageKey: next === fullMask ? null : key,
      completesGoal: next === fullMask,
      nextLockIds: ids(targets, next),
      unlockedIds: ids(targets, lock & ~next),
    });
  }
  return { triggerProbPerRoll, branches };
}

/**
 * @param {ResolvedTarget[]} targets @param {Policy} policy @param {number[][]} rolls
 * @param {PolicyTransition[]} transitions @param {number} start @returns {Stage[]}
 */
function buildStages(targets, policy, rolls, transitions, start) {
  const { fullMask, bestLockMask, values } = policy;
  const groups = interchangeableGroups(targets, bestLockMask);
  const keys = bestLockMask.map((_, l) => 'stage-' + groups.map(g => popcount(l & g)).join('-'));
  const reachable = new Set([start]);
  /** @type {Map<string, number[]>} */
  const byKey = new Map();
  for (const lock of reachable) {
    const key = keys[lock];
    const masks = byKey.get(key) ?? [];
    masks.push(lock);
    byKey.set(key, masks);
    for (const { nextMask } of transitions[lock].outcomes) {
      if (nextMask !== fullMask) reachable.add(nextMask);
    }
  }
  /** @type {Stage[]} */
  const stages = [];
  for (const [key, masks] of byKey) {
    masks.sort((a, b) => a - b);
    const lock = masks.includes(start) ? start : masks[0];
    const auto = singleHitTriggers(lock, policy);
    const ignored = fullMask ^ lock ^ auto;
    let bonus = 0;
    for (const t of members(targets, ignored)) {
      const bit = 1 << t.index;
      if (members(targets, auto).some(a => {
        const pair = bit | (1 << a.index);
        return (bestLockMask[lock | pair] & pair) === pair;
      })) bonus |= bit;
    }
    const progress = describeProgress(targets, policy, rolls[lock], lock, keys);
    const costPerRoll = getRollCost(popcount(lock));
    stages.push({
      key, representativeMask: lock, equivalentMasks: masks, lockCount: popcount(lock),
      lockedIds: ids(targets, lock), lockedDisplay: lockedDescription(targets, masks, groups),
      costPerRoll, autoLockIds: ids(targets, auto), ignoredIds: ids(targets, ignored),
      synergyTriggers: jointTriggers(lock, ignored, bestLockMask).map(b => ids(targets, b)),
      bonusKeepIds: ids(targets, bonus),
      ...progress, expectedStageStones: costPerRoll / progress.triggerProbPerRoll,
      expectedRemainingStones: values[lock], isStartStage: masks.includes(start),
    });
  }
  return stages.sort((a, b) => a.lockCount - b.lockCount || a.representativeMask - b.representativeMask);
}

/**
 * A group can be described as one step if every order of its single hits
 * locks exactly those hits, with the same outstanding priorities.
 * @param {number} lock @param {number} auto @param {Policy} policy
 */
function converges(lock, auto, policy) {
  for (let part = auto; part; part = (part - 1) & auto) {
    const state = lock | part;
    if (policy.bestLockMask[state] !== state) return false;
    if (part !== auto && singleHitTriggers(state, policy) !== (auto ^ part)) return false;
  }
  return auto !== 0;
}

/** @param {ResolvedTarget[]} targets @param {number} lock @param {number} auto @param {Policy} policy */
function pursuit(targets, lock, auto, policy) {
  const list = '【' + names(targets, auto, ' / ') + '】';
  if (auto === 0) return '等组合同时达标';
  if (auto === (policy.fullMask ^ lock) && converges(lock, auto, policy)) {
    return popcount(auto) === 1 ? '最后补' + list : '最后依次补齐剩余 ' + popcount(auto) + ' 条' + list;
  }
  return popcount(auto) === 1 ? '只洗' + list : '同时洗' + list + '（先出谁锁谁）';
}

/** @param {ResolvedTarget[]} targets @param {Policy} policy @param {number} start @param {number} satisfied */
function describePath(targets, policy, start, satisfied) {
  const steps = [];
  const jointPaths = [];
  const unlock = satisfied ^ start;
  if (unlock) steps.push(start ? '先解锁【' + names(targets, unlock) + '】' : '先全解锁');
  if (start) steps.push('保留【' + names(targets, start) + '】');
  /** @type {Set<number>} */
  const visited = new Set();
  let lock = start;
  while (lock !== policy.fullMask && !visited.has(lock)) {
    visited.add(lock);
    const auto = singleHitTriggers(lock, policy);
    steps.push(pursuit(targets, lock, auto, policy));
    for (const hits of jointTriggers(lock, policy.fullMask ^ lock ^ auto, policy.bestLockMask)) {
      const next = policy.bestLockMask[lock | hits];
      const when = lock ? '已锁【' + names(targets, lock) + '】时' : '空锁时';
      const follow = next === policy.fullMask ? '全部达标' : pursuit(targets, next, singleHitTriggers(next, policy), policy);
      jointPaths.push(when + '若【' + names(targets, hits, ' + ') + '】同轮达标，锁下后' + follow);
    }
    if (converges(lock, auto, policy)) {
      lock |= auto;
    } else if (popcount(auto) === 1) {
      lock = policy.bestLockMask[lock | auto];
    } else {
      // Name the different priorities immediately after each possible first hit.
      // Full multi-hit branches, including shortcuts, are shown in the stages.
      const alternatives = members(targets, auto).map(t => {
        const next = policy.bestLockMask[lock | (1 << t.index)];
        return '先出【' + t.name + '】则' + pursuit(targets, next, singleHitTriggers(next, policy), policy);
      });
      if (alternatives.length) steps.push(alternatives.join('；'));
      break;
    }
  }
  return [steps.join(' → '), ...jointPaths].join('；');
}

/** Compute the minimum expected stone cost and the completion CDF of that same policy.
 * @param {SolveInput} input @returns {SolveResult}
 */
export function solveEnchantPlan(input) {
  const context = classifyInput(input);
  const { slots, targets, currentSummary: { initialSatisfiedMask: initial } } = context;
  if (!targets.length) return { ...context, status: 'empty_targets' };
  const fullMask = (1 << targets.length) - 1;
  if (initial === fullMask) {
    return { ...context, status: 'already_done', expectedStones: 0, quantiles: { p50: 0, p90: 0, p95: 0, p99: 0 },
      keepAllBaseline: null, stages: [], tldrPath: '当前词条已全部达标' };
  }
  const rolls = Array.from({ length: fullMask + 1 }, (_, l) => computeTransitionDistribution(slots, targets, l));
  const policy = optimalPolicy(rolls, 0);
  const start = policy.bestLockMask[initial];
  const transitions = buildTransitions(rolls, policy);
  const expectedStones = policy.values[initial];
  let keepAllBaseline = null;
  if (start !== initial) {
    const constrained = optimalPolicy(rolls, initial);
    const baselineCost = constrained.values[initial];
    const savedStones = baselineCost - expectedStones;
    keepAllBaseline = {
      expectedStones: baselineCost, savedStones, savedPercent: savedStones / baselineCost * 100,
      quantiles: computeQuantiles(buildTransitions(rolls, constrained), initial, fullMask),
    };
  }
  return {
    ...context, status: 'ok', policy, expectedStones, keepAllBaseline,
    initialAction: describeInitialAction(targets, initial, start),
    quantiles: computeQuantiles(transitions, start, fullMask),
    tldrPath: describePath(targets, policy, start, initial),
    stages: buildStages(targets, policy, rolls, transitions, start),
  };
}
