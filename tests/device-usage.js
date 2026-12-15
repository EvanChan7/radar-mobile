/* 设备使用统计回归测试（Node 直接运行：node tests/device-usage.js）
   覆盖：脏消息过滤、重复上报合并、旧清单不丢、平台取最新、Markdown 注入净化、CLI 端到端与无变化不重写。 */
'use strict';
var PATH = require('path');
var FS = require('fs');
var OS = require('os');
var HTTP = require('http');
var CP = require('child_process');
var ROOT = PATH.join(__dirname, '..');
var SCRIPT = PATH.join(ROOT, 'scripts', 'sync-devices.mjs');
var HANDLED = 0, FAILED = 0;

function ok(cond, name, extra) {
  if (cond) { HANDLED++; console.log('  ✓ ' + name); }
  else { FAILED++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

function ntfyLine(obj, timeSec) {
  return JSON.stringify({ id: 'x', time: timeSec || 1797338813, event: 'message', topic: 't', message: JSON.stringify(obj) });
}

function uuid(n) { return 'd-' + String(n).repeat(16).slice(0, 24); }

function serve(payloadText) {
  return new Promise(function (resolve) {
    var srv = HTTP.createServer(function (req, res) {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.end(payloadText);
    });
    srv.listen(0, '127.0.0.1', function () { resolve(srv); });
  });
}

function runCli(port, statsDir) {
  return new Promise(function (resolve) {
    CP.execFile(process.execPath, [SCRIPT], {
      cwd: ROOT,
      env: Object.assign({}, process.env, {
        NTFY_SERVER: 'http://127.0.0.1:' + port,
        NTFY_TOPIC: 'probe',
        STATS_DIR: statsDir
      })
    }, function (err, stdout, stderr) {
      resolve({ code: err ? (err.code || 1) : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

(async function () {
  var mod = await import(require('url').pathToFileURL(SCRIPT).href);
  var NOW = Date.now();
  var H = 3600 * 1000;

  console.log('用例1：脏消息过滤');
  (function () {
    var good = { v: 1, id: uuid('a'), f: NOW - 5 * H, l: NOW - H, n: 2, p: 'iOS · Safari', lang: 'zh-CN', tz: 'Asia/Shanghai', sw: 390, sh: 844, dpr: 3, pwa: 1, b: '20261258' };
    var text = [
      '',
      'not json',
      JSON.stringify({ event: 'open', topic: 't' }),
      ntfyLine({ id: 'bad id!', l: NOW }),
      ntfyLine({ id: uuid('b'), l: 'oops' }),
      ntfyLine(good, Math.floor((NOW - H) / 1000)),
      '{"event":"message","message":"{broken json"'
    ].join('\n');
    var pings = mod.parsePings(text);
    ok(pings.length === 2, '坏行被忽略、合法消息保留', 'got ' + pings.length);
    var a = pings.filter(function (p) { return p.id === uuid('a'); })[0] || {};
    var b = pings.filter(function (p) { return p.id === uuid('b'); })[0] || {};
    ok(a.platform === 'iOS · Safari' && a.pwa === true, '正常字段解析');
    ok(a.firstMs === NOW - 5 * H && a.lastMs === NOW - H, 'f/l 毫秒保留');
    ok(b.firstMs === b.lastMs && b.lastMs > 1e12 && b.platform === '未知' && b.pwa === false, '非法时间 / 空平台有兜底');
    ok(mod.parsePings('').length === 0, '空响应安全');
  })();

  console.log('用例2：合并规则');
  (function () {
    var idA = uuid('a');
    var prev = [{
      id: idA, firstSeen: new Date(NOW - 10 * H).toISOString(), lastSeen: new Date(NOW - 6 * H).toISOString(),
      pings: 1, platform: 'iOS · Safari', lang: 'zh-CN', tz: 'Asia/Shanghai', screen: '390x844', dpr: 3, pwa: false, build: '20261257'
    }];
    var pings = [
      /* 旧消息（比仓库里已有的更早）→ 不能把平台/时间改回去 */
      mod.sanitize({ id: idA, f: NOW - 20 * H, l: NOW - 9 * H, n: 5, p: 'Android · Chrome', lang: 'en-US', tz: 'UTC', sw: 360, sh: 800, dpr: 2, pwa: 0, b: '20261250' }),
      /* 新消息 → 平台等取新值，first 取更早、last 取更新、n 取更大 */
      mod.sanitize({ id: idA, f: NOW - 12 * H, l: NOW - 1 * H, n: 3, p: 'iPadOS · Safari', lang: 'zh-CN', tz: 'Asia/Shanghai', sw: 820, sh: 1180, dpr: 2, pwa: 1, b: '20261258' }),
      mod.sanitize({ id: uuid('c'), f: NOW - 2 * H, l: NOW - 2 * H, n: 1, p: 'Android · Chrome', lang: 'zh-CN', tz: 'Asia/Shanghai', sw: 360, sh: 800, dpr: 3, pwa: 0, b: '20261258' })
    ].filter(Boolean);
    ok(pings.length === 3, '测试数据有效');
    /* 故意乱序：先喂旧消息再喂新消息 */
    var merged = mod.mergeDevices(prev, [pings[0], pings[2], pings[1]]);
    ok(merged.length === 2, '去重后 2 台设备', 'got ' + merged.length);
    var a = merged[0], c = merged[1];
    ok(a.id === idA, '按首次访问升序（老设备在前）');
    ok(a.firstMs === NOW - 20 * H, 'first 取最早');
    ok(a.lastMs === NOW - 1 * H, 'last 取最新');
    ok(a.pings === 5, 'pings 取最大');
    ok(a.platform === 'iPadOS · Safari' && a.pwa === true && a.build === '20261258' && a.screen === '820x1180', '描述字段取最近一次上报', JSON.stringify(a));
    ok(c.platform === 'Android · Chrome' && c.screen === '360x800', '新设备字段正确');
    /* 重复喂同一批消息结果不变（幂等） */
    var again = mod.mergeDevices(mod.toJson(merged).devices, pings);
    ok(JSON.stringify(mod.toJson(again, NOW).devices) === JSON.stringify(mod.toJson(merged, NOW).devices), '重复同步幂等');
  })();

  console.log('用例3：Markdown 渲染与注入净化');
  (function () {
    var evil = mod.sanitize({ id: uuid('e'), f: NOW - H, l: NOW, n: 1, p: 'iOS | <script>alert(1)</script>\n| x |', lang: 'zh-CN', tz: 'Asia/Shanghai', sw: 390, sh: 844, dpr: 3, pwa: 0, b: '20261258' }, Math.floor(NOW / 1000));
    ok(evil && evil.platform.indexOf('|') < 0 && evil.platform.indexOf('<') < 0 && evil.platform.indexOf('\n') < 0, '平台字段里的表格分隔符/尖括号/换行被洗掉', JSON.stringify(evil && evil.platform));
    var doc = mod.toJson([evil, mod.sanitize({ id: uuid('f'), f: NOW - 2 * H, l: NOW - H, n: 1, p: 'iOS · Safari', lang: 'zh-CN', tz: 'Asia/Shanghai', sw: 390, sh: 844, dpr: 3, pwa: 1, b: '20261258' }, Math.floor(NOW / 1000))], NOW);
    var md = mod.renderReadme(doc);
    ok(md.indexOf('设备总数') >= 0 && md.indexOf('**2**') >= 0, '总览设备数正确');
    ok(md.indexOf('iOS |') < 0 && md.indexOf('<script>') < 0, '渲染结果不含注入片段');
    ok(md.indexOf('已添加到主屏（PWA） | 1') >= 0, 'PWA 计数正确');
    ok(md.split('\n').filter(function (l) { return /^\| \d+ \| `d-/.test(l); }).length === 2, '明细表 2 行');
    ok(md.indexOf('平台分布') >= 0 && md.indexOf('版本分布') >= 0, '含分布小节');
  })();

  console.log('用例4：CLI 端到端 + 增量保留 + 无变化不重写');
  await (async function () {
    var dir = FS.mkdtempSync(PATH.join(OS.tmpdir(), 'usage-sync-'));
    var idA = uuid('a'), idB = uuid('b');
    var batch1 = [
      ntfyLine({ v: 1, id: idA, f: NOW - 3 * H, l: NOW - 3 * H, n: 1, p: 'iOS · Safari', lang: 'zh-CN', tz: 'Asia/Shanghai', sw: 390, sh: 844, dpr: 3, pwa: 1, b: '20261258' }),
      ntfyLine({ v: 1, id: idB, f: NOW - 2 * H, l: NOW - 2 * H, n: 1, p: 'Android · Chrome', lang: 'zh-CN', tz: 'Asia/Shanghai', sw: 360, sh: 800, dpr: 3, pwa: 0, b: '20261258' }),
      ntfyLine({ v: 1, id: idA, f: NOW - 3 * H, l: NOW - 1 * H, n: 4, p: 'iOS · Safari', lang: 'zh-CN', tz: 'Asia/Shanghai', sw: 390, sh: 844, dpr: 3, pwa: 1, b: '20261258' })
    ].join('\n');
    var s1 = await serve(batch1);
    var r1 = await runCli(s1.address().port, dir);
    s1.close();
    ok(r1.code === 0 && /updated: 0 -> 2 devices/.test(r1.stdout), '首轮生成 2 台设备', r1.stdout + r1.stderr);
    var devPath = PATH.join(dir, 'devices.json');
    var readmePath = PATH.join(dir, 'README.md');
    var d1 = JSON.parse(FS.readFileSync(devPath, 'utf8'));
    ok(d1.schema === 1 && d1.deviceCount === 2 && d1.devices.length === 2, 'devices.json 结构正确');
    ok(d1.devices[0].id === idA && d1.devices[0].pings === 4 && d1.devices[0].firstSeen === new Date(NOW - 3 * H).toISOString() && d1.devices[0].lastSeen === new Date(NOW - 1 * H).toISOString(), '首台设备取最早/最新/最大次数');
    ok(/deviceCount|设备总数/.test(FS.readFileSync(readmePath, 'utf8')), 'README 已生成');
    var snap1 = FS.readFileSync(devPath, 'utf8');

    /* 第二轮：同一批消息 + 没钱的变化 → 应输出 no change 且文件原样 */
    var s2 = await serve(batch1);
    var r2 = await runCli(s2.address().port, dir);
    s2.close();
    ok(r2.code === 0 && /no change/.test(r2.stdout), '相同数据不重复写入', r2.stdout + r2.stderr);
    ok(FS.readFileSync(devPath, 'utf8') === snap1, 'devices.json 字节未变（updatedAt 不变）');

    /* 第三轮：窗口里只剩新设备 C 的消息 → 旧设备 A/B 必须保留，C 追加 */
    var idC = uuid('c');
    var batch3 = ntfyLine({ v: 1, id: idC, f: NOW, l: NOW, n: 1, p: 'macOS · Edge', lang: 'zh-CN', tz: 'Asia/Shanghai', sw: 1440, sh: 900, dpr: 2, pwa: 0, b: '20261258' });
    var s3 = await serve(batch3);
    var r3 = await runCli(s3.address().port, dir);
    s3.close();
    ok(r3.code === 0 && /updated: 2 -> 3 devices/.test(r3.stdout), '只来新设备也能累加', r3.stdout + r3.stderr);
    var d3 = JSON.parse(FS.readFileSync(devPath, 'utf8'));
    ok(d3.deviceCount === 3 && d3.devices[0].id === idA && d3.devices[1].id === idB && d3.devices[2].id === idC, '旧设备未丢、新设备排在最后');
    FS.rmSync(dir, { recursive: true, force: true });
  })();

  console.log('\n合计：' + HANDLED + ' 通过 / ' + FAILED + ' 失败');
  process.exit(FAILED ? 1 : 0);
})().catch(function (e) {
  console.error(e);
  process.exit(1);
});
