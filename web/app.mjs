import {
  AFFIXES,
  AFFIX_GROUPS,
  formatCurrentAffix,
  getAffixById,
} from './rules.mjs';
import { solveEnchantPlan } from './solver.mjs';

/** @typedef {import('./solver.mjs').Slots} Slots */
/** @typedef {import('./solver.mjs').SolveResult} SolveResult */
/** @typedef {import('./solver.mjs').OptimalPlan} OptimalPlan */
/** @typedef {import('./solver.mjs').Stage} Stage */
/** @typedef {import('./solver.mjs').ResolvedTarget} ResolvedTarget */
/** @typedef {{ id: string, rank: number | null }} SlotDraft */
/** @typedef {{ side: 'current' | 'targets', row: number, field: 'affix' | 'rank' }} FocusTarget */

const MAX_SLOTS = 5;
const THEME_STORAGE_KEY = 'enchant-calc-theme';

/**
 * @typedef {object} UndoSnapshot
 * @property {Slots} prevSlots
 * @property {SlotDraft[]} prevCurrent
 * @property {SlotDraft[]} prevTargets
 * @property {string} summary
 */

/**
 * @typedef {object} AppState
 * @property {Slots} slots
 * @property {SlotDraft[]} current
 * @property {SlotDraft[]} targets
 * @property {UndoSnapshot | null} undoState
 */

/** @returns {SlotDraft[]} */
function emptyDrafts() {
  return Array.from({ length: MAX_SLOTS }, () => ({ id: '', rank: null }));
}

/** @param {SlotDraft[]} list @returns {SlotDraft[]} */
function cloneDrafts(list) {
  return list.map(item => ({ id: item.id, rank: item.rank }));
}

/** @type {AppState} */
const state = {
  slots: 4,
  current: emptyDrafts(),
  targets: emptyDrafts(),
  undoState: null,
};

/** @type {Record<string, { label: string, slots: Slots, current: Array<{id: string, rank: number}>, targets: Array<{id: string, rank: number}> }>} */
const PRESETS = {
  'from-zero': {
    label: '4词条从零洗满',
    slots: 4,
    current: [],
    targets: [
      { id: 'crit_dmg', rank: 26 },
      { id: 'atk', rank: 11 },
      { id: 'crit', rank: 5 },
      { id: 'hit', rank: 5 },
    ],
  },
  'unlock-all': {
    label: '已有双防抗暴补爆伤',
    slots: 4,
    current: [
      { id: 'pdef', rank: 11 },
      { id: 'mdef', rank: 11 },
      { id: 'crit_res', rank: 8 },
    ],
    targets: [
      { id: 'pdef', rank: 11 },
      { id: 'mdef', rank: 11 },
      { id: 'crit_res', rank: 8 },
      { id: 'crit_dmg', rank: 26 },
    ],
  },
  'unlock-one': {
    label: '已有物防抗暴命中补持续',
    slots: 4,
    current: [
      { id: 'pdef', rank: 11 },
      { id: 'crit_res', rank: 8 },
      { id: 'hit', rank: 5 },
    ],
    targets: [
      { id: 'pdef', rank: 11 },
      { id: 'crit_res', rank: 8 },
      { id: 'hit', rank: 5 },
      { id: 'dot', rank: 15 },
    ],
  },
};

const intFmt = new Intl.NumberFormat('zh-CN');
const oneDecFmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });

/** @param {number} value */
function fmtStones(value) {
  return oneDecFmt.format(Math.round(value * 10) / 10);
}

/** @param {number | null} value */
function fmtQuantile(value) {
  if (value === null) return '> 60,000';
  return intFmt.format(value);
}

/** @param {number} prob */
function fmtPercent(prob) {
  const pct = prob * 100;
  if (pct >= 10) return pct.toFixed(1) + '%';
  if (pct >= 0.01) return pct.toFixed(2) + '%';
  return '<0.01%';
}

/** @param {string} id @returns {HTMLElement} */
function mustEl(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error('缺少页面节点：#' + id);
  return el;
}

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElementTagNameMap[K]}
 */
function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/** @param {ResolvedTarget} target */
function formatShortTarget(target) {
  const affix = getAffixById(target.id);
  if (!affix) return target.name;
  const tier = affix.tiers[target.minRank - 1];
  if (!tier) return target.name;
  if (target.minRank === 1) return `${target.name}（任意）`;
  const valText = tier.value === null ? `第${tier.rank}/${affix.tierCount}档` : `${tier.value}${affix.unit}`;
  if (target.isMax) return `${target.name} ${valText}`;
  return `${target.name} ≥${valText}`;
}

/* ==================== 主题切换 ==================== */

/** @returns {'light' | 'dark'} */
function resolveEffectiveTheme() {
  const explicit = document.documentElement.getAttribute('data-theme');
  if (explicit === 'light' || explicit === 'dark') return explicit;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function syncThemeButton() {
  const effective = resolveEffectiveTheme();
  const icon = mustEl('theme-toggle-icon');
  const label = mustEl('theme-toggle-label');
  icon.textContent = effective === 'dark' ? '☾' : '☀';
  label.textContent = effective === 'dark' ? '深色' : '浅色';
}

function initTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') {
      document.documentElement.setAttribute('data-theme', saved);
    }
  } catch {
    // Ignore storage access errors in restricted environments.
  }
  syncThemeButton();

  mustEl('theme-toggle').addEventListener('click', () => {
    const next = resolveEffectiveTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors.
    }
    syncThemeButton();
  });

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (!document.documentElement.getAttribute('data-theme')) {
      syncThemeButton();
    }
  });
}

/* ==================== 输入采集与状态校验 ==================== */

/** @param {'current' | 'targets'} side */
function getActiveDrafts(side) {
  return state[side].slice(0, state.slots);
}

/** @returns {boolean} */
function hasAnyInput() {
  return getActiveDrafts('current').some(r => r.id) || getActiveDrafts('targets').some(r => r.id);
}

/** @param {SlotDraft[]} drafts */
function collectCompleteCurrent(drafts) {
  /** @type {Array<{ id: string, rank: number }>} */
  const out = [];
  for (const row of drafts) {
    if (row.id && row.rank !== null) out.push({ id: row.id, rank: row.rank });
  }
  return out;
}

/** @param {SlotDraft[]} drafts */
function collectCompleteTargets(drafts) {
  /** @type {Array<{ id: string, minRank: number }>} */
  const out = [];
  for (const row of drafts) {
    if (row.id && row.rank !== null) out.push({ id: row.id, minRank: row.rank });
  }
  return out;
}

/** @returns {Array<{ side: 'current' | 'targets', row: number, name: string }>} */
function findIncompleteRows() {
  /** @type {Array<{ side: 'current' | 'targets', row: number, name: string }>} */
  const missing = [];
  for (const side of /** @type {const} */ (['current', 'targets'])) {
    const active = getActiveDrafts(side);
    active.forEach((draft, idx) => {
      if (draft.id && draft.rank === null) {
        missing.push({ side, row: idx, name: getAffixById(draft.id)?.name ?? draft.id });
      }
    });
  }
  return missing;
}

/* ==================== 槽位切换、预设与撤销 ==================== */

/** @param {string} summary */
function saveUndo(summary) {
  state.undoState = {
    prevSlots: state.slots,
    prevCurrent: cloneDrafts(state.current),
    prevTargets: cloneDrafts(state.targets),
    summary,
  };
}

/** @param {Slots} nextSlots */
function setSlots(nextSlots) {
  if (nextSlots === state.slots) return;
  const prevSlots = state.slots;
  if (nextSlots < prevSlots) {
    const droppedCurrent = state.current.slice(nextSlots, prevSlots).filter(r => r.id);
    const droppedTargets = state.targets.slice(nextSlots, prevSlots).filter(r => r.id);
    if (droppedCurrent.length > 0 || droppedTargets.length > 0) {
      const parts = [];
      if (droppedCurrent.length > 0) {
        parts.push('已有：' + droppedCurrent.map(r => getAffixById(r.id)?.name ?? r.id).join('、'));
      }
      if (droppedTargets.length > 0) {
        parts.push('目标：' + droppedTargets.map(r => getAffixById(r.id)?.name ?? r.id).join('、'));
      }
      saveUndo(`已切换为 ${nextSlots} 词条，移除了超出槽位的输入（${parts.join('；')}）`);
      for (let i = nextSlots; i < MAX_SLOTS; i++) {
        state.current[i] = { id: '', rank: null };
        state.targets[i] = { id: '', rank: null };
      }
    } else {
      state.undoState = null;
    }
  } else {
    state.undoState = null;
  }
  state.slots = nextSlots;
  renderAll();
}

/** @param {string} presetKey */
function applyPreset(presetKey) {
  const preset = PRESETS[presetKey];
  if (!preset) return;
  if (hasAnyInput()) {
    saveUndo(`已载入示例「${preset.label}」`);
  } else {
    state.undoState = null;
  }
  state.slots = preset.slots;
  state.current = emptyDrafts();
  state.targets = emptyDrafts();
  preset.current.forEach((item, idx) => {
    state.current[idx] = { id: item.id, rank: item.rank };
  });
  preset.targets.forEach((item, idx) => {
    state.targets[idx] = { id: item.id, rank: item.rank };
  });
  renderAll();
}

/** @param {'current' | 'targets'} side */
function clearSide(side) {
  const hasFilled = getActiveDrafts(side).some(r => r.id);
  if (!hasFilled) return;
  saveUndo(side === 'current' ? '已清空已有词条' : '已清空目标词条');
  state[side] = emptyDrafts();
  renderAll();
}

/* ==================== 渲染槽位输入行 ==================== */

/**
 * @param {'current' | 'targets'} side
 * @param {number} rowIndex
 * @param {Set<string>} usedIds
 * @param {Map<string, number>} targetMinMap
 * @param {Set<string>} recommendedUnlockIds
 */
function buildSlotRow(side, rowIndex, usedIds, targetMinMap, recommendedUnlockIds) {
  const draft = state[side][rowIndex];
  const isTarget = side === 'targets';

  const wrap = h('div', 'slot-row-wrap');
  const rowEl = h('div', 'slot-row');

  const idxBadge = h('span', 'slot-index', String(rowIndex + 1));

  // Affix select
  const affixSelect = h('select', 'slot-select' + (draft.id ? '' : ' is-empty'));
  affixSelect.setAttribute('aria-label', `${isTarget ? '目标' : '已有'}词条第 ${rowIndex + 1} 栏`);
  affixSelect.dataset.side = side;
  affixSelect.dataset.row = String(rowIndex);
  affixSelect.dataset.field = 'affix';

  const placeholderOpt = h('option', '', isTarget ? '留空（不设目标）' : '留空 / 无关词条');
  placeholderOpt.value = '';
  affixSelect.appendChild(placeholderOpt);

  for (const group of AFFIX_GROUPS) {
    const optgroup = document.createElement('optgroup');
    optgroup.label = group.label;
    for (const affix of AFFIXES) {
      if (affix.group !== group.id) continue;
      const opt = document.createElement('option');
      opt.value = affix.id;
      const takenElsewhere = usedIds.has(affix.id) && draft.id !== affix.id;
      opt.disabled = takenElsewhere;
      opt.textContent = takenElsewhere ? `${affix.name}（已选）` : affix.name;
      if (draft.id === affix.id) opt.selected = true;
      optgroup.appendChild(opt);
    }
    affixSelect.appendChild(optgroup);
  }

  // Value/tier select
  const affix = draft.id ? getAffixById(draft.id) : undefined;
  const valSelect = h(
    'select',
    'slot-select' + (!draft.id || draft.rank === null ? ' is-empty' : '') + (draft.id && draft.rank === null ? ' is-invalid' : ''),
  );
  valSelect.setAttribute('aria-label', `${isTarget ? '目标最低要求' : '已有当前数值'}第 ${rowIndex + 1} 栏`);
  valSelect.dataset.side = side;
  valSelect.dataset.row = String(rowIndex);
  valSelect.dataset.field = 'rank';
  valSelect.disabled = !affix;

  if (!affix) {
    const emptyVal = h('option', '', isTarget ? '最低要求' : '当前数值');
    emptyVal.value = '';
    valSelect.appendChild(emptyVal);
  } else {
    const chooseOpt = h('option', '', isTarget ? '选择最低要求' : '选择装备上的数值');
    chooseOpt.value = '';
    valSelect.appendChild(chooseOpt);
    for (let i = affix.tiers.length - 1; i >= 0; i--) {
      const tier = affix.tiers[i];
      const opt = document.createElement('option');
      opt.value = String(tier.rank);
      opt.textContent = isTarget ? tier.targetLabel : tier.label;
      if (draft.rank === tier.rank) opt.selected = true;
      valSelect.appendChild(opt);
    }
  }

  // Clear button
  const clearBtn = h('button', 'slot-clear', '×');
  clearBtn.type = 'button';
  clearBtn.disabled = !draft.id;
  clearBtn.title = '清空该栏';
  clearBtn.setAttribute('aria-label', `清空${isTarget ? '目标' : '已有'}词条第 ${rowIndex + 1} 栏`);

  affixSelect.addEventListener('change', () => {
    state.undoState = null;
    const nextId = affixSelect.value;
    if (!nextId) {
      state[side][rowIndex] = { id: '', rank: null };
      renderAll({ side, row: rowIndex, field: 'affix' });
    } else {
      const nextAffix = getAffixById(nextId);
      // 已有词条不替玩家猜测满值，避免低数值被误算成已达标；目标词条默认满值并在下拉清晰标出
      const defaultRank = isTarget && nextAffix ? nextAffix.tierCount : null;
      state[side][rowIndex] = { id: nextId, rank: defaultRank };
      renderAll({ side, row: rowIndex, field: isTarget ? 'affix' : 'rank' });
    }
  });

  valSelect.addEventListener('change', () => {
    state.undoState = null;
    const raw = valSelect.value;
    state[side][rowIndex].rank = raw ? Number(raw) : null;
    renderAll({ side, row: rowIndex, field: 'rank' });
  });

  clearBtn.addEventListener('click', () => {
    state.undoState = null;
    state[side][rowIndex] = { id: '', rank: null };
    renderAll({ side, row: rowIndex, field: 'affix' });
  });

  rowEl.append(idxBadge, affixSelect, valSelect, clearBtn);
  wrap.appendChild(rowEl);

  // Inline row status hint
  if (draft.id && draft.rank === null) {
    wrap.appendChild(
      h('div', 'slot-status is-error', isTarget ? '请选择该目标的最低要求' : '请选择装备上当前的数值'),
    );
  } else if (!isTarget && draft.id && draft.rank !== null && targetMinMap.size > 0) {
    const reqRank = targetMinMap.get(draft.id);
    if (reqRank !== undefined) {
      if (draft.rank >= reqRank) {
        if (recommendedUnlockIds.has(draft.id)) {
          wrap.appendChild(h('div', 'slot-status is-warn', '数值已达标 · 建议起手放开重洗'));
        } else {
          wrap.appendChild(h('div', 'slot-status is-ok', '✓ 已达标 · 建议保留锁定'));
        }
      } else {
        const reqAffix = getAffixById(draft.id);
        const reqTier = reqAffix?.tiers[reqRank - 1];
        wrap.appendChild(
          h('div', 'slot-status is-warn', `未达标（目标：${reqTier?.targetLabel ?? ''}），不锁直接重洗`),
        );
      }
    } else {
      wrap.appendChild(h('div', 'slot-status is-muted', '不在目标内，本轮不锁'));
    }
  }

  return wrap;
}

/**
 * @param {Set<string>} recommendedUnlockIds
 */
function renderInputPanels(recommendedUnlockIds) {
  // Slot segmented buttons
  const buttons = mustEl('slots-selector').querySelectorAll('button[data-slots]');
  buttons.forEach(btn => {
    const val = Number(btn.getAttribute('data-slots'));
    const active = val === state.slots;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', String(active));
  });

  // Undo banner
  const noticeEl = mustEl('undo-notice');
  if (state.undoState) {
    mustEl('undo-notice-text').textContent = state.undoState.summary;
    noticeEl.hidden = false;
  } else {
    noticeEl.hidden = true;
  }

  const activeCurrent = getActiveDrafts('current');
  const activeTargets = getActiveDrafts('targets');
  const usedCurrent = new Set(activeCurrent.filter(r => r.id).map(r => r.id));
  const usedTargets = new Set(activeTargets.filter(r => r.id).map(r => r.id));

  /** @type {Map<string, number>} */
  const targetMinMap = new Map();
  for (const row of activeTargets) {
    if (row.id && row.rank !== null) targetMinMap.set(row.id, row.rank);
  }

  const currentContainer = mustEl('current-rows');
  currentContainer.replaceChildren();
  for (let i = 0; i < state.slots; i++) {
    currentContainer.appendChild(buildSlotRow('current', i, usedCurrent, targetMinMap, recommendedUnlockIds));
  }

  const targetContainer = mustEl('target-rows');
  targetContainer.replaceChildren();
  for (let i = 0; i < state.slots; i++) {
    targetContainer.appendChild(buildSlotRow('targets', i, usedTargets, targetMinMap, recommendedUnlockIds));
  }
}

/* ==================== 阶段语义整理（精确处理对称合并与同轮搭配） ==================== */

/**
 * 为对称合并后的阶段生成清晰的“本轮勾选自动锁定”标签与对称分组信息。
 * @param {Stage} stage
 * @param {OptimalPlan} plan
 * @returns {{ lockLabels: string[], skipLabels: string[], variableNameMap: Map<string, string> }}
 */
function describeStageTargets(stage, plan) {
  const { targets, policy } = plan;
  const targetById = new Map(targets.map(t => [t.id, t]));
  /** @type {Map<string, string>} */
  const variableNameMap = new Map();

  if (stage.equivalentMasks.length <= 1) {
    return {
      lockLabels: stage.autoLockIds.map(id => {
        const t = targetById.get(id);
        return t ? formatShortTarget(t) : id;
      }),
      skipLabels: stage.ignoredIds.map(id => {
        const t = targetById.get(id);
        return t ? formatShortTarget(t) : id;
      }),
      variableNameMap,
    };
  }

  /** @param {number} mask */
  const autoMaskFor = mask => {
    let bits = 0;
    for (let bit = 1; bit <= policy.fullMask; bit <<= 1) {
      if (!(mask & bit) && policy.bestLockMask[mask | bit] !== mask) bits |= bit;
    }
    return bits;
  };

  const autoMasks = stage.equivalentMasks.map(autoMaskFor);
  const ignoredMasks = stage.equivalentMasks.map((m, idx) => policy.fullMask ^ m ^ autoMasks[idx]);

  const commonAuto = autoMasks.reduce((a, b) => a & b);
  const unionAuto = autoMasks.reduce((a, b) => a | b);
  const variableAuto = unionAuto ^ commonAuto;

  const commonSkip = ignoredMasks.reduce((a, b) => a & b);
  const unionSkip = ignoredMasks.reduce((a, b) => a | b);
  const variableSkip = unionSkip ^ commonSkip;

  /** @param {number} mask */
  const maskTargets = mask => targets.filter(t => mask & (1 << t.index));

  const lockLabels = maskTargets(commonAuto).map(formatShortTarget);
  if (variableAuto !== 0) {
    const varTargets = maskTargets(variableAuto);
    const label = `未出的 ${varTargets.map(formatShortTarget).join(' / ')}`;
    lockLabels.push(label);
    const shortVar = `未出的 ${varTargets.map(t => t.name).join('/')}`;
    for (const vt of varTargets) {
      if (!(stage.representativeMask & (1 << vt.index))) {
        variableNameMap.set(vt.name, shortVar);
      }
    }
  }

  const skipLabels = maskTargets(commonSkip).map(formatShortTarget);
  if (variableSkip !== 0) {
    const varTargets = maskTargets(variableSkip);
    skipLabels.push(`未出的 ${varTargets.map(formatShortTarget).join(' / ')}`);
  }

  return { lockLabels, skipLabels, variableNameMap };
}

/**
 * 精确列出哪些“单出不锁”的词条在和哪几个“勾选目标”同轮齐出时可以顺带锁住，避免笼统表述导致多锁。
 * @param {Stage} stage
 * @param {OptimalPlan} plan
 * @returns {string[]}
 */
function describeBonusRules(stage, plan) {
  if (stage.bonusKeepIds.length === 0 || stage.autoLockIds.length === 0) return [];
  const { targets, policy } = plan;
  const targetById = new Map(targets.map(t => [t.id, t]));
  const lock = stage.representativeMask;
  /** @type {Map<string, { bonusNames: string[], matched: string[], unmatched: string[] }>} */
  const grouped = new Map();

  for (const bonusId of stage.bonusKeepIds) {
    const bonusTarget = targetById.get(bonusId);
    if (!bonusTarget) continue;
    const bonusBit = 1 << bonusTarget.index;
    const matched = [];
    const unmatched = [];
    for (const autoId of stage.autoLockIds) {
      const autoTarget = targetById.get(autoId);
      if (!autoTarget) continue;
      const autoBit = 1 << autoTarget.index;
      const pair = autoBit | bonusBit;
      if ((policy.bestLockMask[lock | pair] & pair) === pair) {
        matched.push(autoTarget.name);
      } else {
        unmatched.push(autoTarget.name);
      }
    }
    if (matched.length === 0) continue;
    const key = matched.join(',') + '|' + unmatched.join(',');
    const entry = grouped.get(key) ?? { bonusNames: [], matched, unmatched };
    entry.bonusNames.push(bonusTarget.name);
    grouped.set(key, entry);
  }

  const lines = [];
  for (const { bonusNames, matched, unmatched } of grouped.values()) {
    const bonusLabel = '【' + bonusNames.join('、') + '】';
    if (unmatched.length === 0) {
      lines.push(`${bonusLabel}若与【${matched.join(' / ')}】同轮达标，可顺带一起锁住`);
    } else {
      lines.push(
        `${bonusLabel}与【${matched.join(' / ')}】同轮达标时两条都锁；仅与【${unmatched.join(' / ')}】同出时仍不锁${bonusLabel}`,
      );
    }
  }
  return lines;
}

/**
 * 替换对称合并阶段分支文案中的代表词条名，避免已锁魔防的玩家看到“等魔防达标”。
 * @param {string} text
 * @param {Map<string, string>} variableNameMap
 */
function rewriteSymmetricText(text, variableNameMap) {
  let out = text;
  for (const [from, to] of variableNameMap) {
    out = out.replaceAll(`【${from}】`, `【${to}】`);
    out = out.replaceAll(`【${from} + `, `【${to} + `);
    out = out.replaceAll(` + ${from}】`, ` + ${to}】`);
  }
  return out;
}

/**
 * 为每个阶段分配人类可读的编号标签
 * @param {Stage[]} stages
 * @returns {Map<string, string>}
 */
function buildStageLabels(stages) {
  /** @type {Map<number, Stage[]>} */
  const byLocks = new Map();
  for (const s of stages) {
    const arr = byLocks.get(s.lockCount) ?? [];
    arr.push(s);
    byLocks.set(s.lockCount, arr);
  }
  const sortedLockCounts = Array.from(byLocks.keys()).sort((a, b) => a - b);
  /** @type {Map<string, string>} */
  const labels = new Map();
  const branchLetters = 'ABCDEFGH';
  sortedLockCounts.forEach((lc, stepIdx) => {
    const group = byLocks.get(lc) ?? [];
    group.forEach((stage, subIdx) => {
      const base = `第 ${stepIdx + 1} 步`;
      labels.set(stage.key, group.length > 1 ? `${base} · 情况 ${branchLetters[subIdx] ?? subIdx + 1}` : base);
    });
  });
  return labels;
}

/* ==================== 渲染计算结果 ==================== */

/** @param {string} label @param {string} value @param {string} [unit] @param {boolean} [isPrimary] */
function buildStatTile(label, value, unit = '颗', isPrimary = false) {
  const tile = h('div', 'stat-tile' + (isPrimary ? ' is-primary' : ''));
  tile.appendChild(h('div', 'stat-label', label));
  const valEl = h('div', 'stat-value num', value);
  if (unit) valEl.appendChild(h('span', 'stat-unit', unit));
  tile.appendChild(valEl);
  return tile;
}

/** @param {OptimalPlan} plan */
function renderSolvedPlan(plan) {
  const frag = document.createDocumentFragment();
  const nameById = new Map(plan.targets.map(t => [t.id, t.name]));

  // 1. Summary Card
  const summaryCard = h('div', 'card summary-card');

  const tldrBox = h('div', 'tldr-box');
  tldrBox.appendChild(h('div', 'tldr-label', '平均最省重铸石洗法'));
  tldrBox.appendChild(h('p', 'tldr-text', plan.tldrPath));
  summaryCard.appendChild(tldrBox);

  // Initial action / unlock comparison callout FIRST (before stat boxes so mobile sees action immediately!)
  if (plan.initialAction.shouldUnlock && plan.keepAllBaseline) {
    const callout = h('div', 'callout is-unlock');
    const title = h('div', 'callout-title', '本轮起手操作：' + plan.initialAction.summary);
    const badge = h(
      'span',
      'save-badge num',
      `平均省 ${fmtStones(plan.keepAllBaseline.savedStones)} 颗（省 ${plan.keepAllBaseline.savedPercent.toFixed(1)}%）`,
    );
    title.appendChild(badge);
    const sub = h(
      'div',
      'callout-sub num',
      `如果保留现有全部已达标词条直接硬洗，平均需要 ${fmtStones(plan.keepAllBaseline.expectedStones)} 颗（90% 概率洗齐需 ${fmtQuantile(plan.keepAllBaseline.quantiles.p90)} 颗）；按推荐放开后明显更省。`,
    );
    callout.append(title, sub);
    summaryCard.appendChild(callout);
  } else if (plan.currentSummary.satisfied.length > 0) {
    const callout = h('div', 'callout is-keep');
    callout.appendChild(h('div', 'callout-title', '本轮起手操作：' + plan.initialAction.summary));
    callout.appendChild(
      h(
        'div',
        'callout-sub',
        `已达标的【${plan.currentSummary.satisfied.map(item => item.name).join('、')}】直接锁住继续洗就是平均最省的方案，无需解锁重来。`,
      ),
    );
    summaryCard.appendChild(callout);
  }

  // Below-target warning if any
  if (plan.currentSummary.belowTarget.length > 0) {
    const callout = h('div', 'callout is-info');
    const details = plan.currentSummary.belowTarget
      .map(item => `${item.currentText}（低于目标：${item.targetText}）`)
      .join('、');
    callout.appendChild(h('div', 'callout-sub', `提示：已有词条 ${details} 尚未达标，不要锁定，直接跟着重洗即可。`));
    summaryCard.appendChild(callout);
  }

  // Stats strip with honest probability wording
  const stats = h('div', 'stats-grid');
  stats.appendChild(buildStatTile('平均预计消耗', fmtStones(plan.expectedStones), '颗', true));
  stats.appendChild(buildStatTile('50% 概率不超过', fmtQuantile(plan.quantiles.p50)));
  stats.appendChild(buildStatTile('90% 概率洗齐', fmtQuantile(plan.quantiles.p90)));
  stats.appendChild(buildStatTile('95% 概率洗齐', fmtQuantile(plan.quantiles.p95)));
  stats.appendChild(buildStatTile('99% 概率洗齐', fmtQuantile(plan.quantiles.p99)));
  summaryCard.appendChild(stats);

  frag.appendChild(summaryCard);

  // 2. Step-by-step Stages Card
  const stagesCard = h('div', 'card stages-card');
  const stagesHeader = h('div', 'card-header');
  const headerText = h('div');
  headerText.appendChild(h('h2', 'card-title', '分步自动锁定指引'));
  headerText.appendChild(
    h('p', 'card-hint', '洗练时按当前已锁情况勾选对应的自动锁定目标；数值达标并锁住后，再对照下方下一阶段继续'),
  );
  stagesHeader.appendChild(headerText);
  stagesCard.appendChild(stagesHeader);

  const stageLabels = buildStageLabels(plan.stages);
  const stageByKey = new Map(plan.stages.map(s => [s.key, s]));
  const stageList = h('div', 'stage-list');

  for (const stage of plan.stages) {
    const item = h('div', 'stage-item' + (stage.isStartStage ? ' is-start' : ''));

    // Top row
    const top = h('div', 'stage-top');
    const left = h('div', 'stage-head-left');
    const labelText = (stageLabels.get(stage.key) ?? '') + (stage.isStartStage ? '（当前起点）' : '');
    left.appendChild(h('span', 'stage-step-badge', labelText));
    left.appendChild(h('span', 'stage-locked-text', stage.lockedDisplay));

    const costPill = h('span', 'stage-cost-pill num', `每次 ${stage.costPerRoll} 颗`);
    top.append(left, costPill);
    item.appendChild(top);

    // Body
    const body = h('div', 'stage-body');
    const { lockLabels, skipLabels, variableNameMap } = describeStageTargets(stage, plan);

    if (lockLabels.length > 0) {
      const autoRow = h('div', 'stage-row');
      autoRow.appendChild(h('span', 'stage-row-label', '本轮自动锁定勾选：'));
      const pills = h('span', 'pill-list');
      for (const lbl of lockLabels) {
        pills.appendChild(h('span', 'pill pill-lock', lbl));
      }
      autoRow.appendChild(pills);
      if (lockLabels.length > 1) {
        autoRow.appendChild(h('span', 'stage-row-label', '（哪条先达标就锁哪条）'));
      }
      body.appendChild(autoRow);
    }

    if (skipLabels.length > 0) {
      const skipRow = h('div', 'stage-row');
      skipRow.appendChild(h('span', 'stage-row-label', '单独出先不锁：'));
      const pills = h('span', 'pill-list');
      for (const lbl of skipLabels) {
        pills.appendChild(h('span', 'pill pill-skip', lbl));
      }
      skipRow.appendChild(pills);
      body.appendChild(skipRow);
    }

    const bonusRules = describeBonusRules(stage, plan);
    if (bonusRules.length > 0) {
      const bonusRow = h('div', 'stage-row');
      bonusRow.appendChild(h('span', 'stage-row-label', '同轮顺手保留：'));
      bonusRow.appendChild(h('span', '', bonusRules.join('；')));
      body.appendChild(bonusRow);
    }

    if (stage.synergyTriggers.length > 0) {
      const synRow = h('div', 'stage-row');
      synRow.appendChild(h('span', 'stage-row-label', '组合同出保留：'));
      const synText = stage.synergyTriggers
        .map(combo => '【' + combo.map(id => nameById.get(id) ?? id).join(' + ') + '】')
        .join('或');
      synRow.appendChild(h('span', '', `同轮同时达标 ${synText} 时直接停手锁住`));
      body.appendChild(synRow);
    }

    // Meaningful branches
    const significantBranches = stage.branches.filter(b => b.branchProb >= 0.01 || b.unlockedIds.length > 0);
    if (significantBranches.length > 1 || significantBranches.some(b => b.unlockedIds.length > 0)) {
      const branchBox = h('div', 'stage-branches');
      for (const br of significantBranches) {
        const nextStage = br.nextStageKey ? stageByKey.get(br.nextStageKey) : undefined;
        const dest = br.completesGoal
          ? '全部目标达标，洗练完成'
          : `接着看「${stageLabels.get(br.nextStageKey ?? '') ?? '下一步'} · ${nextStage?.lockedDisplay ?? ''}」`;
        const unlockNote = br.unlockedIds.length > 0
          ? `（同时放开【${br.unlockedIds.map(id => nameById.get(id) ?? id).join('、')}】）`
          : '';
        const cleanTrigger = rewriteSymmetricText(br.triggerText, variableNameMap);
        branchBox.appendChild(
          h('div', 'num', `· ${cleanTrigger}（占本步推进 ${fmtPercent(br.branchProb)}）→ ${dest}${unlockNote}`),
        );
      }
      body.appendChild(branchBox);
    }

    // Quiet metadata row
    const meta = h('div', 'stage-meta num');
    meta.appendChild(h('span', '', `本阶段平均消耗约 ${fmtStones(stage.expectedStageStones)} 颗`));
    meta.appendChild(h('span', '', `单次推进概率 ${fmtPercent(stage.triggerProbPerRoll)}`));
    if (!stage.isStartStage) {
      meta.appendChild(h('span', '', `从此阶段到完工平均还需 ${fmtStones(stage.expectedRemainingStones)} 颗`));
    }
    body.appendChild(meta);

    item.appendChild(body);
    stageList.appendChild(item);
  }

  stagesCard.appendChild(stageList);
  frag.appendChild(stagesCard);
  return frag;
}

/**
 * @returns {{ result: SolveResult | null, missing: ReturnType<typeof findIncompleteRows>, error: unknown }}
 */
function evaluateCurrentState() {
  const missing = findIncompleteRows();
  if (missing.length > 0) {
    return { result: null, missing, error: null };
  }
  const current = collectCompleteCurrent(getActiveDrafts('current'));
  const targets = collectCompleteTargets(getActiveDrafts('targets'));
  try {
    const result = solveEnchantPlan({ slots: state.slots, current, targets });
    return { result, missing: [], error: null };
  } catch (error) {
    return { result: null, missing: [], error };
  }
}

/** @param {ReturnType<typeof evaluateCurrentState>} evaluation */
function renderResult(evaluation) {
  const container = mustEl('result-section');
  const srStatus = mustEl('sr-status');
  container.replaceChildren();

  if (evaluation.missing.length > 0) {
    const box = h('div', 'empty-state');
    box.appendChild(h('strong', '', '还有词条未选数值'));
    const desc = evaluation.missing
      .map(m => `${m.side === 'current' ? '已有词条' : '目标词条'}第 ${m.row + 1} 栏「${m.name}」`)
      .join('、');
    box.appendChild(h('span', '', `请先为 ${desc} 选好数值，或点击该行右侧 × 清空`));
    container.appendChild(box);
    srStatus.textContent = `请先补全 ${desc} 的数值`;
    return;
  }

  if (evaluation.error) {
    const box = h('div', 'empty-state');
    const msg = evaluation.error instanceof Error ? evaluation.error.message : String(evaluation.error);
    const isInternal = msg.includes('方程组');
    box.appendChild(h('strong', '', isInternal ? '暂时算不出这组配置' : '输入有误'));
    box.appendChild(
      h('span', '', isInternal ? '这组配置暂时算不出方案，已保留你的输入，请调整后重试。' : msg),
    );
    container.appendChild(box);
    srStatus.textContent = isInternal ? '这组配置暂时算不出方案' : msg;
    return;
  }

  const result = evaluation.result;
  if (!result || result.status === 'empty_targets') {
    const box = h('div', 'empty-state');
    box.appendChild(h('strong', '', '选 1 条以上目标词条，即可算出最省洗法'));
    box.appendChild(h('span', '', '也可以点上方「载入示例」，直接查看常见洗法与省石头对比'));
    container.appendChild(box);
    srStatus.textContent = '请选择至少一条目标词条';
    return;
  }

  if (result.status === 'already_done') {
    const banner = h('div', 'done-banner');
    banner.appendChild(
      h('p', 'done-banner-title', `你选的 ${result.targets.length} 项目标已全部达标，可以直接停手（还需 0 颗）`),
    );
    const list = result.currentSummary.satisfied.map(item => formatCurrentAffix(item.id, item.currentRank)).join('、');
    banner.appendChild(h('p', 'done-banner-sub', `已达标：${list}`));
    container.appendChild(banner);
    srStatus.textContent = `已选的 ${result.targets.length} 项目标全部达标，无需再洗`;
    return;
  }

  container.appendChild(renderSolvedPlan(result));
  srStatus.textContent = `方案已更新，平均预计消耗 ${fmtStones(result.expectedStones)} 颗重铸石`;
}

/** @param {FocusTarget} [focusTarget] */
function restoreFocus(focusTarget) {
  if (!focusTarget) return;
  const selector = `select[data-side="${focusTarget.side}"][data-row="${focusTarget.row}"][data-field="${focusTarget.field}"]`;
  const el = document.querySelector(selector);
  if (el instanceof HTMLElement && !el.hasAttribute('disabled')) {
    el.focus();
  }
}

/** @param {FocusTarget} [focusTarget] */
function renderAll(focusTarget) {
  const evaluation = evaluateCurrentState();
  const unlockIds = new Set(
    evaluation.result && evaluation.result.status === 'ok'
      ? evaluation.result.initialAction.unlockIds
      : [],
  );
  renderInputPanels(unlockIds);
  renderResult(evaluation);
  restoreFocus(focusTarget);
}

/* ==================== 事件绑定与初始化 ==================== */

function initEvents() {
  mustEl('slots-selector').addEventListener('click', event => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const btn = target.closest('button[data-slots]');
    if (!btn) return;
    const raw = Number(btn.getAttribute('data-slots'));
    if (raw === 3 || raw === 4 || raw === 5) setSlots(raw);
  });

  document.querySelectorAll('button[data-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-preset');
      if (key) applyPreset(key);
    });
  });

  mustEl('undo-btn').addEventListener('click', () => {
    if (!state.undoState) return;
    const snap = state.undoState;
    state.slots = snap.prevSlots;
    state.current = cloneDrafts(snap.prevCurrent);
    state.targets = cloneDrafts(snap.prevTargets);
    state.undoState = null;
    renderAll();
  });

  mustEl('clear-current-btn').addEventListener('click', () => clearSide('current'));
  mustEl('clear-target-btn').addEventListener('click', () => clearSide('targets'));
}

initTheme();
initEvents();
renderAll();
