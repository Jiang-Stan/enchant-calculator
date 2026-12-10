import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AFFIXES, AFFIX_GROUPS, COST_LOCKED, COST_UNLOCKED, RULES, RULES_VERSION, SLOT_OPTIONS, TOTAL_AFFIX_POOL,
  formatCurrentAffix, formatTargetAffix, getAffixById, getRollCost, getTierByRank,
} from '../web/rules.mjs';
import { computeQuantiles, computeTransitionDistribution, solveEnchantPlan } from '../web/solver.mjs';

/** @typedef {import('../web/solver.mjs').Slots} Slots */
/** @typedef {import('../web/solver.mjs').SolveInput} SolveInput */
/** @typedef {import('../web/solver.mjs').TargetAffixInput} Target */
/** @typedef {import('../web/solver.mjs').CurrentAffixInput} Current */

/** @param {string} id */
function affix(id) {
  const def = getAffixById(id);
  assert.ok(def);
  return def;
}

/** @param {string} id @param {number} [minRank] */
function target(id, minRank = affix(id).tierCount) {
  return { id, minRank };
}

/** @param {string} id @param {number} [rank] */
function current(id, rank = affix(id).tierCount) {
  return { id, rank };
}

/** @param {Slots} slots @param {Target[]} targets @param {Current[]} [current] */
function plan(slots, targets, current = []) {
  const result = solveEnchantPlan({ slots, current, targets });
  assert.equal(result.status, 'ok');
  return result;
}

/** @param {number} actual @param {number} expected @param {number} [epsilon] */
function close(actual, expected, epsilon = 1e-12) {
  assert.ok(Math.abs(actual - expected) < epsilon, `expected ${expected} ± ${epsilon}, got ${actual}`);
}

test('规则版本、分组顺序与所有词条的档位、数值及单位', () => {
  assert.equal(RULES_VERSION, '2026.2');
  assert.equal(TOTAL_AFFIX_POOL, 25);
  assert.equal(COST_UNLOCKED, 1);
  assert.equal(COST_LOCKED, 2);
  assert.deepEqual(SLOT_OPTIONS, [3, 4, 5]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(getRollCost), [1, 2, 2, 2, 2, 2]);
  assert.deepEqual(AFFIX_GROUPS.map(g => [g.id, g.label]),
    [['offense', '输出类'], ['defense', '生存类'], ['utility', '功能类'], ['summon', '召唤类'], ['life', '生活技能']]);
  assert.deepEqual(RULES, {
    rulesVersion: RULES_VERSION, totalAffixPool: TOTAL_AFFIX_POOL, slotOptions: SLOT_OPTIONS,
    costUnlocked: COST_UNLOCKED, costLocked: COST_LOCKED, affixGroups: AFFIX_GROUPS, affixes: AFFIXES,
  });
  assert.equal(AFFIXES.length, TOTAL_AFFIX_POOL);
  assert.deepEqual(AFFIXES.map(a => [a.id, a.name, a.group, a.unit, a.minValue, a.maxValue, a.tierCount]), [
    ['crit_dmg', '爆伤', 'offense', '%', 5, 30, 26],
    ['dot', '持续伤害', 'offense', '%', 5, 19, 15],
    ['atk', '攻击%', 'offense', '%', 3, 13, 11],
    ['atk_flat', '攻击', 'offense', '', 3, 13, 11],
    ['matk', '法伤%', 'offense', '%', 3, 13, 11],
    ['matk_flat', '魔法伤害', 'offense', '', 3, 13, 11],
    ['crit', '暴击', 'offense', '', 1, 5, 5],
    ['hit', '命中', 'offense', '', 1, 5, 5],
    ['pdef', '物防', 'defense', '%', 3, 13, 11],
    ['mdef', '魔防', 'defense', '%', 3, 13, 11],
    ['hp', '最大生命值%', 'defense', '%', 3, 13, 11],
    ['hp_flat', '最大生命值', 'defense', '', 30, 120, 91],
    ['heal', '治疗', 'defense', '%', 3, 13, 11],
    ['crit_res', '抗暴', 'defense', '', 4, 11, 8],
    ['dodge', '闪避', 'defense', '', 1, 5, 5],
    ['speed', '速度', 'utility', '', 1, 5, 5],
    ['sum_atk', '召攻', 'summon', '%', 5, 20, 16],
    ['sum_hp', '召生', 'summon', '%', 5, 20, 16],
    ['sum_crit', '召暴击', 'summon', 'tier', null, null, 6],
    ['sum_hit', '召命中', 'summon', 'tier', null, null, 6],
    ['map_speed', '大地图移动速度', 'life', '%', 10, 40, 31],
    ['bag_cap', '背包容量', 'life', '', 1, 2, 2],
    ['gold_bonus', '金币结算', 'life', '%', 5, 13, 9],
    ['stress_red', '压力减免', 'life', '%', 10, 25, 16],
    ['food_heal', '食物治疗效果', 'life', '%', 10, 100, 91],
  ]);
  assert.equal(getAffixById('missing'), undefined);
  for (const a of AFFIXES) {
    assert.equal(a, getAffixById(a.id));
    assert.equal(a.groupLabel, AFFIX_GROUPS.find(g => g.id === a.group)?.label);
    assert.equal(a.rangeText, a.minValue === null ? '共6档' : `${a.minValue}${a.unit}–${a.maxValue}${a.unit}（${a.tierCount}档）`);
    assert.equal(a.tiers.length, a.tierCount);
    assert.equal(getTierByRank(a, 0), undefined);
    assert.equal(getTierByRank(a, a.tierCount + 1), undefined);
    a.tiers.forEach((tier, i) => {
      assert.equal(getTierByRank(a, i + 1), tier);
      assert.equal(tier.rank, i + 1);
      assert.equal(tier.value, a.minValue === null ? null : a.minValue + i);
    });
  }
});

test('已有和目标格式区分任意档、中间档与满值', () => {
  const examples = /** @type {const} */ ([
    ['crit_dmg', 1, '5%', '任意数值（≥5%）', '爆伤 5%', '任意爆伤'],
    ['crit_dmg', 21, '25%', '至少 25%', '爆伤 25%', '爆伤 ≥25%'],
    ['crit_dmg', 26, '30%（满值）', '满值 30%', '爆伤 30%', '满爆伤（30%）'],
    ['crit', 1, '1', '任意数值（≥1）', '暴击 1', '任意暴击'],
    ['crit', 4, '4', '至少 4', '暴击 4', '暴击 ≥4'],
    ['crit_res', 8, '11（满值）', '满值 11', '抗暴 11', '满抗暴（11）'],
    ['sum_crit', 1, '第1/6档', '任意档位（6档全接受）', '召暴击 第1/6档', '任意召暴击'],
    ['sum_crit', 4, '第4/6档', '至少第4/6档', '召暴击 第4/6档', '召暴击 ≥第4/6档'],
    ['sum_crit', 6, '第6/6档（满值）', '满值（第6/6档）', '召暴击 第6/6档', '满召暴击（第6/6档）'],
    ['atk', 11, '13%（满值）', '满值 13%', '攻击% 13%', '满攻击%（13%）'],
    ['atk_flat', 11, '13（满值）', '满值 13', '攻击 13', '满攻击（13）'],
    ['matk', 11, '13%（满值）', '满值 13%', '法伤% 13%', '满法伤%（13%）'],
    ['matk_flat', 11, '13（满值）', '满值 13', '魔法伤害 13', '满魔法伤害（13）'],
    ['hp', 11, '13%（满值）', '满值 13%', '最大生命值% 13%', '满最大生命值%（13%）'],
    ['hp_flat', 91, '120（满值）', '满值 120', '最大生命值 120', '满最大生命值（120）'],
    ['bag_cap', 2, '2（满值）', '满值 2', '背包容量 2', '满背包容量（2）'],
    ['map_speed', 31, '40%（满值）', '满值 40%', '大地图移动速度 40%', '满大地图移动速度（40%）'],
    ['food_heal', 91, '100%（满值）', '满值 100%', '食物治疗效果 100%', '满食物治疗效果（100%）'],
  ]);
  for (const [id, rank, label, targetLabel, currentText, targetText] of examples) {
    assert.equal(getTierByRank(affix(id), rank)?.label, label);
    assert.equal(getTierByRank(affix(id), rank)?.targetLabel, targetLabel);
    assert.equal(formatCurrentAffix(id, rank), currentText);
    assert.equal(formatTargetAffix(id, rank), targetText);
  }
});

/** @param {number} mask */
function bits(mask) {
  return mask.toString(2).replaceAll('0', '').length;
}

/**
 * Independent oracle: first calculate P(all of S succeed), allowing any extra
 * successes. Descending inclusion-exclusion recovers P(exactly S succeed).
 * @param {Slots} slots @param {number[]} q @param {number} lock
 */
function exactHits(slots, q, lock) {
  const size = 1 << q.length;
  const draws = slots - bits(lock);
  const pool = 25 - bits(lock);
  const exact = Array(size).fill(0);
  for (let s = size - 1; s >= 0; s--) {
    if (s & lock) continue;
    let p = 1;
    let drawn = 0;
    q.forEach((chance, i) => {
      if (s & (1 << i)) {
        p *= chance * (draws - drawn) / (pool - drawn);
        drawn++;
      }
    });
    for (let larger = s + 1; larger < size; larger++) {
      if ((larger & s) === s) p -= exact[larger];
    }
    exact[s] = p;
  }
  return exact;
}

const fiveTargets = [target('crit_dmg'), target('atk'), target('crit_res'), target('sum_hit', 4), target('speed', 1)];

test('3、4、5 槽所有锁定掩码的转移分布与独立容斥计算一致', () => {
  for (const slots of SLOT_OPTIONS) {
    const targets = fiveTargets.slice(0, slots);
    const q = targets.map(t => 1 - (t.minRank - 1) / affix(t.id).tierCount);
    for (let l = 0; l < 1 << slots; l++) {
      const dist = computeTransitionDistribution(slots, targets, l);
      assert.equal(dist.length, 1 << slots);
      close(dist.reduce((a, b) => a + b), 1);
      const expected = exactHits(slots, q, l);
      dist.forEach((p, b) => {
        assert.ok(p >= 0);
        if (l & b) assert.equal(p, 0);
        close(p, expected[b]);
      });
    }
  }
});

test('单目标满爆伤的均值、几何分布分位数与已达标的零开销', () => {
  for (const slots of /** @type {const} */ ([3, 5])) {
    const p = plan(slots, [target('crit_dmg')]);
    const chance = slots / (25 * 26);
    close(p.expectedStones, 1 / chance, 1e-6);
    for (const [i, threshold] of [0.50, 0.90, 0.95, 0.99].entries()) {
      assert.equal(Object.values(p.quantiles)[i], Math.ceil(Math.log1p(-threshold) / Math.log1p(-chance)));
    }
    assert.equal(p.keepAllBaseline, null);
    assert.equal(p.initialAction.summary, '无需解锁，从零开始');
  }
  const done = solveEnchantPlan({ slots: 3, current: [current('crit_dmg')], targets: [target('crit_dmg')] });
  assert.equal(done.status, 'already_done');
  assert.equal(done.expectedStones, 0);
  assert.deepEqual(done.quantiles, { p50: 0, p90: 0, p95: 0, p99: 0 });
  assert.equal(done.currentSummary.initialSatisfiedMask, 1);
});

test('4 槽先爆伤、再暴击或命中、最后补速度；合并对称分支并保留跨阶段转移', () => {
  const p = plan(4, [target('crit_dmg'), target('crit'), target('hit'), target('speed', 1)]);
  close(p.expectedStones, 356.84, 0.05);
  assert.equal(p.tldrPath, '只洗【爆伤】 → 同时洗【暴击 / 命中】（先出谁锁谁） → 最后补【速度】');
  assert.deepEqual(p.stages.map(s => s.equivalentMasks), [[0], [1], [3, 5], [7]]);
  const [start, second, symmetric, last] = p.stages;
  assert.equal(start.isStartStage, true);
  assert.equal(start.lockedDisplay, '不锁任何词条');
  assert.deepEqual(start.autoLockIds, ['crit_dmg']);
  assert.deepEqual(start.ignoredIds, ['crit', 'hit', 'speed']);
  assert.deepEqual(start.bonusKeepIds, ['crit', 'hit']);
  assert.deepEqual(second.autoLockIds, ['crit', 'hit']);
  assert.deepEqual(last.autoLockIds, ['speed']);
  assert.equal(symmetric.lockedDisplay, '已锁：爆伤 + 暴击/命中其一');
  const either = second.branches.find(b => b.nextStageKey === symmetric.key);
  assert.ok(either);
  assert.deepEqual(either.triggerIds, ['crit', 'hit']);
  assert.match(either.triggerText, /或/);
  for (const s of p.stages) {
    const l = s.representativeMask;
    assert.equal(s.lockCount, bits(l));
    assert.equal(s.costPerRoll, l === 0 ? 1 : 2);
    close(s.expectedRemainingStones, p.policy.values[l]);
    close(s.expectedStageStones, s.costPerRoll / s.triggerProbPerRoll);
    close(s.branches.reduce((sum, b) => sum + b.branchProb, 0), 1);
    const dist = computeTransitionDistribution(4, p.targets, l);
    /** @type {Map<string | null, number>} */
    const masses = new Map();
    dist.forEach((prob, hits) => {
      const next = p.policy.bestLockMask[l | hits];
      if (prob === 0 || next === l) return;
      const key = p.stages.find(stage => stage.equivalentMasks.includes(next))?.key ?? null;
      if (key === null) assert.equal(next, p.policy.fullMask);
      masses.set(key, (masses.get(key) ?? 0) + prob);
    });
    assert.equal(masses.size, s.branches.length);
    for (const b of s.branches) {
      assert.equal(b.completesGoal, b.nextStageKey === null);
      close(b.branchProb * s.triggerProbPerRoll, masses.get(b.nextStageKey) ?? NaN);
    }
  }
});

test('4 槽满爆伤、攻击、暴击、命中的精确基准', () => {
  close(plan(4, [target('crit_dmg'), target('atk'), target('crit'), target('hit')]).expectedStones, 611.3, 0.1);
});

test('4 槽保留物防与抗暴，解锁命中；最优策略与保留全部的分位数', () => {
  const p = plan(4, [target('pdef'), target('crit_res'), target('hit'), target('dot')],
    [current('pdef'), current('crit_res'), current('hit')]);
  assert.equal(p.initialAction.shouldUnlock, true);
  assert.deepEqual(p.initialAction.keepIds, ['pdef', 'crit_res']);
  assert.deepEqual(p.initialAction.unlockIds, ['hit']);
  assert.equal(p.initialAction.optimalInitialLockMask, 3);
  assert.match(p.tldrPath, /^先解锁【命中】 → 保留【物防、抗暴】 →/);
  close(p.expectedStones, 563.0, 0.2);
  assert.deepEqual(p.quantiles, { p50: 468, p90: 1104, p95: 1354, p99: 1924 });
  const b = p.keepAllBaseline;
  assert.ok(b);
  close(b.expectedStones, 660.0, 0.2);
  assert.deepEqual(b.quantiles, { p50: 458, p90: 1518, p95: 1976, p99: 3036 });
  close(b.savedStones, b.expectedStones - p.expectedStones);
  close(b.savedPercent, 100 * (1 - p.expectedStones / b.expectedStones));
});

test('4 槽物防、魔防、抗暴全部解锁；基线为单槽追满爆伤', () => {
  const p = plan(4, [target('pdef'), target('mdef'), target('crit_res'), target('crit_dmg')],
    [current('pdef'), current('mdef'), current('crit_res')]);
  assert.equal(p.initialAction.shouldUnlock, true);
  assert.deepEqual(p.initialAction.keepIds, []);
  assert.deepEqual(p.initialAction.unlockIds, ['pdef', 'mdef', 'crit_res']);
  assert.match(p.tldrPath, /^先全解锁 → 只洗【爆伤】 → 最后依次补齐剩余 3 条/);
  close(p.expectedStones, 777.1, 0.2);
  assert.deepEqual(p.quantiles, { p50: 659, p90: 1426, p95: 1748, p99: 2502 });
  assert.ok(p.keepAllBaseline);
  close(p.keepAllBaseline.expectedStones, 1144.0, 0.2);
  assert.deepEqual(p.keepAllBaseline.quantiles, { p50: 794, p90: 2632, p95: 3426, p99: 5264 });
});

test('受约束基线保留初始召暴击，后续单出任意攻击时仍可放弃', () => {
  const p = plan(3, [target('sum_crit', 2), target('atk', 1), target('hp', 7)], [current('sum_crit', 2)]);
  assert.deepEqual(p.initialAction.unlockIds, ['sum_crit']);
  assert.ok(p.keepAllBaseline);
  // Two draws from 24. Upon hitting HP alone we lock it, then spend 2 * 23
  // on average for ATK. Hitting both immediately removes that second cost.
  const hp = 2 / 24 * 5 / 11;
  const both = 2 / (24 * 23) * 5 / 11;
  close(p.keepAllBaseline.expectedStones, (2 + (hp - both) * 46) / hp, 1e-9);
});

test('已达标、低于目标及无关词条按目标顺序编码，空目标保留已有摘要', () => {
  const targets = [target('speed'), target('crit_dmg')];
  const speed = current('speed');
  const low = current('crit_dmg', 20);
  const other = current('sum_hit', 4);
  const p = plan(3, targets, [low, other, speed]);
  assert.deepEqual(p.currentSummary, {
    satisfied: [{ id: 'speed', name: '速度', currentRank: 5, targetMinRank: 5, currentText: '速度 5', targetText: '满速度（5）' }],
    belowTarget: [{ id: 'crit_dmg', name: '爆伤', currentRank: 20, targetMinRank: 26, currentText: '爆伤 24%', targetText: '满爆伤（30%）' }],
    unrelated: [{ id: 'sum_hit', name: '召命中', currentRank: 4, currentText: '召命中 第4/6档' }],
    initialSatisfiedMask: 1,
  });
  const clean = plan(3, targets, [speed]);
  close(p.expectedStones, clean.expectedStones);
  assert.deepEqual(p.quantiles, clean.quantiles);
  const empty = solveEnchantPlan({ slots: 3, current: [low], targets: [] });
  assert.equal(empty.status, 'empty_targets');
  assert.deepEqual(empty.targets, []);
  assert.equal(empty.currentSummary.initialSatisfiedMask, 0);
  assert.equal(empty.currentSummary.unrelated[0].currentText, '爆伤 24%');
});

test('百分比与无数值档位的非满值目标使用含两端的接受概率', () => {
  for (const [id, rank, chance, text] of /** @type {const} */ ([
    ['crit_dmg', 22, 5 / 26, '爆伤 ≥26%'], ['sum_hit', 4, 3 / 6, '召命中 ≥第4/6档'], ['speed', 1, 1, '任意速度'],
  ])) {
    const p = plan(3, [target(id, rank)]);
    assert.deepEqual(p.targets, [{
      index: 0, id, name: affix(id).name, minRank: rank, tierCount: affix(id).tierCount,
      hitProb: chance, targetText: text, isMax: false,
    }]);
    close(p.expectedStones, 25 / (3 * chance), 1e-9);
    const done = solveEnchantPlan({ slots: 3, targets: [target(id, rank)], current: [current(id)] });
    assert.equal(done.status, 'already_done');
  }
});

test('拒绝非法槽位、未知词条、重复、越界、非整数及超槽位输入', () => {
  /** @param {Partial<SolveInput>} input @param {RegExp} message */
  function rejects(input, message) {
    assert.throws(() => solveEnchantPlan({ slots: 3, targets: [], current: [], ...input }), message);
  }
  for (const slots of [0, 2, 3.5, 6]) rejects({ slots: /** @type {Slots} */ (slots) }, /槽位/);
  rejects({ current: [{ id: 'nobody', rank: 1 }] }, /已有.*未知词条/);
  rejects({ targets: [{ id: 'nobody', minRank: 1 }] }, /目标.*未知词条/);
  rejects({ current: [current('hit'), current('hit', 1)] }, /已有.*重复/);
  rejects({ targets: [target('hit'), target('hit', 1)] }, /目标.*重复/);
  for (const rank of [0, -1, 6, 1.5, NaN, Infinity]) {
    rejects({ current: [current('hit', rank)] }, /已有.*档位.*整数/);
    rejects({ targets: [target('hit', rank)] }, /目标.*档位.*整数/);
  }
  const tooMany = ['atk', 'crit', 'speed', 'hit'];
  rejects({ current: tooMany.map(id => current(id)) }, /已有.*超过槽位/);
  rejects({ targets: tooMany.map(id => target(id)) }, /目标.*超过槽位/);
});

test('按石头数累计首次完成，支持不同成本、含端点上限及超时', () => {
  /** @type {import('../web/solver.mjs').PolicyTransition[]} */
  const mixed = [
    { cost: 1, outcomes: [{ nextMask: 2, probability: 0.5 }, { nextMask: 1, probability: 0.5 }] },
    { cost: 2, outcomes: [{ nextMask: 2, probability: 1 }] },
  ];
  assert.deepEqual(computeQuantiles(mixed, 0, 2), { p50: 1, p90: 3, p95: 3, p99: 3 });
  assert.deepEqual(computeQuantiles(mixed, 0, 2, { maxStones: 2 }), { p50: 1, p90: null, p95: null, p99: null });
  assert.deepEqual(computeQuantiles(mixed, 0, 2, { timeoutMs: 0 }), { p50: null, p90: null, p95: null, p99: null });
  assert.deepEqual(computeQuantiles([], 2, 2, { maxStones: 0 }), { p50: 0, p90: 0, p95: 0, p99: 0 });
  const geometric = [{ cost: /** @type {const} */ (2), outcomes: [
    { nextMask: 0, probability: 0.5 }, { nextMask: 1, probability: 0.5 },
  ] }];
  assert.deepEqual(computeQuantiles(geometric, 0, 1), { p50: 2, p90: 8, p95: 10, p99: 14 });
  assert.deepEqual(computeQuantiles(geometric, 0, 1, { maxStones: 8 }), { p50: 2, p90: 8, p95: null, p99: null });
});

test('不同首发有不同的下一步，双词条共同触发和顺带锁定分开呈现', () => {
  const split = plan(4, [target('pdef'), target('crit_res'), target('hit'), target('dot')]);
  assert.match(split.tldrPath, /先出【物防】则同时洗【抗暴 \/ 持续伤害】/);
  assert.match(split.tldrPath, /先出【持续伤害】则同时洗【物防 \/ 抗暴】/);
  const joint = plan(3, [target('crit_res', 2), target('hp', 5), target('sum_crit', 2)]);
  const start = joint.stages[0];
  assert.deepEqual(start.autoLockIds, ['hp']);
  assert.deepEqual(start.ignoredIds, ['crit_res', 'sum_crit']);
  assert.deepEqual(start.synergyTriggers, [['crit_res', 'sum_crit']]);
  assert.deepEqual(start.bonusKeepIds, ['crit_res', 'sum_crit']);
  assert.match(joint.tldrPath, /【抗暴 \+ 召暴击】同轮达标/);
  assert.ok(start.branches.some(b => b.nextLockIds.join() === 'crit_res,sum_crit'));
});

test('5 槽 5 目标在本地时限内求解，逐状态对全部动作验证 Bellman 最优性及平局顺序', () => {
  const before = performance.now();
  const p = plan(5, fiveTargets);
  assert.ok(performance.now() - before < 5000, '5 槽求解超过 5 秒');
  const { bestLockMask, values, fullMask } = p.policy;
  assert.equal(fullMask, 31);
  assert.equal(values.length, 32);
  assert.equal(values[fullMask], 0);
  assert.equal(bestLockMask[fullMask], fullMask);
  assert.deepEqual(p.stages.filter(s => s.isStartStage).map(s => s.representativeMask), [0]);
  const rhs = Array.from({ length: fullMask }, (_, l) => {
    const dist = exactHits(5, p.targets.map(t => t.hitProb), l);
    return dist.reduce((sum, prob, b) => sum + prob * values[l | b], l === 0 ? 1 : 2);
  });
  for (let x = 0; x < fullMask; x++) {
    const feasible = rhs.map((_, l) => l).filter(l => (l & x) === l);
    const min = Math.min(...feasible.map(l => rhs[l]));
    close(values[x], min, 1e-9);
    const optimal = feasible.filter(l => rhs[l] - min <= 1e-10).sort((a, b) => bits(b) - bits(a) || a - b);
    assert.equal(bestLockMask[x], optimal[0]);
  }
});

test('保留四条与放开一条的成本相同时保留四条，省略比较基线', () => {
  const targets = [target('sum_atk', 13), target('speed', 2), target('crit_res', 1), target('hp', 9), target('sum_crit', 4)];
  const p = plan(5, targets, targets.slice(0, 4).map(t => current(t.id, t.minRank)));
  const cost = [11, 15].map(l => exactHits(5, p.targets.map(t => t.hitProb), l)
    .reduce((sum, prob, b) => sum + prob * p.policy.values[l | b], 2));
  close(cost[0], cost[1], 1e-10);
  assert.equal(p.initialAction.optimalInitialLockMask, 15);
  assert.equal(p.initialAction.shouldUnlock, false);
  assert.equal(p.initialAction.summary, '保留现有已达标词条，直接继续洗');
  assert.equal(p.keepAllBaseline, null);
});
