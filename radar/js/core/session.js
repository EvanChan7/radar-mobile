/* ============================================================
   core/session.js · 交易日 / 交易时段边界（目前**没有调用方**，留作工具）

   原本的用途：回答「现在这个持仓盈亏统计属于哪一个交易日」，给持仓账本做
   「下一个交易日 09:00 清空」的翻页判断。

   2026-11 用户改了口径 —— 成本改成手填、盈亏一直累计，**跨天不再清零**，
   所以 hold.js 不再调用这里。文件保留是因为交易日/休市的判断本身有用
   （以后要做「盘前 / 盘中 / 盘后」之类的提示时直接用），它只定义函数，加载无副作用。

   一天的分界线是 09:00，不是 00:00：
     · 交易日 09:00 之后        -> 算今天
     · 交易日 09:00 之前        -> 还算上一个交易日
     · 周末 / 节假日            -> 算最近一个交易日
   ============================================================ */
(function (R) {
  'use strict';

  /* 2026 年 A 股休市安排（上交所 / 深交所 / 北交所联合发布，2025-12-22）。
     只列「工作日但休市」的日期；周末由 getDay() 判断，不在这里重复。
     跨年时这张表要补下一年 —— 没收录的年份会退化成「只认周末」，
     后果仅仅是法定假日当天也会重置一次（休市日本来就没有行情，不影响金额）。 */
  var CLOSED = {
    '2026-01-01': 1, '2026-01-02': 1,                                     // 元旦
    '2026-02-16': 1, '2026-02-17': 1, '2026-02-18': 1, '2026-02-19': 1,
    '2026-02-20': 1, '2026-02-23': 1,                                     // 春节
    '2026-04-06': 1,                                                      // 清明
    '2026-05-01': 1, '2026-05-04': 1, '2026-05-05': 1,                     // 劳动节
    '2026-06-19': 1,                                                      // 端午
    '2026-09-25': 1,                                                      // 中秋
    '2026-10-01': 1, '2026-10-02': 1, '2026-10-05': 1, '2026-10-06': 1, '2026-10-07': 1  // 国庆
  };

  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  /* 传 YYYY-MM-DD，避免在调用方到处 new Date 后踩时区坑。
     new Date('2026-01-01') 会按 UTC 解析，所以这里手工拼本地日期。 */
  function parse(str) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || ''));
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3]);
  }

  function isTradingDay(str) {
    var d = parse(str);
    if (!d) return false;
    var w = d.getDay();
    if (w === 0 || w === 6) return false;
    return !CLOSED[str];
  }

  /* 严格早于 str 的上一个交易日（不含当天） */
  function prevTradingDay(str) {
    var d = parse(str);
    if (!d) return str;
    for (var i = 0; i < 40; i++) {            // 40 天足够跨过春节 + 周末的最长连休
      d.setDate(d.getDate() - 1);
      var s = ymd(d);
      if (isTradingDay(s)) return s;
    }
    return str;
  }

  /* 当前属于哪个交易日：以 09:00 为界（用北京时间算，机器时区无关） */
  function sessionNow() {
    var bj = R.Time.beijingNow();
    var day = ymd(bj);
    if (isTradingDay(day) && (bj.getHours() * 60 + bj.getMinutes()) >= 9 * 60) return day;
    return prevTradingDay(day);
  }

  /* 距离下一个 09:00 还有多少毫秒（纯钟表算法，不受时区影响）。
     返回的是「下一次 9 点」：今天还没到 9 点就是今天，过了就是明天。 */
  function msToNextNine() {
    var bj = R.Time.beijingNow();
    var ms = (9 * 60 - (bj.getHours() * 60 + bj.getMinutes())) * 60000
      - bj.getSeconds() * 1000 - bj.getMilliseconds();
    if (ms <= 0) ms += 24 * 3600000;
    return ms;
  }

  R.Session = {
    ymd: ymd, isTradingDay: isTradingDay, prevTradingDay: prevTradingDay,
    sessionNow: sessionNow, msToNextNine: msToNextNine
  };
})(window.Radar);
