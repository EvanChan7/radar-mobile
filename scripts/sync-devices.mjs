#!/usr/bin/env node
/* ============================================================
   scripts/sync-devices.mjs · 把设备上报合并进 stats/（GitHub Actions 每 15 分钟跑一次）

   数据源：ntfy.sh 公共 topic 里最近 12 小时的消息（见 radar/js/core/usage.js）。
   产出：
     stats/devices.json  —— 机器读：所有设备明细（id / 首次 / 最近 / 平台 / 屏幕 / 版本…）
     stats/README.md     —— 人读：总数 + 平台/版本分布 + 设备明细表
   「非破坏性合并」：仓库里的旧清单 + 本次窗口拉到的消息取并集，ntfy 的消息过 12h 就过期，
   但已经进过仓库的设备不会丢。内容无变化时不重写文件（Actions 里 git diff 为空就不提交）。

   环境变量（测试用）：NTFY_SERVER / NTFY_TOPIC / STATS_DIR
   ============================================================ */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_TOPIC = 'radar_mobile_usage_v1_7f3c9a2e5b1d4c60';

const ID_RE = /^d-[a-z0-9]{8,40}$/;
const MIN_MS = Date.UTC(2024, 0, 1);
const MAX_TEXT = 40;

function clampInt(v, lo, hi, dflt) {
  if (typeof v !== 'number' || !isFinite(v)) return dflt;
  v = Math.round(v);
  return v < lo || v > hi ? dflt : v;
}

function cleanText(v, max, dflt) {
  if (typeof v !== 'string') return dflt || '';
  const s = v.replace(/[\u0000-\u001f\u007f|`<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || MAX_TEXT);
  return s || (dflt || '');
}

/* 把一条上报消息洗成规范结构；非法直接丢 */
export function sanitize(msg, serverTimeSec) {
  if (!msg || typeof msg !== 'object') return null;
  const id = typeof msg.id === 'string' ? msg.id : '';
  if (!ID_RE.test(id)) return null;

  const now = Date.now();
  const serverMs = typeof serverTimeSec === 'number' && serverTimeSec * 1000 > MIN_MS
    ? serverTimeSec * 1000 : now;

  let lastMs = Number(msg.l);
  if (!isFinite(lastMs) || lastMs < MIN_MS || lastMs > now + 24 * 3600 * 1000) lastMs = serverMs;
  let firstMs = Number(msg.f);
  if (!isFinite(firstMs) || firstMs < MIN_MS || firstMs > lastMs) firstMs = lastMs;

  const sw = clampInt(Number(msg.sw), 10, 20000, 0);
  const sh = clampInt(Number(msg.sh), 10, 20000, 0);
  const dprRaw = Number(msg.dpr);
  const dpr = isFinite(dprRaw) && dprRaw >= 0.5 && dprRaw <= 10 ? Math.round(dprRaw * 100) / 100 : 0;

  return {
    id,
    firstMs,
    lastMs,
    pings: clampInt(Number(msg.n), 1, 9999999, 1),
    platform: cleanText(msg.p, MAX_TEXT, '未知'),
    lang: typeof msg.lang === 'string' && /^[A-Za-z0-9-]{2,16}$/.test(msg.lang) ? msg.lang : '',
    tz: typeof msg.tz === 'string' && /^[A-Za-z0-9_+\-/]{1,40}$/.test(msg.tz) ? msg.tz : '',
    screen: sw && sh ? sw + 'x' + sh : '',
    dpr,
    pwa: msg.pwa === 1 || msg.pwa === true,
    build: typeof msg.b === 'string' && /^[A-Za-z0-9._-]{1,20}$/.test(msg.b) ? msg.b : ''
  };
}

/* ntfy 的 JSONL 流 → 规范上报列表（坏行、坏消息直接跳过，不让一条脏数据弄挂同步） */
export function parsePings(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const s = line.trim();
    if (!s) continue;
    let ev;
    try { ev = JSON.parse(s); } catch { continue; }
    if (!ev || ev.event !== 'message' || typeof ev.message !== 'string') continue;
    let msg;
    try { msg = JSON.parse(ev.message); } catch { continue; }
    const d = sanitize(msg, ev.time);
    if (d) out.push(d);
  }
  return out;
}

function fromJson(d) {
  const firstMs = Date.parse(d && d.firstSeen);
  const lastMs = Date.parse(d && d.lastSeen);
  if (!d || !ID_RE.test(d.id || '') || !isFinite(firstMs) || !isFinite(lastMs)) return null;
  return {
    id: d.id,
    firstMs: Math.min(firstMs, lastMs),
    lastMs: Math.max(firstMs, lastMs),
    pings: clampInt(Number(d.pings), 1, 9999999, 1),
    platform: cleanText(d.platform, MAX_TEXT, '未知'),
    lang: typeof d.lang === 'string' ? d.lang : '',
    tz: typeof d.tz === 'string' ? d.tz : '',
    screen: typeof d.screen === 'string' ? d.screen : '',
    dpr: Number(d.dpr) || 0,
    pwa: !!d.pwa,
    build: typeof d.build === 'string' ? d.build : ''
  };
}

function upsert(map, p) {
  const cur = map.get(p.id);
  if (!cur) { map.set(p.id, { ...p }); return; }
  const next = { ...cur };
  next.firstMs = Math.min(cur.firstMs, p.firstMs);
  next.lastMs = Math.max(cur.lastMs, p.lastMs);
  next.pings = Math.max(cur.pings, p.pings);
  /* 描述字段以「最近一次上报」为准；同一时刻用新来的 */
  if (p.lastMs >= cur.lastMs) {
    next.platform = p.platform || cur.platform;
    next.lang = p.lang || cur.lang;
    next.tz = p.tz || cur.tz;
    next.screen = p.screen || cur.screen;
    next.dpr = p.dpr || cur.dpr;
    next.pwa = p.pwa;
    next.build = p.build || cur.build;
  }
  map.set(p.id, next);
}

/* 旧清单 + 本次 pings → 合并后的设备列表（按首次访问升序，同刻按 id） */
export function mergeDevices(prevDevices, pings) {
  const map = new Map();
  for (const raw of prevDevices || []) {
    const d = fromJson(raw);
    if (d) map.set(d.id, d);
  }
  for (const p of pings || []) upsert(map, p);
  return [...map.values()].sort((a, b) => a.firstMs - b.firstMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function toJson(list, now) {
  return {
    schema: 1,
    updatedAt: new Date(now || Date.now()).toISOString(),
    deviceCount: list.length,
    devices: list.map((d) => ({
      id: d.id,
      firstSeen: new Date(d.firstMs).toISOString(),
      lastSeen: new Date(d.lastMs).toISOString(),
      pings: d.pings,
      platform: d.platform,
      lang: d.lang,
      tz: d.tz,
      screen: d.screen,
      dpr: d.dpr,
      pwa: d.pwa,
      build: d.build
    }))
  };
}

/* 统一按北京时间展示（报表是给仓库主人看的） */
export function fmtBJ(iso) {
  const ms = Date.parse(iso);
  if (!isFinite(ms)) return '—';
  const d = new Date(ms + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return (
    d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) +
    ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes())
  );
}

function mdCell(v) {
  return String(v == null ? '' : v).replace(/[\r\n|]/g, ' ').trim() || '—';
}

export function renderReadme(doc) {
  const list = doc.devices || [];
  const platformCount = new Map();
  const buildCount = new Map();
  let pwaCount = 0;
  for (const d of list) {
    platformCount.set(d.platform || '未知', (platformCount.get(d.platform || '未知') || 0) + 1);
    const b = d.build || '未知';
    buildCount.set(b, (buildCount.get(b) || 0) + 1);
    if (d.pwa) pwaCount++;
  }
  const distTable = (title, map) => {
    const rows = [...map.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    return [
      '## ' + title,
      '',
      '| 项 | 设备数 |',
      '| --- | ---: |',
      ...rows.map(([k, v]) => '| ' + mdCell(k) + ' | ' + v + ' |')
    ].join('\n');
  };

  const lines = [
    '# 设备使用统计',
    '',
    '> 本文件由 `.github/workflows/device-usage.yml` 自动生成（数据源 `stats/devices.json`），请勿手动修改。',
    '> 最近更新时间：' + fmtBJ(doc.updatedAt) + '（北京时间）',
    '',
    '## 总览',
    '',
    '| 指标 | 数值 |',
    '| --- | ---: |',
    '| 使用过的设备总数 | **' + list.length + '** |',
    '| 已添加到主屏（PWA） | ' + pwaCount + ' |',
    '',
    distTable('平台分布', platformCount),
    '',
    distTable('版本分布', buildCount),
    '',
    '## 设备明细',
    '',
    '| # | 设备 ID | 首次访问 | 最近活跃 | 打开次数 | 平台 | 语言 | 时区 | 屏幕 | 主屏应用 | 版本 |',
    '| ---: | --- | --- | --- | ---: | --- | --- | --- | --- | --- | --- |',
    ...list.map((d, i) => '| ' + [
      i + 1,
      '`' + d.id.slice(0, 10) + '…`',
      fmtBJ(d.firstSeen),
      fmtBJ(d.lastSeen),
      d.pings,
      mdCell(d.platform),
      mdCell(d.lang),
      mdCell(d.tz),
      mdCell(d.screen),
      d.pwa ? '是' : '否',
      mdCell(d.build)
    ].join(' | ') + ' |'),
    '',
    '> 设备 ID 是浏览器本地生成的随机串（不含账号与个人信息），清掉站点数据或换浏览器会变成新的一台。',
    ''
  ];
  return lines.join('\n');
}

async function fetchWithRetry(url, tries) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': 'radar-split-mobile-usage-sync' },
        signal: AbortSignal.timeout(20000)
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) await new Promise((res) => setTimeout(res, 3000 * (i + 1)));
    }
  }
  throw lastErr;
}

async function main() {
  const statsDir = path.resolve(process.env.STATS_DIR || 'stats');
  const server = (process.env.NTFY_SERVER || 'https://ntfy.sh').replace(/\/+$/, '');
  const topic = process.env.NTFY_TOPIC || DEFAULT_TOPIC;
  const url = server + '/' + encodeURIComponent(topic) + '/json?poll=1&since=all';

  const text = await fetchWithRetry(url, 3);
  const pings = parsePings(text);

  const devicesPath = path.join(statsDir, 'devices.json');
  const readmePath = path.join(statsDir, 'README.md');

  let prev = null;
  try { prev = JSON.parse(await readFile(devicesPath, 'utf8')); } catch { prev = null; }
  if (prev && prev.schema !== 1) prev = null;
  const prevDevices = prev && Array.isArray(prev.devices) ? prev.devices : [];

  const merged = mergeDevices(prevDevices, pings);
  const doc = toJson(merged);
  const prevSig = prev ? JSON.stringify(prev.devices) : '';

  if (prevSig === JSON.stringify(doc.devices)) {
    console.log('[usage-sync] no change: ' + doc.deviceCount + ' devices, ' + pings.length + ' pings in current window');
    return;
  }

  await mkdir(statsDir, { recursive: true });
  await writeFile(devicesPath, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  await writeFile(readmePath, renderReadme(doc), 'utf8');
  console.log('[usage-sync] updated: ' + prevDevices.length + ' -> ' + doc.deviceCount + ' devices (' + pings.length + ' pings in current window)');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('[usage-sync] failed:', err && err.message ? err.message : err);
    process.exit(1);
  });
}
