export const RULES_VERSION = '2026.2';
export const TOTAL_AFFIX_POOL = 25;
export const SLOT_OPTIONS = /** @type {const} */ ([3, 4, 5]);
export const COST_UNLOCKED = 1;
export const COST_LOCKED = 2;

export const AFFIX_GROUPS = /** @type {const} */ ([
  { id: 'offense', label: '输出类' },
  { id: 'defense', label: '生存类' },
  { id: 'utility', label: '功能类' },
  { id: 'summon', label: '召唤类' },
  { id: 'life', label: '生活技能' },
]);

/** @typedef {typeof AFFIX_GROUPS[number]['id']} AffixGroup */
/** @typedef {'%' | '' | 'tier'} AffixUnit */
/** @typedef {{rank: number, value: number | null, label: string, targetLabel: string}} AffixTier */
/**
 * @typedef {object} AffixDef
 * @property {string} id
 * @property {string} name
 * @property {AffixGroup} group
 * @property {string} groupLabel
 * @property {AffixUnit} unit
 * @property {number | null} minValue
 * @property {number | null} maxValue
 * @property {number} tierCount
 * @property {string} rangeText
 * @property {readonly AffixTier[]} tiers
 */

/**
 * @param {string} id
 * @param {string} name
 * @param {AffixGroup} group
 * @param {AffixUnit} unit
 * @param {readonly [number, number] | number} range Inclusive endpoints, or a count for unnamed tiers.
 * @returns {AffixDef}
 */
function defineAffix(id, name, group, unit, range) {
  const groupLabel = AFFIX_GROUPS.find(entry => entry.id === group)?.label;
  if (!groupLabel) throw new Error('未知词条分组：' + group);
  const minValue = typeof range === 'number' ? null : range[0];
  const maxValue = typeof range === 'number' ? null : range[1];
  const tierCount = typeof range === 'number' ? range : range[1] - range[0] + 1;
  const rangeText = minValue === null ? `共${tierCount}档`
    : `${minValue}${unit}–${maxValue}${unit}（${tierCount}档）`;
  const tiers = Array.from({ length: tierCount }, (_, index) => {
    const rank = index + 1;
    const value = minValue === null ? null : minValue + index;
    const display = value === null ? `第${rank}/${tierCount}档` : `${value}${unit}`;
    const label = rank === tierCount ? display + '（满值）' : display;
    let targetLabel;
    if (rank === tierCount) {
      targetLabel = value === null ? `满值（${display}）` : '满值 ' + display;
    } else if (rank === 1) {
      targetLabel = value === null ? `任意档位（${tierCount}档全接受）` : `任意数值（≥${display}）`;
    } else {
      targetLabel = value === null ? '至少' + display : '至少 ' + display;
    }
    return { rank, value, label, targetLabel };
  });
  return { id, name, group, groupLabel, unit, minValue, maxValue, tierCount, rangeText, tiers };
}

/** @type {readonly AffixDef[]} */
export const AFFIXES = [
  defineAffix('crit_dmg', '爆伤', 'offense', '%', [5, 30]),
  defineAffix('dot', '持续伤害', 'offense', '%', [5, 19]),
  defineAffix('atk', '攻击%', 'offense', '%', [3, 13]),
  defineAffix('atk_flat', '攻击', 'offense', '', [3, 13]),
  defineAffix('matk', '法伤%', 'offense', '%', [3, 13]),
  defineAffix('matk_flat', '魔法伤害', 'offense', '', [3, 13]),
  defineAffix('crit', '暴击', 'offense', '', [1, 5]),
  defineAffix('hit', '命中', 'offense', '', [1, 5]),
  defineAffix('pdef', '物防', 'defense', '%', [3, 13]),
  defineAffix('mdef', '魔防', 'defense', '%', [3, 13]),
  defineAffix('hp', '最大生命值%', 'defense', '%', [3, 13]),
  defineAffix('hp_flat', '最大生命值', 'defense', '', [30, 120]),
  defineAffix('heal', '治疗', 'defense', '%', [3, 13]),
  defineAffix('crit_res', '抗暴', 'defense', '', [4, 11]),
  defineAffix('dodge', '闪避', 'defense', '', [1, 5]),
  defineAffix('speed', '速度', 'utility', '', [1, 5]),
  defineAffix('sum_atk', '召攻', 'summon', '%', [5, 20]),
  defineAffix('sum_hp', '召生', 'summon', '%', [5, 20]),
  defineAffix('sum_crit', '召暴击', 'summon', 'tier', 6),
  defineAffix('sum_hit', '召命中', 'summon', 'tier', 6),
  defineAffix('map_speed', '大地图移动速度', 'life', '%', [10, 40]),
  defineAffix('bag_cap', '背包容量', 'life', '', [1, 2]),
  defineAffix('gold_bonus', '金币结算', 'life', '%', [5, 13]),
  defineAffix('stress_red', '压力减免', 'life', '%', [10, 25]),
  defineAffix('food_heal', '食物治疗效果', 'life', '%', [10, 100]),
];

const byId = new Map(AFFIXES.map(affix => [affix.id, affix]));

/** @param {string} id @returns {AffixDef | undefined} */
export function getAffixById(id) {
  return byId.get(id);
}

/** @param {AffixDef} affix @param {number} rank @returns {AffixTier | undefined} */
export function getTierByRank(affix, rank) {
  return affix.tiers[rank - 1];
}

/** @param {string} id @param {number} rank */
function displayTier(id, rank) {
  const affix = getAffixById(id);
  if (!affix) throw new Error('未知词条：' + id);
  const tier = getTierByRank(affix, rank);
  if (!tier) throw new Error(`${affix.name}的档位必须是 1 至 ${affix.tierCount} 的整数`);
  const text = tier.value === null ? `第${rank}/${affix.tierCount}档` : `${tier.value}${affix.unit}`;
  return { affix, text };
}

/** @param {string} id @param {number} rank @returns {string} */
export function formatCurrentAffix(id, rank) {
  const { affix, text } = displayTier(id, rank);
  return `${affix.name} ${text}`;
}

/** @param {string} id @param {number} minRank @returns {string} */
export function formatTargetAffix(id, minRank) {
  const { affix, text } = displayTier(id, minRank);
  if (minRank === affix.tierCount) return `满${affix.name}（${text}）`;
  if (minRank === 1) return '任意' + affix.name;
  return `${affix.name} ≥${text}`;
}

/** @param {number} lockCount @returns {1 | 2} */
export function getRollCost(lockCount) {
  return lockCount === 0 ? COST_UNLOCKED : COST_LOCKED;
}

export const RULES = {
  rulesVersion: RULES_VERSION,
  totalAffixPool: TOTAL_AFFIX_POOL,
  slotOptions: SLOT_OPTIONS,
  costUnlocked: COST_UNLOCKED,
  costLocked: COST_LOCKED,
  affixGroups: AFFIX_GROUPS,
  affixes: AFFIXES,
};
