/* ============================================================
   core/time.js · 241 分钟标准时间轴 + 北京时间 + 交易时段判断
   ============================================================ */
(function (R) {
  'use strict';
  var SLOTS = [];
  var SLOT_INDEX = {};

  (function init() {
    function pad(n) { return n < 10 ? '0' + n : '' + n; }
    var h, m, s;
    for (h = 9; h <= 11; h++) {
      for (m = (h === 9 ? 30 : 0); m <= (h === 11 ? 30 : 59); m++) {
        s = pad(h) + ':' + pad(m);
        SLOT_INDEX[s] = SLOTS.length; SLOTS.push(s);
      }
    }
    for (h = 13; h <= 15; h++) {
      for (m = (h === 13 ? 1 : 0); m <= (h === 15 ? 0 : 59); m++) {
        s = pad(h) + ':' + pad(m);
        SLOT_INDEX[s] = SLOTS.length; SLOTS.push(s);
      }
    }
    SLOT_INDEX['13:00'] = 120; // 与 11:30 共用中轴槽位
  })();

  function slotIdx(hhmm) {
    if (!hhmm) return 0;
    if (SLOT_INDEX[hhmm] !== undefined) return SLOT_INDEX[hhmm];
    if (hhmm < '09:30') return 0;
    if (hhmm > '11:30' && hhmm < '13:01') return 120;
    if (hhmm >= '15:00') return 240;
    return 0;
  }

  function beijingNow() {
    var now = new Date();
    return new Date(now.getTime() + 8 * 3600000 + now.getTimezoneOffset() * 60000);
  }
  function currentHHMM() {
    var bj = beijingNow(), h = bj.getHours(), m = bj.getMinutes(), hm = h * 100 + m;
    if (hm < 930) return '09:30';
    if (hm > 1130 && hm < 1300) return '11:30';
    if (hm >= 1500) return '15:00';
    return (h < 10 ? '0' + h : h) + ':' + (m < 10 ? '0' + m : m);
  }
  /* 周末或 09:15 前：不要用空数据覆盖上一交易日的缓存 */
  /* 工作日但休市（国庆、春节…）：靠 Session 的休市表，表里没有的年份退化成只认周末 */
  function isHoliday(bj) {
    return !!(R.Session && R.Session.isTradingDay && !R.Session.isTradingDay(R.Session.ymd(bj)));
  }
  function isPre0915() {
    var bj = beijingNow(), day = bj.getDay();
    if (day === 0 || day === 6 || isHoliday(bj)) return true;
    return bj.getHours() * 100 + bj.getMinutes() < 915;
  }
  function isActive() {
    var bj = beijingNow(), day = bj.getDay();
    if (day === 0 || day === 6 || isHoliday(bj)) return false;
    var hm = bj.getHours() * 100 + bj.getMinutes();
    return (hm >= 915 && hm <= 1132) || (hm >= 1300 && hm <= 1504);
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  /* 快照时间戳（秒）→ 北京自然日 YYYY-MM-DD；接口没给 / 非法值返回 ''。
     东财 f124 就是「这条行情最后一次更新时间」，用它判断数据到底属于哪一天。 */
  function ymdOfSec(sec) {
    var n = Number(sec);
    if (!(n > 0)) return '';
    var d = new Date(n * 1000 + 8 * 3600000);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }
  function todayYmd() {
    return (R.Session && R.Session.ymd) ? R.Session.ymd(beijingNow()) : '';
  }

  /* 这条快照能不能当成「当下这一天」的数据用：
       · 数据日 == 今天                → 能（盘中 / 收盘后都是它）
       · 今天休市（周末 / 节假日）      → 只认最近一个交易日（看到的就是上一收盘，不存在误导）
       · 今天是交易日但数据不是今天的   → 不能（开盘前东财原样返回上一交易日收盘快照）
     判断不通过时，资金 / 涨跌这类「当日累计」字段一律不可用，价格只认昨收。 */
  function sameSessionDay(dataDay) {
    if (!dataDay) return true;
    var today = todayYmd();
    if (dataDay === today) return true;
    if (!R.Session || !R.Session.isTradingDay) return false;
    if (!R.Session.isTradingDay(today)) return dataDay === R.Session.sessionNow();
    return false;
  }

  /* 市场阶段文案（顶栏已不再展示，保留给数据层/调试用） */
  function phaseLabel() {
    var bj = beijingNow(), day = bj.getDay();
    if (day === 0 || day === 6 || isHoliday(bj)) return '休市';
    var hm = bj.getHours() * 100 + bj.getMinutes();
    if (hm < 915) return '盘前';
    if (isActive()) return '盘中';
    if (hm > 1132 && hm < 1300) return '午间休市';
    return '已收盘';
  }

  R.Time = {
    SLOTS: SLOTS, slotIdx: slotIdx, beijingNow: beijingNow, currentHHMM: currentHHMM,
    isPre0915: isPre0915, isActive: isActive, phaseLabel: phaseLabel,
    ymdOfSec: ymdOfSec, todayYmd: todayYmd, sameSessionDay: sameSessionDay
  };
})(window.Radar);
