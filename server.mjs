import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULES_VERSION } from './web/rules.mjs';
import {
  MAX_POPULAR_ITEMS,
  buildPopularRecord,
  formatCompactSummary,
  canonicalizeAndSolve,
  rankPopularRecords,
} from './web/popular.mjs';

/** @typedef {import('./web/popular.mjs').PopularRecord} PopularRecord */
/** @typedef {import('./web/solver.mjs').SolveInput} SolveInput */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, 'web');
const DEFAULT_DATA_FILE = path.resolve(__dirname, 'data', 'popular-queries.json');
const MAX_BODY_BYTES = 16 * 1024;

/** @type {Record<string, string>} */
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/**
 * Persistent in-memory + atomic-JSON store for all queried plans.
 */
export class PopularStore {
  /** @param {string} dataFile */
  constructor(dataFile) {
    this.dataFile = dataFile;
    /** @type {Map<string, PopularRecord>} */
    this.records = new Map();
    this.load();
  }

  load() {
    if (!fs.existsSync(this.dataFile)) return;
    try {
      const raw = fs.readFileSync(this.dataFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      let dirty = false;
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        try {
          const { canonical, result } = canonicalizeAndSolve({
            slots: item.slots,
            current: item.current,
            targets: item.targets,
          });
          if (result.status === 'empty_targets') continue;
          const count = Number.isInteger(item.count) && item.count > 0 ? item.count : 1;
          const updatedAt = Number.isFinite(item.updatedAt) ? Number(item.updatedAt) : Date.now();
          const summary = formatCompactSummary(canonical, result);
          if (item.rulesVersion !== RULES_VERSION || item.summary !== summary || item.key !== canonical.key) {
            dirty = true;
          }
          const existing = this.records.get(canonical.key);
          if (existing) {
            existing.count += count;
            existing.updatedAt = Math.max(existing.updatedAt, updatedAt);
            dirty = true;
          } else {
            this.records.set(canonical.key, {
              key: canonical.key,
              slots: canonical.slots,
              current: canonical.current,
              targets: canonical.targets,
              summary,
              expectedStones: result.expectedStones,
              count,
              updatedAt,
              rulesVersion: RULES_VERSION,
            });
          }
        } catch {
          // Drop malformed legacy entries safely.
          dirty = true;
        }
      }
      if (dirty) this.save();
    } catch {
      // If file is unreadable/corrupted, start clean in memory without crashing.
    }
  }

  save() {
    const dir = path.dirname(this.dataFile);
    fs.mkdirSync(dir, { recursive: true });
    const tmpFile = `${this.dataFile}.${process.pid}.tmp`;
    const payload = JSON.stringify(Array.from(this.records.values()), null, 2);
    fs.writeFileSync(tmpFile, payload, 'utf8');
    fs.renameSync(tmpFile, this.dataFile);
  }

  /** @param {number} [limit] @returns {PopularRecord[]} */
  getTop(limit = MAX_POPULAR_ITEMS) {
    return rankPopularRecords(this.records.values(), limit);
  }

  /** @param {SolveInput} input @param {number} [now] @returns {{ item: PopularRecord, items: PopularRecord[] }} */
  record(input, now = Date.now()) {
    const built = buildPopularRecord(input, now);
    if (!built) throw new Error('至少需要选择 1 条目标词条');
    const { record } = built;
    const existing = this.records.get(record.key);
    if (existing) {
      existing.count += 1;
      existing.updatedAt = now;
      existing.summary = record.summary;
      existing.expectedStones = record.expectedStones;
      existing.rulesVersion = RULES_VERSION;
    } else {
      this.records.set(record.key, record);
    }
    this.save();
    const saved = this.records.get(record.key);
    if (!saved) throw new Error('保存查询记录失败');
    return { item: saved, items: this.getTop() };
  }
}

/** @param {http.IncomingMessage} req @returns {Promise<string>} */
function readBody(req) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error('请求体过大'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** @param {http.ServerResponse} res @param {number} status @param {unknown} data */
function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/**
 * Create the calculator HTTP server (serving static web/ + /api/popular).
 * @param {{ dataFile?: string, webDir?: string }} [options]
 */
export function createCalculatorServer(options = {}) {
  const dataFile = options.dataFile ?? DEFAULT_DATA_FILE;
  const webDir = path.resolve(options.webDir ?? WEB_DIR);
  const store = new PopularStore(dataFile);

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(reqUrl.pathname);

      if (pathname === '/api/popular') {
        if (req.method === 'GET') {
          sendJson(res, 200, { items: store.getTop() });
          return;
        }
        if (req.method === 'POST') {
          let raw = '';
          try {
            raw = await readBody(req);
          } catch (err) {
            sendJson(res, 413, { error: err instanceof Error ? err.message : '请求失败' });
            return;
          }
          let parsed;
          try {
            parsed = JSON.parse(raw);
          } catch {
            sendJson(res, 400, { error: '请求必须是合法的 JSON' });
            return;
          }
          try {
            const { item, items } = store.record(parsed);
            sendJson(res, 200, { item, items });
          } catch (err) {
            sendJson(res, 400, { error: err instanceof Error ? err.message : '查询参数无效' });
          }
          return;
        }
        res.writeHead(405, { Allow: 'GET, POST' });
        res.end();
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' });
        res.end();
        return;
      }

      const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const fullPath = path.resolve(webDir, relPath);
      if (fullPath !== webDir && !fullPath.startsWith(webDir + path.sep)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(fullPath).pipe(res);
    } catch {
      if (!res.headersSent) {
        sendJson(res, 500, { error: '服务器内部错误' });
      }
    }
  });

  return { server, store };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.ENCHANT_PORT ?? 8787);
  const host = process.env.ENCHANT_HOST ?? '0.0.0.0';
  const dataFile = process.env.ENCHANT_DATA_FILE ?? DEFAULT_DATA_FILE;
  const { server } = createCalculatorServer({ dataFile });
  server.listen(port, host, () => {
    console.log(`Enchant calculator server listening on http://${host}:${port}/ (data: ${dataFile})`);
  });
}
