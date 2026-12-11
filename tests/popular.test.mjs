import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPopularRecord, canonicalizeAndSolve, formatCompactSummary } from '../web/popular.mjs';
import { buildDefaultPopularRecords } from '../web/default-popular.mjs';
import { RULES_VERSION } from '../web/rules.mjs';
import { PopularStore, createCalculatorServer } from '../server.mjs';

test('规范键与极简摘要对已有词条和目标词条的输入顺序无关', () => {
  const a = buildPopularRecord({
    slots: 4,
    current: [
      { id: 'pdef', rank: 11 },
      { id: 'crit_res', rank: 8 },
      { id: 'hit', rank: 5 },
    ],
    targets: [
      { id: 'dot', minRank: 15 },
      { id: 'pdef', minRank: 11 },
      { id: 'crit_res', minRank: 8 },
      { id: 'hit', minRank: 5 },
    ],
  });
  const b = buildPopularRecord({
    slots: 4,
    current: [
      { id: 'hit', rank: 5 },
      { id: 'pdef', rank: 11 },
      { id: 'crit_res', rank: 8 },
    ],
    targets: [
      { id: 'hit', minRank: 5 },
      { id: 'crit_res', minRank: 8 },
      { id: 'pdef', minRank: 11 },
      { id: 'dot', minRank: 15 },
    ],
  });

  assert.ok(a && b);
  assert.equal(a.record.key, b.record.key);
  assert.equal(a.record.summary, b.record.summary);
  assert.equal(
    a.record.summary,
    '4词条｜物防13抗暴11命中5→持续19物防13抗暴11命中5：锁物防抗暴，先洗持续再命中',
  );
});

test('槽位数、档位、目标门槛或无关词条不同时产生不同的规范键', () => {
  const base = buildPopularRecord({
    slots: 4,
    current: [{ id: 'pdef', rank: 11 }],
    targets: [{ id: 'pdef', minRank: 11 }, { id: 'crit_dmg', minRank: 26 }],
  });
  const diffSlots = buildPopularRecord({
    slots: 5,
    current: [{ id: 'pdef', rank: 11 }],
    targets: [{ id: 'pdef', minRank: 11 }, { id: 'crit_dmg', minRank: 26 }],
  });
  const diffRank = buildPopularRecord({
    slots: 4,
    current: [{ id: 'pdef', rank: 10 }],
    targets: [{ id: 'pdef', minRank: 11 }, { id: 'crit_dmg', minRank: 26 }],
  });
  const diffTarget = buildPopularRecord({
    slots: 4,
    current: [{ id: 'pdef', rank: 11 }],
    targets: [{ id: 'pdef', minRank: 11 }, { id: 'crit_dmg', minRank: 21 }],
  });
  const withUnrelated = buildPopularRecord({
    slots: 4,
    current: [{ id: 'pdef', rank: 11 }, { id: 'speed', rank: 5 }],
    targets: [{ id: 'pdef', minRank: 11 }, { id: 'crit_dmg', minRank: 26 }],
  });

  assert.ok(base && diffSlots && diffRank && diffTarget && withUnrelated);
  const keys = new Set([
    base.record.key,
    diffSlots.record.key,
    diffRank.record.key,
    diffTarget.record.key,
    withUnrelated.record.key,
  ]);
  assert.equal(keys.size, 5);
});

test('极简摘要正确覆盖全解锁、从零洗满、非满值/无数值档位与已达标', () => {
  const unlockAll = buildPopularRecord({
    slots: 4,
    current: [
      { id: 'pdef', rank: 11 },
      { id: 'mdef', rank: 11 },
      { id: 'crit_res', rank: 8 },
    ],
    targets: [
      { id: 'pdef', minRank: 11 },
      { id: 'mdef', minRank: 11 },
      { id: 'crit_res', minRank: 8 },
      { id: 'crit_dmg', minRank: 26 },
    ],
  });
  assert.equal(
    unlockAll?.record.summary,
    '4词条｜物防13魔防13抗暴11→爆伤30物防13魔防13抗暴11：全解锁，先洗爆伤再补物防/魔防/抗暴',
  );

  const fromZero = buildPopularRecord({
    slots: 4,
    current: [],
    targets: [
      { id: 'crit_dmg', minRank: 26 },
      { id: 'atk', minRank: 11 },
      { id: 'crit', minRank: 5 },
      { id: 'hit', minRank: 5 },
    ],
  });
  assert.equal(
    fromZero?.record.summary,
    '4词条｜从零→爆伤30攻击%13暴击5命中5：先洗爆伤，再攻击%，最后暴击/命中',
  );

  const nonMax = canonicalizeAndSolve({
    slots: 3,
    current: [{ id: 'sum_hit', rank: 4 }],
    targets: [{ id: 'crit_dmg', minRank: 21 }, { id: 'speed', minRank: 1 }, { id: 'sum_crit', minRank: 6 }],
  });
  const nonMaxSummary = formatCompactSummary(nonMax.canonical, nonMax.result);
  assert.match(nonMaxSummary, /^3词条｜召命中4档→/);
  assert.match(nonMaxSummary, /爆伤≥25/);
  assert.match(nonMaxSummary, /速度任意/);
  assert.match(nonMaxSummary, /召暴击满/);

  const done = buildPopularRecord({
    slots: 3,
    current: [{ id: 'crit_dmg', rank: 26 }],
    targets: [{ id: 'crit_dmg', minRank: 26 }],
  });
  assert.equal(done?.record.summary, '3词条｜爆伤30→爆伤30：已全部达标，无需再洗');
  assert.equal(done?.record.expectedStones, 0);

  const lifeAndFlat = buildPopularRecord({
    slots: 4,
    current: [{ id: 'bag_cap', rank: 2 }],
    targets: [
      { id: 'bag_cap', minRank: 2 },
      { id: 'map_speed', minRank: 31 },
      { id: 'atk', minRank: 11 },
      { id: 'atk_flat', minRank: 11 },
    ],
  });
  assert.ok(lifeAndFlat);
  assert.match(lifeAndFlat.record.summary, /背包容量2/);
  assert.match(lifeAndFlat.record.summary, /大地图移动速度40/);
  assert.match(lifeAndFlat.record.summary, /攻击%13/);
  assert.match(lifeAndFlat.record.summary, /攻击13/);
});

test('PopularStore 启动时自动刷新旧版本规则的摘要文本', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enchant-popular-ver-'));
  const file = path.join(dir, 'popular.json');
  try {
    fs.writeFileSync(
      file,
      JSON.stringify([
        {
          key: '[4,[],[["atk",11],["crit",5],["crit_dmg",26],["hit",5]]]',
          slots: 4,
          current: [],
          targets: [
            { id: 'atk', minRank: 11 },
            { id: 'crit', minRank: 5 },
            { id: 'crit_dmg', minRank: 26 },
            { id: 'hit', minRank: 5 },
          ],
          summary: '4词条｜从零→爆伤30攻击13暴击5命中5：先洗爆伤，再攻击，最后暴击/命中',
          expectedStones: 817.6,
          count: 3,
          updatedAt: 1000,
          rulesVersion: '2026.1',
        },
      ]),
      'utf8',
    );
    const store = new PopularStore(file);
    const top = store.getTop();
    assert.equal(top.length, 1);
    assert.equal(top[0].count, 3);
    assert.equal(
      top[0].summary,
      '4词条｜从零→爆伤30攻击%13暴击5命中5：先洗爆伤，再攻击%，最后暴击/命中',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PopularStore 累计次数、前 10 截断与第 11 名升榜、持久化重启恢复', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enchant-popular-'));
  const file = path.join(dir, 'popular.json');
  try {
    const store = new PopularStore(file);
    assert.deepEqual(store.getTop(), []);

    // Record 11 distinct queries
    const affixIds = ['crit_dmg', 'dot', 'atk', 'matk', 'crit', 'hit', 'pdef', 'mdef', 'hp', 'heal', 'crit_res'];
    affixIds.forEach((id, idx) => {
      store.record({ slots: 4, current: [], targets: [{ id, minRank: 1 }] }, 1000 + idx);
    });

    let top = store.getTop();
    assert.equal(top.length, 10);
    // Earliest item (crit_dmg, updatedAt=1000) is #11 outside top 10 right now
    assert.ok(!top.some(item => item.targets[0].id === 'crit_dmg'));

    // Query #11 again -> count becomes 2 -> rises to #1!
    store.record({ slots: 4, current: [], targets: [{ id: 'crit_dmg', minRank: 1 }] }, 2000);
    top = store.getTop();
    assert.equal(top.length, 10);
    assert.equal(top[0].targets[0].id, 'crit_dmg');
    assert.equal(top[0].count, 2);

    // Reload from disk to verify persistence across restarts
    const reloaded = new PopularStore(file);
    const topAfterReload = reloaded.getTop();
    assert.equal(topAfterReload.length, 10);
    assert.equal(topAfterReload[0].targets[0].id, 'crit_dmg');
    assert.equal(topAfterReload[0].count, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP 服务正常提供静态文件与 /api/popular 读写并拦截非法输入', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enchant-http-'));
  const file = path.join(dir, 'popular.json');
  const { server } = createCalculatorServer({ dataFile: file });

  await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Static HTML & ESM
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(await htmlRes.text(), /附魔重铸石计算器/);

    const mjsRes = await fetch(`${baseUrl}/popular.mjs`);
    assert.equal(mjsRes.status, 200);
    assert.match(mjsRes.headers.get('content-type') ?? '', /javascript/);

    // 2. Empty popular list
    const emptyRes = await fetch(`${baseUrl}/api/popular`);
    assert.equal(emptyRes.status, 200);
    assert.deepEqual(await emptyRes.json(), { items: [] });

    // 3. Submit same query in two different orders -> count = 2
    const post1 = await fetch(`${baseUrl}/api/popular`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slots: 4,
        current: [{ id: 'pdef', rank: 11 }, { id: 'hit', rank: 5 }],
        targets: [{ id: 'pdef', minRank: 11 }, { id: 'hit', minRank: 5 }, { id: 'dot', minRank: 15 }],
      }),
    });
    assert.equal(post1.status, 200);
    const data1 = await post1.json();
    assert.equal(data1.items.length, 1);
    assert.equal(data1.items[0].count, 1);

    const post2 = await fetch(`${baseUrl}/api/popular`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slots: 4,
        current: [{ id: 'hit', rank: 5 }, { id: 'pdef', rank: 11 }],
        targets: [{ id: 'dot', minRank: 15 }, { id: 'hit', minRank: 5 }, { id: 'pdef', minRank: 11 }],
      }),
    });
    assert.equal(post2.status, 200);
    const data2 = await post2.json();
    assert.equal(data2.items.length, 1);
    assert.equal(data2.items[0].count, 2);

    // 4. Reject empty targets & bad JSON
    const badTarget = await fetch(`${baseUrl}/api/popular`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slots: 4, current: [], targets: [] }),
    });
    assert.equal(badTarget.status, 400);

    const badJson = await fetch(`${baseUrl}/api/popular`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad',
    });
    assert.equal(badJson.status, 400);

    // 5. Security headers & malformed path handling
    assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(htmlRes.headers.get('x-frame-options'), 'SAMEORIGIN');
    const badPath = await fetch(`${baseUrl}/%E0%A4%A`);
    assert.equal(badPath.status, 400);
  } finally {
    await new Promise(resolve => server.close(() => resolve(undefined)));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('公网防护：单 IP 频率限制与存储条目上限淘汰低频旧记录', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enchant-guard-'));
  const file = path.join(dir, 'popular.json');
  const { server, store } = createCalculatorServer({
    dataFile: file,
    maxRecords: 3,
    maxPostsPerIp: 2,
    maxPostsGlobal: 10,
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Store cap: record 3 items, bump item 1 count to 2, then add 4th -> lowest/oldest is evicted, item 1 kept
    store.record({ slots: 4, current: [], targets: [{ id: 'crit_dmg', minRank: 26 }] }, 1000);
    store.record({ slots: 4, current: [], targets: [{ id: 'crit_dmg', minRank: 26 }] }, 1001);
    store.record({ slots: 4, current: [], targets: [{ id: 'dot', minRank: 15 }] }, 1002);
    store.record({ slots: 4, current: [], targets: [{ id: 'atk', minRank: 11 }] }, 1003);
    store.record({ slots: 4, current: [], targets: [{ id: 'matk', minRank: 11 }] }, 1004);
    assert.equal(store.records.size, 3);
    assert.ok(store.getTop().some(r => r.targets[0].id === 'crit_dmg'));
    assert.ok(!store.getTop().some(r => r.targets[0].id === 'dot'));

    // Per-IP rate limit: 2 allowed, 3rd returns 429; different CF-Connecting-IP still allowed
    const payload = JSON.stringify({ slots: 4, current: [], targets: [{ id: 'crit', minRank: 5 }] });
    const r1 = await fetch(`${baseUrl}/api/popular`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
      body: payload,
    });
    const r2 = await fetch(`${baseUrl}/api/popular`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
      body: payload,
    });
    const r3 = await fetch(`${baseUrl}/api/popular`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
      body: payload,
    });
    const otherIp = await fetch(`${baseUrl}/api/popular`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.11' },
      body: payload,
    });
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 429);
    assert.equal(otherIp.status, 200);
  } finally {
    await new Promise(resolve => server.close(() => resolve(undefined)));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('静态托管默认内置 10 条精选高频记录且规范键唯一', () => {
  const records = buildDefaultPopularRecords();
  assert.equal(records.length, 10);
  assert.equal(new Set(records.map(r => r.key)).size, 10);
  for (const r of records) {
    assert.equal(r.rulesVersion, RULES_VERSION);
    assert.ok(r.summary.includes('→'));
    assert.ok(r.expectedStones > 0);
  }
});
