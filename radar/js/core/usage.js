/* ============================================================
   core/usage.js · 设备使用统计（匿名设备 ID → ntfy → GitHub Actions → stats/）

   目的：仓库主人能知道「有多少台设备在用、哪些设备在用」，并且能在 GitHub 仓库里
   直接拿到统计文件（stats/devices.json + stats/README.md）。

   链路：
     1) 每台设备首次访问时生成随机 ID（d-xxxx，本地 storage 持久化），不含账号、行情、持仓；
     2) 首次访问立即上报一次，之后同一设备 12 小时内最多再报一次（节流，避免刷公共通道）；
     3) POST 到 ntfy.sh 的公开 topic（消息在服务端只保留 12 小时）；
     4) .github/workflows/device-usage.yml 每 15 分钟拉回来合并进仓库 stats/。

   约束：统计是纯旁路。离线 / 被墙 / 无 storage / 任何异常都必须静默吞掉，绝不影响看盘。
   改 topic 时同步改 scripts/sync-devices.mjs 的默认 TOPIC。
   ============================================================ */
(function (global) {
  'use strict';
  var R = global.Radar = global.Radar || {};

  var TOPIC = global.__R_USAGE_TOPIC__ || 'radar_mobile_usage_v1_7f3c9a2e5b1d4c60';
  var ENDPOINT = (global.__R_USAGE_ENDPOINT__ || 'https://ntfy.sh/') + TOPIC;

  var ID_KEY = 'radar_device_id_v1';
  var META_KEY = 'radar_device_meta_v1';
  var HEARTBEAT_MS = 12 * 60 * 60 * 1000;  // 同一设备 12h 内只报一次
  var DELAY_MS = 2500;                      // 等首屏和首轮行情请求先走完
  var ID_RE = /^d-[a-z0-9]{8,40}$/;

  /* storage 三层兜底：localStorage → sessionStorage → 内存（内存只在本页有效） */
  var mem = {};
  function readStore(key) {
    try { var v = global.localStorage.getItem(key); if (v) return v; } catch (e) {}
    try { var s = global.sessionStorage.getItem(key); if (s) return s; } catch (e) {}
    return mem[key] || null;
  }
  function writeStore(key, val) {
    mem[key] = val;
    var ok = false;
    try { global.localStorage.setItem(key, val); ok = true; } catch (e) {}
    if (!ok) { try { global.sessionStorage.setItem(key, val); ok = true; } catch (e) {} }
    return ok;
  }

  function makeId() {
    var hex = '';
    try {
      var buf = new Uint8Array(12);
      (global.crypto || global.msCrypto).getRandomValues(buf);
      for (var i = 0; i < buf.length; i++) hex += (buf[i] < 16 ? '0' : '') + buf[i].toString(16);
    } catch (e) {
      hex = '';
      for (var j = 0; j < 3; j++) hex += Math.floor(Math.random() * 0xFFFFFFFF).toString(16).slice(-8);
      hex = (hex + '000000000000').slice(0, 24).replace(/[^a-f0-9]/g, '');
    }
    return 'd-' + hex;
  }

  function platform() {
    var ua = (global.navigator && navigator.userAgent) || '';
    var touch = (global.navigator && navigator.maxTouchPoints) || 0;
    var os = /iPhone|iPad|iPod/.test(ua) ? 'iOS'
      : (/Macintosh/.test(ua) && touch > 1) ? 'iPadOS'
      : /Android/.test(ua) ? 'Android'
      : /Macintosh|Mac OS X/.test(ua) ? 'macOS'
      : /Windows/.test(ua) ? 'Windows'
      : /CrOS/.test(ua) ? 'ChromeOS'
      : /Linux/.test(ua) ? 'Linux' : '其他';
    var br = /Edg\//.test(ua) ? 'Edge'
      : /MicroMessenger/.test(ua) ? '微信'
      : /FxiOS|Firefox\//.test(ua) ? 'Firefox'
      : /CriOS|Chrome\//.test(ua) ? 'Chrome'
      : /Safari\//.test(ua) ? 'Safari' : '其他';
    return os + ' · ' + br;
  }

  function isStandalone() {
    try {
      if (global.navigator && navigator.standalone === true) return true;
      if (global.matchMedia && global.matchMedia('(display-mode: standalone)').matches) return true;
    } catch (e) {}
    return false;
  }

  function payload(id, meta) {
    var now = Date.now();
    var p = {
      v: 1,
      id: id,
      f: meta.f || now,              // 首次访问时间（ms）
      l: now,                         // 本次上报时间（ms）
      n: meta.n || 1,                 // 本地累计打开次数
      p: platform(),
      lang: String((global.navigator && navigator.language) || '').slice(0, 16),
      tz: '',
      sw: Math.round((global.screen && screen.width) || 0),
      sh: Math.round((global.screen && screen.height) || 0),
      dpr: Math.round(((global.devicePixelRatio || 1) * 100)) / 100,
      pwa: isStandalone() ? 1 : 0,
      b: R.BUILD || ''
    };
    try { p.tz = String(Intl.DateTimeFormat().resolvedOptions().timeZone || '').slice(0, 40); } catch (e) {}
    return p;
  }

  function send(data, done) {
    var body;
    try { body = JSON.stringify(data); } catch (e) { return; }
    var marked = false;
    function ok() { if (marked) return; marked = true; try { done(); } catch (e) {} }
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, body)) { ok(); return; }
    } catch (e) {}
    try {
      fetch(ENDPOINT, { method: 'POST', body: body, keepalive: true, mode: 'cors' })
        .then(function (r) { if (r && r.ok) ok(); })
        .catch(function () {});
    } catch (e) {}
  }

  function run() {
    try {
      if (!/^https?:$/.test(global.location.protocol)) return;   // file:// 本地双击不算部署设备
      var id = readStore(ID_KEY);
      if (!id || !ID_RE.test(id)) {
        id = makeId();
        if (!writeStore(ID_KEY, id)) return;                    // 存不住就别报，免得每次刷新都变成新设备
      }
      var meta = null;
      try { meta = JSON.parse(readStore(META_KEY) || 'null'); } catch (e) { meta = null; }
      if (!meta || typeof meta !== 'object') meta = {};
      var now = Date.now();
      if (!isFinite(meta.f) || meta.f <= 0 || meta.f > now) meta.f = now;
      meta.n = (isFinite(meta.n) && meta.n > 0 ? Math.floor(meta.n) : 0) + 1;
      writeStore(META_KEY, JSON.stringify(meta));
      var last = isFinite(meta.t) ? meta.t : 0;
      if (now - last < HEARTBEAT_MS) return;
      setTimeout(function () {
        send(payload(id, meta), function () {
          meta.t = Date.now();
          writeStore(META_KEY, JSON.stringify(meta));
        });
      }, DELAY_MS);
    } catch (e) { /* 旁路功能：任何异常都静默 */ }
  }

  /* 留给测试脚本检查：platform() 是纯函数，可单独验证 */
  R.Usage = { platform: platform, _topic: TOPIC, _endpoint: ENDPOINT };

  if (global.document && document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', run);
  } else {
    run();
  }
})(window);
