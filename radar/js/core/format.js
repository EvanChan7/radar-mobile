/* ============================================================
   core/format.js · 数字与时间字符串格式化
   所有金额入参单位均为「万元」
   ============================================================ */
(function (R) {
  'use strict';
  function bad(v) { return v === null || v === undefined || isNaN(v); }

  /* 千分位：手写替换比 Number#toLocaleString 快一个数量级
     （toLocaleString 每次都走 ICU，实测单次约 0.3ms，聚合起来能吃掉半帧） */
  function group(n) {
    var s = String(Math.abs(n));
    if (s.length <= 3) return (n < 0 ? '-' : '') + s;
    var out = '', i = s.length;
    while (i > 3) { out = ',' + s.slice(i - 3, i) + out; i -= 3; }
    return (n < 0 ? '-' : '') + s.slice(0, i) + out;
  }

  /* 12,345 / +12,345 */
  function wan(v, plus) {
    if (bad(v)) return '-';
    var r = Math.round(v);
    return ((plus && r > 0) ? '+' : '') + group(r);
  }
  /* 1.23亿 / 5,678万 */
  function yiOrWan(v, plus) {
    if (bad(v)) return '-';
    var sign = (plus && v > 0) ? '+' : '';
    if (Math.abs(v) >= 10000) return sign + (v / 10000).toFixed(2) + '亿';
    return sign + group(Math.round(v)) + '万';
  }
  /* 东财表格同款：-6594.85万 / 2.72亿 */
  function emYuan(v, precision) {
    if (bad(v)) return '-';
    var p = precision !== undefined ? precision : 2;
    if (Math.abs(v) >= 10000) return (v / 10000).toFixed(p) + '亿';
    return v.toFixed(p) + '万';
  }
  function emAxis(v) {
    if (v === 0) return '0';
    if (Math.abs(v) >= 10000) {
      var yi = v / 10000;
      return (Math.abs(yi - Math.round(yi)) < 0.05 ? Math.round(yi) : yi.toFixed(1)) + '亿';
    }
    return Math.round(v) + '万';
  }
  /* 成交量（手） */
  function volume(hand) {
    if (bad(hand)) return '-';
    if (hand >= 10000) return (hand / 10000).toFixed(2) + '万手';
    return group(Math.round(hand)) + '手';
  }
  function volumeAxis(hand) {
    if (hand >= 10000) { var w = hand / 10000; return (w >= 10 ? Math.round(w) : w.toFixed(1)) + '万'; }
    return String(Math.round(hand));
  }
  function pct(v, digits, plus) {
    if (bad(v)) return '-';
    return ((plus && v > 0) ? '+' : '') + v.toFixed(digits === undefined ? 2 : digits) + '%';
  }
  function valClass(v) {
    if (bad(v)) return 'val-flat';
    return v > 0 ? 'val-up' : (v < 0 ? 'val-down' : 'val-flat');
  }
  /* 入参单位已经是「亿元」：千亿级取整，其余两位小数。
     顶栏主力胶囊与放量胶囊、概览卡片共用，避免同一个金额在三处显示不同精度。 */
  function yiMoney(v) {
    if (bad(v)) return '-';
    return (Math.abs(v) >= 1000 ? Math.round(v).toFixed(0) : Number(v).toFixed(2)) + '亿';
  }
  function hhmm(str) {
    if (!str) return '';
    str = String(str).trim();
    var m = str.match(/(\d{1,2}):(\d{2})/);
    if (m) return (m[1].length === 1 ? '0' + m[1] : m[1]) + ':' + m[2];
    return str.slice(-5);
  }
  function ymd(str) {
    if (!str) return '';
    var m = String(str).match(/(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : '';
  }

  /* 资金额自动换算单位：绝对值 >= 1亿（10000万）用「亿」，否则用「万」 */
  function flowAuto(wanVal, withSign) {
    if (wanVal === null || wanVal === undefined || !isFinite(wanVal)) return '-';
    var abs = Math.abs(wanVal);
    var sign = (withSign && wanVal > 0) ? '+' : (wanVal < 0 ? '-' : '');
    if (abs >= 10000) return sign + (abs / 10000).toFixed(2) + '亿';
    return (withSign && wanVal > 0 ? '+' : '') + Math.round(wanVal).toLocaleString('en-US') + '万';
  }

  R.Fmt = { wan: wan, flowAuto: flowAuto, yiOrWan: yiOrWan, emYuan: emYuan, emAxis: emAxis, volume: volume, volumeAxis: volumeAxis, pct: pct, valClass: valClass, yiMoney: yiMoney, hhmm: hhmm, ymd: ymd };

  /* 证券代码 → 市场标识。5 开头是沪市基金（ETF/LOF），必须算沪市：
     之前只认 6/9，510300 会被拼成 0.510300，请求直接返回空。 */
  R.marketId = function (code) {
    var h = String(code).trim().charAt(0);
    return (h === '6' || h === '9' || h === '5') ? 1 : 0;
  };
  R.marketPrefix = function (code) {
    var c = String(code).trim();
    var h = c.charAt(0);
    if (h === '6' || h === '5') return 'SH';
    if (h === '4' || h === '8' || c.indexOf('92') === 0) return 'BJ';
    return 'SZ';
  };
  /* 场内基金（ETF / LOF）代码段：沪市 5xxxxx，深市 15xxxx–18xxxx。
     只在「搜索接口不可用」时兜底，正式类型以搜索结果里的 Classify 为准。 */
  R.isFundCode = function (code) {
    var c = String(code || '').trim();
    if (c.length !== 6) return false;
    return c.charAt(0) === '5' || /^1[5-8]/.test(c);
  };
  R.secId = function (stock) {
    var code = stock && stock.code ? stock.code : String(stock);
    var m = (stock && stock.market !== undefined) ? stock.market : R.marketId(code);
    return m + '.' + code;
  };
})(window.Radar);
