import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_DIR = path.join(ROOT, 'web');
const DIST_DIR = path.join(ROOT, 'dist');
const SITE_DIR = path.join(DIST_DIR, 'site');
const ASSETS_DIR = path.join(SITE_DIR, 'assets');
const ZIP_PATH = path.join(DIST_DIR, 'enchant-calculator.zip');

const JS_FILES = [
  'rules.mjs',
  'solver.mjs',
  'popular.mjs',
  'default-popular.mjs',
  'app.mjs',
];

const ABSOLUTE_PATH_RE = /(?:href|src)=["']\/|url\(["']?\/|fetch\(["']\/|from ["']\//;

rmSync(DIST_DIR, { recursive: true, force: true });
mkdirSync(ASSETS_DIR, { recursive: true });

// 1. Copy stylesheet into ./assets/styles.css
const cssContent = readFileSync(path.join(WEB_DIR, 'styles.css'), 'utf8');
if (ABSOLUTE_PATH_RE.test(cssContent)) {
  throw new Error('Absolute path detected in styles.css');
}
writeFileSync(path.join(ASSETS_DIR, 'styles.css'), cssContent, 'utf8');

// 2. Emit ES module JS files as .js into ./assets/ for universal static CDN MIME compatibility
for (const filename of JS_FILES) {
  const src = readFileSync(path.join(WEB_DIR, filename), 'utf8');
  const rewritten = src.replace(/(['"])\.\/([a-z0-9-]+)\.mjs\1/gi, '$1./$2.js$1');
  if (ABSOLUTE_PATH_RE.test(rewritten)) {
    throw new Error(`Absolute path detected in ${filename}`);
  }
  if (/\.mjs\b/.test(rewritten)) {
    throw new Error(`Remaining .mjs reference detected in ${filename}`);
  }
  const outName = filename.replace(/\.mjs$/, '.js');
  writeFileSync(path.join(ASSETS_DIR, outName), rewritten, 'utf8');
}

// 3. Emit index.html at build root with strictly relative ./assets/... links & static-host flag
const htmlSrc = readFileSync(path.join(WEB_DIR, 'index.html'), 'utf8');
const htmlOut = htmlSrc
  .replace('<html lang="zh-CN">', '<html lang="zh-CN" data-static-host="1">')
  .replace('href="./styles.css"', 'href="./assets/styles.css"')
  .replace('src="./app.mjs"', 'src="./assets/app.js"');

if (!htmlOut.includes('href="./assets/styles.css"') || !htmlOut.includes('src="./assets/app.js"')) {
  throw new Error('Failed to rewrite asset links in index.html');
}
if (ABSOLUTE_PATH_RE.test(htmlOut) || /\.mjs\b/.test(htmlOut)) {
  throw new Error('Absolute path or .mjs reference detected in built index.html');
}
writeFileSync(path.join(SITE_DIR, 'index.html'), htmlOut, 'utf8');

// 4. Package dist/site/* into dist/enchant-calculator.zip with index.html at archive root
execFileSync('zip', ['-q', '-r', ZIP_PATH, '.'], { cwd: SITE_DIR });

console.log(`Built static bundle at ${SITE_DIR}`);
console.log(`Packaged release zip at ${ZIP_PATH}`);
